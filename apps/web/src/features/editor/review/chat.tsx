import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { endpoints } from "@quire/contracts";
import type { Comment, Event } from "@quire/contracts";
import { Button, EmptyState, Icon, Spinner } from "../../../ui";
import { editorValue } from "../shared";
import type { ReviewPanelProps } from "../shared";
import { errorMessage, initials, localTime, PanelMessage } from "./common";
import { subscribeProjectEvents } from "./events";

export function ChatPanel({ client, workspace, document, refreshWorkspace }: ReviewPanelProps) {
  const [messages, setMessages] = useState<readonly Comment[] | null>(null);
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [live, setLive] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    if (!workspace.access.capabilities.chat) {
      setMessages([]);
      return;
    }
    const result = editorValue(await client.call(endpoints.chatList, {
      params: { p: workspace.scope.projectId }, query: { branch: workspace.scope.branch },
      body: undefined, headers: workspace.requestHeaders,
    }));
    setMessages(result.items);
  }, [client, workspace]);

  const receiveEvent = useEffectEvent((event: Event) => {
    const action = event.topic === "review.changed" ? load() : refreshWorkspace();
    void action.catch(failure => setError(errorMessage(failure)));
  });
  useEffect(() => {
    const controller = new AbortController();
    void load().catch(failure => {
      if (!controller.signal.aborted) setError(errorMessage(failure));
    });
    return () => controller.abort();
  }, [load]);
  useEffect(() => {
    const controller = new AbortController();
    if (!workspace.access.capabilities.chat) return () => controller.abort();
    const subscription = subscribeProjectEvents({
      client, workspace, topics: new Set(["review.changed", "policy.changed", "access.changed"]),
      onOpen: () => setLive(true),
      onEvent: event => receiveEvent(event),
    });
    void subscription.promise.catch(failure => {
      if (!controller.signal.aborted && failure instanceof Error && failure.name !== "AbortError") {
        setError(errorMessage(failure));
      }
    });
    return () => { controller.abort(); subscription.dispose(); };
  }, [client, workspace.scope.projectId, workspace.scope.branch, workspace.requestHeaders["x-project-token"],
    workspace.access.capabilities.chat]);

  useEffect(() => {
    const element = scroller.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [messages?.length]);

  const persistence = document?.getSnapshot().persistence.kind;
  const online = persistence === undefined || (persistence !== "offline" && persistence !== "recovery"
    && persistence !== "closed" && persistence !== "connecting");
  const enabled = workspace.access.capabilities.chat && workspace.access.actorId !== null && online;
  const disabledReason = workspace.access.actorId === null
    ? "Anonymous link viewers cannot use project chat."
    : !workspace.access.capabilities.chat
      ? "Chat is disabled by current project or organization policy."
      : !online ? "Chat is unavailable while the editor is offline or recovering." : null;

  const send = () => {
    if (!enabled || busy || !body.trim()) return;
    setBusy(true); setError(null);
    void (async () => {
      try {
        const message = editorValue(await client.call(endpoints.chatCreate, {
          params: { p: workspace.scope.projectId }, query: {},
          body: { scope: workspace.scope, body, expectedVersion: workspace.access.branchRevision },
          headers: { ...workspace.requestHeaders, "idempotency-key": crypto.randomUUID() },
        }));
        setMessages(current => current ? [...current, message] : [message]);
        setBody("");
      } catch (failure) {
        setError(errorMessage(failure));
      } finally {
        setBusy(false);
      }
    })();
  };

  return <section className="quire-chat" aria-labelledby="chat-title"
    data-review-live={live ? "true" : "false"}>
    <header className="quire-chat__header">
      <Icon name="users" size={16} />
      <h2 id="chat-title">Project chat</h2>
      <span className="quire-chat__branch" title={`Branch ${workspace.scope.branch}`}>
        <Icon name="branch" size={12} />{workspace.scope.branch}</span>
      <span className="quire-chat__status" data-live={live ? "true" : "false"}
        title={live ? "Receiving new messages live" : "Connecting to live updates"}>
        <span aria-hidden="true" />{live ? "Live" : "Connecting"}</span>
    </header>
    <div className="quire-chat__body" ref={scroller}>
      {disabledReason && <PanelMessage>{disabledReason}</PanelMessage>}
      {messages === null ? <div className="quire-review__loading"><Spinner label="Loading chat" /></div>
        : messages.length === 0 ? <EmptyState className="quire-chat__empty" icon="comment" title="No messages yet"
          description={enabled ? "Start a conversation with collaborators on this branch. The Assistant has its own chat." : "There is no visible chat history."} />
        : <ol className="quire-chat__messages">{messages.map((message, index) => {
          const own = message.authorId === workspace.access.actorId;
          const previous = messages[index - 1];
          const grouped = previous !== undefined && previous.authorId === message.authorId
            && Date.parse(message.createdAt) - Date.parse(previous.createdAt) < 5 * 60_000;
          const name = own ? "You" : "Collaborator";
          return <li key={message.id} className={`quire-chat__message${own ? " quire-chat__message--own" : ""}${grouped ? " quire-chat__message--grouped" : ""}`}>
            {!own && <span className="quire-review__avatar" aria-hidden="true">{grouped ? "" : initials(name)}</span>}
            <article>
              <header className={grouped ? "q-sr-only" : undefined}><strong>{name}</strong>
                <time dateTime={message.createdAt}>{localTime(message.createdAt)}</time></header>
              <p>{message.body}</p>
            </article>
          </li>;
        })}</ol>}
    </div>
    <form className="quire-chat__composer" onSubmit={event => { event.preventDefault(); send(); }}>
      {error && <PanelMessage tone="error">{error}</PanelMessage>}
      <div className="quire-chat__input">
        <textarea aria-label="Message" rows={1} required disabled={!enabled} value={body}
          onChange={event => setBody(event.currentTarget.value)}
          onKeyDown={event => {
            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
            event.preventDefault(); send();
          }}
          placeholder={enabled ? "Message collaborators" : "Chat unavailable"} />
        <Button variant="primary" type="submit" className="quire-chat__send" aria-label="Send message"
          title="Send (Enter)" disabled={!enabled || !body.trim()} busy={busy}><Icon name="arrowUp" size={16} /></Button>
      </div>
      <p className="quire-chat__hint">Shared with branch collaborators · Shift+Enter for new line</p>
    </form>
  </section>;
}
