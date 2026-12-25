import { useEffect, useId, useRef, useState } from "react";
import { AiToolSchema, IdSchema, endpoints, isContextualLanguageTool, isLanguageTool, languageCompletionPrefix, languageSelectionEligible } from "@quire/contracts";
import type { AiTool } from "@quire/contracts";
import { Button, Icon } from "../../../ui";
import { editorValue } from "../shared";
import { AssistantContext, emptyContext } from "./Context";
import { tools } from "./tools";
import type { AssistantState } from "./use-assistant";

export function useComposer(state: AssistantState) {
  const editable = state.workspace.access.capabilities.edit;
  const [proposalSelected, setProposalSelected] = useState(Boolean(state.diagnosticFix));
  const proposeEdits = proposalSelected && editable;
  const [tool, setToolValue] = useState<AiTool>(state.diagnosticFix ? "error-fix" : "chat");
  const [prompt, setPrompt] = useState(state.diagnosticFix ? "Fix only the selected compiler diagnostic. Propose changes for review."
    : state.threadContext ? "Help me address this review thread." : "");
  const [sent, setSent] = useState<{ runId: string; text: string }>();
  const [threadConsent, setThreadConsent] = useState(false);
  const [projectSearch, setProjectSearch] = useState(false);
  const [language, setLanguage] = useState("");
  const [captured, setCaptured] = useState(state.languageAction ?? null);
  const [choice, setChoice] = useState(() => state.diagnosticFix ? {
    ...emptyContext, diagnostic: state.diagnosticFix.diagnostic.id,
    files: state.diagnosticFix.diagnostic.fileId ? [state.diagnosticFix.diagnostic.fileId] : [],
  } : emptyContext);
  const input = useRef<HTMLTextAreaElement>(null);
  const running = state.run?.status === "queued" || state.run?.status === "running";
  const pending = state.run?.proposals.some(proposal => proposal.edits.some(edit => edit.status === "pending")) ?? false;
  const setTool = (value: AiTool) => { setToolValue(value); setCaptured(null); setProjectSearch(false); };
  useEffect(() => {
    const action = state.languageAction;
    if (!action) return;
    setCaptured(action); setToolValue(action.tool); setProposalSelected(true); setProjectSearch(false);
    setPrompt(action.tool === "inline-completion" ? "Complete the sentence at the selected caret. Propose an insertion for review."
      : `${tools[action.tool]} in the selected text. Preserve LaTeX and propose changes for review.`);
    setChoice({ ...emptyContext, range: true });
    input.current?.focus();
  }, [state.languageAction]);
  const currentFrom = Math.min(state.selection.anchor, state.selection.head);
  const currentTo = Math.max(state.selection.anchor, state.selection.head);
  const languageSelection = captured ?? (state.document ? {
    from: currentFrom, to: currentTo, text: state.document.source.toJSON().slice(currentFrom, currentTo),
  } : undefined);
  const eligible = (value: AiTool) => !isLanguageTool(value) || Boolean(state.preferences?.languageEnabled)
    && (value !== "inline-completion" || Boolean(state.preferences?.inlineCompletion))
    && languageSelectionEligible(value, languageSelection);
  // A reopened panel has no local copy of the original prompt. Only retry a new
  // draft when the user has explicitly chosen the same request mode.
  const sameMode = state.run?.mode === (proposeEdits ? "agent" : "ask");
  const retryDraft = !sent && sameMode && state.run?.status === "failed" && state.run.tool === tool;
  const retryText = sent && sent.runId === state.run?.id ? sent.text : retryDraft ? prompt : "";
  const canRegenerate = Boolean(retryText.trim() && state.run && (state.run.mode === "ask" || editable)
    && (state.run.conversationId ?? null) === (state.conversation?.id ?? null));
  async function generate(action: "send" | "regenerate" = "send") {
    const regenerate = action === "regenerate";
    if (regenerate && !canRegenerate) return;
    const mode = (regenerate ? state.run?.mode === "agent" : proposeEdits) ? "agent" : "ask";
    const text = regenerate ? retryText : prompt;
    if (state.threadContext && !threadConsent) throw new TypeError("Consent to the displayed review thread before sending it.");
    if (state.threadContext) {
      const current = await state.client.callWithMetadata(endpoints.threadGet, {
        params: { ...state.params, t: state.threadContext.thread.id },
        query: { branch: state.workspace.scope.branch }, body: undefined, headers: state.headers,
      }, state.signal);
      editorValue(current.result);
      if (current.metadata.expectedVersion !== state.threadContext.version) {
        throw new TypeError("Review thread changed. Clear this context and reopen the thread before sending.");
      }
    }
    await state.document?.flush(state.signal);
    const from = captured?.from ?? Math.min(state.selection.anchor, state.selection.head);
    const to = captured?.to ?? Math.max(state.selection.anchor, state.selection.head);
    if (captured && (state.document?.file.id !== captured.fileId
      || state.document.source.toJSON().slice(from, to) !== captured.text)) {
      throw new TypeError("Language context changed. Select the source again before sending.");
    }
    if (!eligible(tool)) throw new TypeError("This language operation is unavailable for the selected text or preferences.");
    const range = choice.range || isContextualLanguageTool(tool);
    if (range && (!state.document || from === to && tool !== "inline-completion")) throw new TypeError("Select a source range first");
    if (tool === "error-fix" && (!choice.diagnostic || !choice.diagnosticConsent)) throw new TypeError("Choose and consent to a diagnostic first");
    if (state.diagnosticFix) {
      const access = editorValue(await state.client.call(endpoints.projectAccess, {
        params: state.params, query: { branch: state.workspace.scope.branch }, body: undefined, headers: state.headers,
      }, state.signal));
      if (access.branchRevision !== state.diagnosticFix.revision) throw new TypeError("Diagnostic source changed. Recompile and choose a fresh diagnostic.");
      if (!access.capabilities.edit) throw new TypeError("Editing access is required");
    }
    if ((tool === "table-image" || tool === "equation-image") && (!choice.imageConsent || !choice.images.length)) {
      throw new TypeError("Attach an image with explicit consent first");
    }
    if (tool === "translate" && !language.trim()) throw new TypeError("Enter a target language");
    const selection = range && state.document ? {
      fileId: state.document.file.id, from, to, text: state.document.source.toJSON().slice(from, to),
    } : undefined;
    const fileIds = selection && !choice.files.includes(selection.fileId) ? [...choice.files, selection.fileId] : choice.files;
    const created = editorValue(await state.client.call(endpoints.aiRunCreate, {
      params: state.params, query: {}, headers: { ...state.headers, "idempotency-key": crypto.randomUUID() },
      body: { scope: state.workspace.scope, mode, tool,
        prompt: state.threadContext ? JSON.stringify({
          instruction: tool === "translate" ? `${text}\nTarget language: ${language}` : text,
          reviewThread: { id: state.threadContext.thread.id, version: state.threadContext.version,
            scope: state.threadContext.thread.scope, resolved: state.threadContext.thread.resolved,
            quote: state.threadContext.thread.anchor?.quote ?? null, comments: state.threadContext.thread.comments },
        }) : tool === "translate" ? `${text}\nTarget language: ${language}` : text, fileIds: [...fileIds],
        ...(projectSearch && (tool === "chat" || tool === "texgpt") ? { projectSearch: true } : {}),
        ...(selection ? { selection } : {}),
        ...(choice.diagnosticConsent && choice.diagnostic ? { diagnosticId: IdSchema.parse(choice.diagnostic) } : {}),
        ...(choice.imageConsent && choice.images.length ? { imageUploadIds: [...choice.images] } : {}),
        ...(state.conversation ? { conversationId: state.conversation.id } : {}),
      },
    }, state.signal));
    state.updateRun(created);
    setSent({ runId: created.id, text });
    if (!regenerate) {
      setProposalSelected(false);
      // Diagnostic and review-thread instructions stay with their attached context for a retry.
      if (!state.diagnosticFix && !state.threadContext) setPrompt(current => current === text ? "" : current);
    }
    await state.readRun(created.id);
    await state.refresh();
  }
  async function cancel() {
    if (!state.run) return;
    const latest = await state.readRun(state.run.id);
    editorValue(await state.client.call(endpoints.aiRunCancel, {
      params: { id: latest.id }, query: {}, headers: state.headers, body: { expectedVersion: latest.version },
    }, state.signal));
    await state.readRun(latest.id); await state.refresh();
  }
  /** Fill the composer from a suggestion; nothing is sent until the user presses Send. */
  function suggest(next: { readonly tool: AiTool; readonly prompt: string; readonly range?: boolean }) {
    setTool(next.tool); setPrompt(next.prompt);
    if (next.range) setChoice(value => ({ ...value, range: true }));
    input.current?.focus();
  }
  return {
    proposeEdits, setProposalSelected, tool, setTool, prompt, setPrompt, threadConsent, setThreadConsent, projectSearch, setProjectSearch,
    language, setLanguage, choice, setChoice, input, running, pending, generate, cancel, suggest, eligible, captured,
    canRegenerate, retryDraft,
  };
}
export type ComposerState = ReturnType<typeof useComposer>;

/** Review-thread and diagnostic attachments render in the conversation, above the pinned composer. */
export function AssistantAttachments({ state, composer }: { readonly state: AssistantState; readonly composer: ComposerState }) {
  return <>
    {state.threadContext && <section aria-label="Selected review thread" className="qa-assistant__attachment">
      <header><Icon name="info" /><h3>Review thread context</h3></header>
      <p className="qa-assistant__fine">Captured version {state.threadContext.version}. Later replies and edits are not included.
        Only this displayed snapshot is sent after your consent.</p>
      {state.threadContext.thread.anchor && <blockquote>{state.threadContext.thread.anchor.quote}</blockquote>}
      <ol>{state.threadContext.thread.comments.map(comment => <li key={comment.id}>
        <strong>{comment.authorId === state.workspace.access.actorId ? "You" : "Collaborator"}</strong>
        <p>{comment.body}</p>
      </li>)}</ol>
      <label className="qa-assistant__check"><input type="checkbox" checked={composer.threadConsent}
        onChange={event => composer.setThreadConsent(event.currentTarget.checked)} />Send this review thread snapshot to the configured provider</label>
      <div className="qa-assistant__actions">
        {state.threadContext.thread.anchor && <Button size="small" onClick={() => void state.execute(async () => {
          const anchor = state.threadContext?.thread.anchor;
          if (anchor) await state.navigation.openFile(anchor.fileId);
        })}>Open referenced file</Button>}
        {state.onClearThreadContext && <Button size="small" onClick={state.onClearThreadContext}>Clear review thread context</Button>}
      </div>
    </section>}
    {state.diagnosticFix && <section aria-label="Selected diagnostic" className="qa-assistant__attachment">
      <header><Icon name="warning" /><h3>Fix compiler diagnostic</h3></header>
      <p>{state.diagnosticFix.diagnostic.message}</p>
      <p className="qa-assistant__fine">Compile revision {state.diagnosticFix.revision} · job {state.diagnosticFix.diagnostic.jobId}</p>
      <pre className="qa-assistant__code">{state.diagnosticFix.excerpt}</pre>
      <div className="qa-assistant__actions">
        <Button size="small" onClick={() => void state.execute(async () => {
          const item = state.diagnosticFix?.diagnostic;
          if (item?.fileId) await state.navigation.revealSource({ fileId: item.fileId, line: item.line ?? 1, column: item.column ?? 1 });
        })}>Open diagnostic source</Button>
        {state.onClearDiagnosticFix && <Button size="small" onClick={state.onClearDiagnosticFix}>Clear diagnostic context</Button>}
      </div>
    </section>}
  </>;
}

export function AssistantComposer({ state, composer }: { readonly state: AssistantState; readonly composer: ComposerState }) {
  const { proposeEdits, tool, prompt, running } = composer;
  const visibilityId = useId();
  const visibility = state.conversation ? "Shared with collaborators"
    : proposeEdits ? "Project readers with the run ID can view it" : "Private to you";
  const sendDisabled = !prompt.trim() || state.busy || running || !state.online || !state.workspace.access.actorId || !composer.eligible(tool);
  return <form className="qa-assistant__composer" onSubmit={event => {
    event.preventDefault(); void state.execute(() => composer.generate());
  }}>
    <div className="qa-assistant__input">
      <AssistantContext state={composer.captured ? { ...state, selection: { anchor: composer.captured.from, head: composer.captured.to } } : state}
        choice={{ ...composer.choice, range: composer.choice.range || isContextualLanguageTool(tool) }}
        requiredRange={isContextualLanguageTool(tool)} change={composer.setChoice} projectSearch={composer.projectSearch} />
      {composer.projectSearch && <p className="qa-assistant__fine">The provider may receive excerpts from other files you can read on this branch. Only files and ranges you select can receive proposed edits.</p>}
      {tool === "translate" && <label className="qa-assistant__inline-field">Target language<input value={composer.language}
        onChange={event => composer.setLanguage(event.target.value)} /></label>}
      {tool === "inline-completion" && !state.preferences?.inlineCompletion && <p className="qa-assistant__fine">Enable inline completion in AI preferences first.</p>}
      {tool === "inline-completion" && state.document && <details><summary>Read-only sentence prefix sent for completion</summary>
        <pre>{languageCompletionPrefix(state.document.source.toJSON(), composer.captured?.from ?? Math.min(state.selection.anchor, state.selection.head))}</pre>
      </details>}
      {tool === "citation-reviewer" && <p className="qa-assistant__fine">Only publications retrieved from your selected, consented providers appear as sources.</p>}
      <label><span className="q-sr-only">Message the assistant</span><textarea ref={composer.input} rows={2} value={prompt}
        placeholder={proposeEdits ? "Describe the changes you want to review" : "Ask about your paper"}
        onChange={event => composer.setPrompt(event.target.value)}
        onKeyDown={event => {
          if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing || sendDisabled) return;
          event.preventDefault(); event.currentTarget.form?.requestSubmit();
        }} /></label>
      <div className="qa-assistant__controls">
      <div className="qa-assistant__options">
      <label className="qa-assistant__check qa-assistant__propose">
        <input type="checkbox" checked={proposeEdits} aria-describedby={visibilityId}
          disabled={state.busy || running || !state.workspace.access.capabilities.edit}
          onChange={event => composer.setProposalSelected(event.currentTarget.checked)} />
        <span>Propose edits</span>
      </label>
      {(tool === "chat" || tool === "texgpt") && <section aria-label="Project search consent" className="qa-assistant__search">
        <label className="qa-assistant__check" title="Allow the assistant to search this project for this request"><input type="checkbox" checked={composer.projectSearch}
          aria-label="Allow the assistant to search this project for this request" disabled={state.busy || running}
          onChange={event => composer.setProjectSearch(event.currentTarget.checked)} /><span aria-hidden="true">Search project</span></label>
      </section>}
      </div>
      <div className="qa-assistant__send">
        <label className="qa-assistant__tool"><span className="q-sr-only">Tool</span><select aria-label="Tool" value={tool}
          onChange={event => composer.setTool(AiToolSchema.parse(event.target.value))}>
          {AiToolSchema.options.map(value => <option value={value} key={value} disabled={!composer.eligible(value)}>{tools[value]}</option>)}
        </select></label>
        {running && <Button size="small" disabled={state.busy || !state.online}
          onClick={() => void state.execute(composer.cancel)}>Cancel run</Button>}
        <Button type="submit" aria-label="Send" aria-describedby={visibilityId} title="Send (Enter)" className="qa-assistant__submit"
          variant={composer.pending ? "neutral" : "ai"} disabled={sendDisabled}><Icon name="arrowUp" /></Button>
      </div>
      </div>
    </div>
    <p id={visibilityId} role="status" aria-label="Message visibility" className="qa-assistant__fine">
      <Icon name={state.conversation ? "users" : proposeEdits ? "file" : "lock"} size={12} />
      <span title={state.conversation ? `Conversation ${state.conversation.id}` : composer.projectSearch
        ? "Selected context and authorized project-search excerpts go to the configured provider."
        : "Selected context goes to the configured provider."}>{proposeEdits ? "Saved for review · " : "No source edits · "}{visibility}</span></p>
  </form>;
}
