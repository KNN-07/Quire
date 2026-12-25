import { PreferencesSchema, endpoints } from "@quire/contracts";
import type { Id, Preferences } from "@quire/contracts";
import { EditorApiError, editorValue, loadEditorWorkspace, needsAccessRefresh } from "./shared";
import type { EditorClient, EditorDocument, EditorRoute, EditorWorkspace } from "./shared";
import { createEditorTransport } from "./transport";
import type { EditorTransport } from "./transport";
import { discardRetainedSource, readRetainedSource, retainClosingSource, retainedSourceKey, saveRetainedSource } from "./source/recovery";
import type { RecoveryRecord, RetainedSource } from "./source/recovery";
import { pendingDraftCopies, savePendingDrafts } from "./source/tracking";

const guestPreferences = PreferencesSchema.parse({
  theme: "system", bindings: "default", fontSize: 13, fontFamily: "plex", lineHeight: "normal",
  defaultView: "split", defaultEngine: "pdflatex", dictionary: "en-US", spellCheck: true,
  customWords: [], viewer: "builtin", autoCompile: false, autocomplete: true, autoClose: true,
  cursors: true, aiModel: null, aiMode: "ask", aiStyle: "match", citationProviders: [],
  inlineCompletion: false, errorAssist: false, citationWebSearch: false, aiBranch: false,
  shareAiChat: false, compileBeforeCommit: false, version: 0,
});
export type EditorSessionReady = {
  readonly kind: "ready";
  readonly workspace: EditorWorkspace;
  readonly document: EditorDocument | null;
  readonly preferences: Preferences;
  readonly userId: Id | null;
  readonly userName: string | null;
  readonly retained: readonly RecoveryRecord[];
};
export type EditorSessionSnapshot = { readonly kind: "loading" } | EditorSessionReady;

/** Own the one transport lifetime, not the source bytes or a second persistence queue. */
export class EditorSessionController {
  private snapshot: EditorSessionSnapshot = { kind: "loading" };
  private readonly listeners = new Set<() => void>();
  private readonly abort = new AbortController();
  private transport: EditorTransport | null = null;
  private preferences = guestPreferences;
  private userId: Id | null = null;
  private userName: string | null = null;
  private retained: readonly RecoveryRecord[] = [];
  private recoveryKey: string | null = null;
  private expired = false;
  private sequence = 0;
  /** The latest file choice still loading. A refresh keeps it; only another choice supersedes it. */
  private opening: { readonly fileId: Id } | null = null;
  private closed = false;
  private disposal: Promise<void> | null = null;
  private closingTransport: Promise<void> = Promise.resolve();
  private refreshing: Promise<boolean> | null = null;
  private refreshRequested = false;
  constructor(private readonly client: EditorClient, private readonly route: EditorRoute) {}
  readonly getSnapshot = (): EditorSessionSnapshot => this.snapshot;
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  private publish(value: EditorSessionSnapshot): void {
    if (this.closed) return;
    this.snapshot = value;
    for (const listener of this.listeners) listener();
  }
  private ready(): EditorSessionReady {
    if (this.closed || this.snapshot.kind !== "ready") throw new EditorApiError("EDITOR_LOADING", "The editor session is not ready");
    return this.snapshot;
  }
  async start(): Promise<void> {
    const workspace = await loadEditorWorkspace(this.client, this.route, this.abort.signal);
    await this.readActor(workspace);
    await this.open(workspace, null);
  }
  private async loadAccount() {
    const account = await this.client.call(endpoints.me, { params: {}, query: {}, body: undefined }, this.abort.signal);
    if ("error" in account && account.error.code !== "UNAUTHENTICATED") editorValue(account);
    return "data" in account ? account.data : null;
  }
  private async readActor(workspace: EditorWorkspace): Promise<void> {
    const user = await this.loadAccount();
    if (this.closed || this.expired) return;
    if ((user?.user.id ?? null) !== workspace.access.actorId) {
      throw new EditorApiError("SESSION_CHANGED", "The signed-in account changed. Retry opening the editor.");
    }
    this.userId = user?.user.id ?? null;
    this.userName = user?.user.name ?? null;
    this.preferences = user?.preferences ?? guestPreferences;
    this.recoveryKey = this.userId ? retainedSourceKey(this.userId, workspace.scope) : null;
    this.retained = this.recoveryKey ? readRetainedSource(this.recoveryKey) : [];
  }
  private async open(workspace: EditorWorkspace, selected: Id | null): Promise<void> {
    if (this.closed || this.expired) return;
    const transport = createEditorTransport({ client: this.client, workspace });
    this.transport = transport;
    const file = workspace.files.find(entry => entry.id === selected && entry.editable)
      ?? workspace.files.find(entry => entry.id === workspace.project.settings.mainFileId && entry.editable)
      ?? workspace.files.find(entry => entry.kind === "file" && entry.editable);
    try {
      const document = file ? await transport.open(file) : null;
      if (this.closed || this.expired) return;
      this.publish({ kind: "ready", workspace, document, preferences: this.preferences, userId: this.userId, userName: this.userName, retained: this.retained });
    } catch (cause) { await this.closeTransport(); throw cause; }
  }
  private closeTransport(): Promise<void> {
    const owned = this.transport;
    this.transport = null;
    if (owned) {
      this.retained = [...this.retained, ...owned.retainPending()];
      if (this.recoveryKey) retainClosingSource(this.recoveryKey, this.sourceCopies());
      this.closingTransport = this.closingTransport.then(() => owned.dispose());
    }
    return this.closingTransport;
  }
  private sourceCopies(): readonly RetainedSource[] {
    return this.retained.filter((entry): entry is RetainedSource => !("raw" in entry));
  }
  private clearActor(): void {
    this.userId = null;
    this.userName = null;
    this.recoveryKey = null;
    this.retained = [];
  }
  readonly settle = async (): Promise<void> => {
    const { document } = this.ready();
    const status = document?.getSnapshot().persistence;
    if (status?.kind === "offline" || status?.kind === "recovery" || status?.kind === "closed") {
      throw new EditorApiError("DOCUMENT_UNAVAILABLE", "Reconnect or recover retained source before leaving this document");
    }
    if (this.sourceCopies().length) throw new EditorApiError("RECOVERY_REQUIRED", "Copy retained local source or explicitly discard its recovery copy before leaving");
    await document?.flush(AbortSignal.timeout(30_000));
  };
  readonly openFile = async (fileId: Id): Promise<void> => {
    await this.settle();
    const current = this.ready();
    this.opening = null;
    if (current.document?.file.id === fileId) return;
    const file = current.workspace.files.find(entry => entry.id === fileId);
    if (!file) throw new EditorApiError("FILE_NOT_FOUND", "The selected file no longer exists");
    const transport = this.transport;
    if (!transport) throw new EditorApiError("EDITOR_CLOSED", "The document transport is closed");
    const request = this.opening = { fileId };
    try {
      const document = await transport.open(file).catch((cause: unknown) => {
        if (transport === this.transport) throw cause;
        return null;
      });
      // A refresh that replaced the transport opens the chosen file itself.
      if (transport !== this.transport) { await this.refreshing; return; }
      if (request !== this.opening || this.closed || this.expired) return;
      this.publish({ ...this.ready(), document });
    } finally { if (request === this.opening) this.opening = null; }
  };
  readonly refresh = (): Promise<boolean> => {
    this.refreshRequested = true;
    return this.refreshing ??= (async () => {
      let replaced = false;
      do {
        this.refreshRequested = false;
        const current = this.ready();
        const request = ++this.sequence;
        const workspace = await loadEditorWorkspace(this.client, this.route, this.abort.signal).catch(async (cause: unknown) => {
          // The new account may be denied before effective access can identify it.
          if (cause instanceof EditorApiError && ["FORBIDDEN", "NOT_FOUND", "UNAUTHENTICATED"].includes(cause.code)) {
            const account = await this.loadAccount();
            if (request === this.sequence && !this.closed && !this.expired && account && account.user.id !== this.userId) {
              this.publish({ kind: "loading" });
              const closing = this.closeTransport();
              this.clearActor();
              await closing;
            }
          }
          throw cause;
        });
        if (request !== this.sequence || this.closed) return replaced;
        if (this.refreshRequested) continue;
        // Anonymous link access can succeed after logout. Let the session guard
        // preserve the original actor's recovery before the editor changes scope.
        if (workspace.access.actorId === null && current.userId && !await this.loadAccount()) {
          throw new EditorApiError("UNAUTHENTICATED", "Your session expired");
        }
        if (request !== this.sequence || this.closed || this.expired) return replaced;
        if (this.refreshRequested) continue;
        // The open document can change while the workspace loads.
        const { document } = this.ready();
        const actorChanged = workspace.access.actorId !== current.workspace.access.actorId;
        const accessRecovery = needsAccessRefresh(document?.getSnapshot().persistence);
        const changed = actorChanged || accessRecovery || current.workspace.files.some(previous => {
          const next = workspace.files.find(file => file.id === previous.id);
          return !next || next.version.epoch !== previous.version.epoch || next.path !== previous.path;
        });
        if (!changed) {
          this.publish({ ...this.ready(), workspace });
        } else {
          replaced = true;
          this.publish({ kind: "loading" });
          const closing = this.closeTransport();
          if (actorChanged) this.clearActor();
          await closing;
          if (request !== this.sequence || this.closed || this.expired) return replaced;
          if (actorChanged) await this.readActor(workspace);
          const chosen = workspace.files.find(entry => entry.id === this.opening?.fileId && entry.editable);
          await this.open(workspace, chosen?.id ?? document?.file.id ?? null);
        }
      } while (this.refreshRequested);
      return replaced;
    })().finally(() => { this.refreshing = null; });
  };
  readonly updatePreferences = (preferences: Preferences): void => {
    this.preferences = preferences;
    if (this.snapshot.kind === "ready") this.publish({ ...this.snapshot, preferences });
  };
  readonly join = async (): Promise<void> => {
    const { workspace } = this.ready();
    editorValue(await this.client.call(endpoints.projectJoin, {
      params: { p: workspace.scope.projectId }, query: {}, body: { scope: workspace.scope },
      headers: workspace.requestHeaders,
    }, this.abort.signal));
    await this.refresh();
    this.transport?.reconnect();
  };
  readonly discardRecovery = (key: string): void => {
    if (this.recoveryKey) discardRetainedSource(this.recoveryKey, key);
    this.retained = this.retained.filter(entry => entry.key !== key);
    if (this.snapshot.kind === "ready") this.publish({ ...this.snapshot, retained: this.retained });
  };
  readonly recoveryCopies = (): readonly RecoveryRecord[] => this.expired && this.userId
    ? [...this.retained, ...pendingDraftCopies(this.userId)] : this.retained;
  readonly preserveOnExpiry = (): void => {
    if (!this.expired) {
      this.expired = true;
      this.abort.abort();
      this.retained = [...this.retained, ...(this.transport?.retainPending(true) ?? [])];
    }
    try {
      const copies = this.sourceCopies();
      if (!copies.length) return;
      if (!this.recoveryKey) throw new EditorApiError("RECOVERY_UNAVAILABLE", "The original actor for this source could not be verified");
      saveRetainedSource(this.recoveryKey, copies);
    } finally {
      if (this.userId) savePendingDrafts(this.userId);
    }
  };
  readonly path = async (page: EditorRoute["page"], branch?: string): Promise<string> => {
    await this.settle();
    const { workspace } = this.ready();
    const target = branch ?? workspace.scope.branch;
    const url = new URL(`/projects/${workspace.scope.projectId}/${page}`, location.origin);
    url.searchParams.set("branch", target);
    if (this.route.shareToken) url.searchParams.set("share", this.route.shareToken);
    if (target !== workspace.scope.branch) await this.dispose();
    return url.pathname + url.search;
  };
  readonly dispose = (): Promise<void> => {
    this.disposal ??= (async () => {
      this.closed = true; this.sequence++; this.abort.abort();
      await this.closeTransport();
      this.listeners.clear();
    })();
    return this.disposal;
  };
}
