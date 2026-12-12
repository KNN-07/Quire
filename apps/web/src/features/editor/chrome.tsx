import { useCallback, useEffect, useState } from "react";
import { z } from "zod";
import { IdSchema, assertNever, endpoints } from "@quire/contracts";
import type { Environment, GitStatus, Id } from "@quire/contracts";
import { BrandMark, Button, Icon, Modal } from "../../ui";
import { useEditorMenu } from "./use-editor-menu";
import { editorValue } from "./shared";
import type { CompileState, DocumentSnapshot, EditorClient, EditorDocument, EditorRoute, EditorWorkspace, SourceLocation } from "./shared";
import type { ToolPanel } from "./tools";
import type { EditorSessionReady } from "./session-controller";
import type { RecoveryRecord } from "./source/recovery";
import type { SourceCommand, SourceToolsHandle } from "./source";
import type { SourceTool } from "./shared";
import type { EditorAuthoringMode } from "./workspace";

export type EditorChromeActions = {
  readonly navigate: (page: EditorRoute["page"]) => void;
  readonly projects: () => void;
  readonly tool: (tool: ToolPanel) => void;
  readonly assistant: () => void;
  readonly share: () => void;
  readonly chat: () => void;
  readonly join: () => void;
  readonly compile: () => void;
  readonly cancel: () => void;
  readonly sourceToPdf: () => void;
};
export type EditorChromeModel = {
  readonly session: EditorSessionReady;
  readonly page: EditorRoute["page"];
  readonly tool: ToolPanel;
  readonly toolsOpen: boolean;
  readonly assistantOpen: boolean;
  readonly chatOpen: boolean;
  readonly snapshot: DocumentSnapshot | null;
  readonly compilation: CompileState;
  readonly location: SourceLocation | null;
  readonly compilerAvailable: boolean;
  readonly working: boolean;
  readonly sourceTracking?: boolean;
};
type Metadata = { readonly git: GitStatus | null; readonly environment: Environment | null; readonly error: string | null; readonly loaded: boolean };
const emptyMetadata: Metadata = { git: null, environment: null, error: null, loaded: false };
export function useEditorMetadata(client: EditorClient, workspace: EditorWorkspace | null) {
  const [value, setValue] = useState<Metadata>(emptyMetadata);
  const updateGit = useCallback((git: GitStatus) => setValue(current => ({ ...current, git })), []);
  useEffect(() => {
    if (!workspace?.access.admitted) { setValue(emptyMetadata); return undefined; }
    const abort = new AbortController();
    setValue(emptyMetadata);
    void Promise.all([
      client.call(endpoints.gitStatus, { params: { p: workspace.scope.projectId },
        query: { branch: workspace.scope.branch }, body: undefined, headers: workspace.requestHeaders }, abort.signal),
      client.call(endpoints.environmentsList, { params: {}, query: {}, body: undefined }, abort.signal),
    ]).then(([git, environments]) => {
      if (!abort.signal.aborted) setValue({ git: editorValue(git),
        environment: editorValue(environments).find(entry => entry.id === workspace.project.settings.environmentId) ?? null, error: null, loaded: true });
    }).catch((cause: unknown) => {
      if (abort.signal.aborted) return;
      if (cause instanceof Error) setValue({ ...emptyMetadata, error: cause.message, loaded: true });
      else throw cause;
    });
    return () => abort.abort();
  }, [client, workspace]);
  return { ...value, updateGit };
}
type GlyphName = "file" | "search" | "git" | "review" | "chat" | "history" | "assistant" | "settings" | "play";
/** Paths transcribed from the supplied 01-editor source, with token-driven ink. */
function Glyph({ name, small = false }: { readonly name: GlyphName; readonly small?: boolean }) {
  let paths;
  switch (name) {
    case "file": paths = <><path d="M5 2.5h6l4 4v11H5z" /><path d="M11 2.5v4h4" /></>; break;
    case "search": paths = <><circle cx="9" cy="9" r="5" /><path d="M13 13l4 4" /></>; break;
    case "git": paths = <><circle cx="6" cy="4.5" r="2" /><circle cx="6" cy="15.5" r="2" /><circle cx="14" cy="6.5" r="2" /><path d="M6 6.5v7M14 8.5c0 4-8 2.5-8 5" /></>; break;
    case "review": paths = <path d="M3 4h14v10H8l-4 3v-3H3z" />; break;
    case "chat": paths = <><path d="M2.5 3.5h10v7h-5l-3 2.5v-2.5h-2z" /><path d="M12.5 7.5h5v7h-2V17l-3-2.5h-4v-1.5" /></>; break;
    case "history": paths = <><circle cx="10" cy="10" r="7" /><path d="M10 6v4l3 2" /></>; break;
    case "assistant": paths = <><path d="M10 2.5l1.7 4.8 4.8 1.7-4.8 1.7L10 15.5l-1.7-4.8L3.5 9l4.8-1.7z" /><path d="M15.5 13.5l.6 1.6 1.6.6-1.6.6-.6 1.6-.6-1.6-1.6-.6 1.6-.6z" /></>; break;
    case "settings": paths = <><path d="M3 6h9M15 6h2M3 14h3M9 14h8" /><circle cx="13.5" cy="6" r="1.8" /><circle cx="7.5" cy="14" r="1.8" /></>; break;
    case "play": paths = <path d="M6 4l10 6-10 6z" fill="currentColor" stroke="none" />; break;
    default: return assertNever(name);
  }
  return <svg width={small ? 16 : 20} height={small ? 16 : 20} viewBox="0 0 20 20"
    fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" aria-hidden="true">{paths}</svg>;
}
const PeerSchema = z.object({ user: z.object({ id: IdSchema, name: z.string() }) });
function usePeers(document: EditorDocument | null, self: { readonly id: Id | null; readonly name: string | null }) {
  const [peers, setPeers] = useState<readonly { readonly id: Id; readonly name: string }[]>([]);
  useEffect(() => {
    const update = () => {
      const names = new Map<Id, string>();
      if (self.id && self.name) names.set(self.id, self.name);
      for (const state of document?.awareness.getStates().values() ?? []) {
        const parsed = PeerSchema.safeParse(state);
        if (parsed.success) names.set(parsed.data.user.id, parsed.data.user.name);
      }
      const next = [...names].map(([id, name]) => ({ id, name }));
      setPeers(previous => JSON.stringify(previous) === JSON.stringify(next) ? previous : next);
    };
    update();
    document?.awareness.on("change", update);
    return () => { document?.awareness.off("change", update); };
  }, [document, self.id, self.name]);
  return peers;
}
const pageLabels = { edit: "Editor", git: "Git", agent: "Assistant", history: "History", review: "Review", logs: "Compile logs", "pdf-diff": "PDF comparison" } as const;
/** Compile logs and PDF comparison live as tabs of the PDF pane, so only whole-page views are listed here. */
const viewOrder = ["edit", "git", "review", "history", "agent"] as const;
const sourceTools: readonly { readonly tool: SourceTool; readonly label: string }[] = [
  { tool: "find", label: "Find and replace" }, { tool: "outline", label: "Outline" },
  { tool: "check", label: "Code Check" }, { tool: "preferences", label: "Source preferences" },
  { tool: "shortcuts", label: "Keyboard shortcuts" },
];
const sourceFormats: readonly { readonly command: SourceCommand; readonly label: string }[] = [
  { command: "bold", label: "Bold" }, { command: "italic", label: "Italic" },
  { command: "inline-math", label: "Inline math" }, { command: "display-math", label: "Display math" },
  { command: "comment", label: "Toggle comment" }, { command: "complete", label: "Completion" },
  { command: "line", label: "Go to line" },
];
const authoringModes: readonly { readonly mode: EditorAuthoringMode; readonly label: string }[] = [
  { mode: "source", label: "Code" }, { mode: "visual", label: "Visual" },
];
export function EditorSourceChrome({ document, tools, readOnly, mode, onModeChange }: {
  readonly document: EditorDocument; readonly tools: SourceToolsHandle | null; readonly readOnly: boolean;
  readonly mode: EditorAuthoringMode; readonly onModeChange: (mode: EditorAuthoringMode) => void;
}) {
  const menu = useEditorMenu();
  return <header className="qe-source-header"><strong title={document.file.path}>{document.file.path}</strong>
    <div className="qe-authoring-modes" role="group" aria-label="Editor mode">
      {authoringModes.map(entry => <button type="button" key={entry.mode} aria-pressed={mode === entry.mode}
        onClick={() => onModeChange(entry.mode)}>{entry.label}</button>)}
    </div>
    {mode === "source" && <details className="qe-project-menu" {...menu.disclosure}><summary className="q-button q-icon-button" aria-label="Source actions" title="Source actions"><Icon name="more" /></summary><nav aria-label="Source actions">
      {sourceTools.map(({ tool, label }) => <Button size="small" variant="ghost" key={tool} disabled={!tools} onClick={() => {
        menu.close(); tools?.open(tool);
      }}>{label}</Button>)}
      <hr />
      {sourceFormats.map(({ command, label }) => <Button size="small" variant="ghost" key={command}
        disabled={!tools || (tools.readOnly ?? readOnly) && command !== "complete" && command !== "line"} onClick={() => {
          menu.close(); tools?.format(command);
        }}>{label}</Button>)}
    </nav></details>}
  </header>;
}
type ChromeProps = { readonly model: EditorChromeModel; readonly actions: EditorChromeActions; readonly metadata: Metadata };
export function EditorHeader({ model, actions, metadata }: ChromeProps) {
  const { workspace, document, userId, userName } = model.session;
  const menu = useEditorMenu();
  const peers = usePeers(document, { id: userId, name: userName });
  const pending = model.compilation.job?.status === "queued" || model.compilation.job?.status === "running";
  const persistence = model.snapshot?.persistence;
  const blocked = persistence?.kind === "offline" || persistence?.kind === "recovery" || persistence?.kind === "closed";
  useEffect(() => { window.document.title = `${pageLabels[model.page]} · ${workspace.project.name} · Quire`; }, [model.page, workspace.project.name]);
  return <header className="q-header qe-project-header"><BrandMark /><h1 className="q-sr-only">{pageLabels[model.page]}</h1>
    <nav className="qe-breadcrumb" aria-label="Breadcrumb"><Button variant="ghost" onClick={actions.projects}>Projects</Button><span aria-hidden="true">/</span><strong className="qe-title" title={workspace.project.name}>{workspace.project.name}</strong>{model.page !== "edit" && <><span aria-hidden="true">/</span><strong>{pageLabels[model.page]}</strong></>}</nav>
    {workspace.access.capabilities.join && <Button variant="primary" disabled={model.working || blocked} onClick={actions.join}>Join project to edit</Button>}
    {["edit", "review", "logs", "pdf-diff"].includes(model.page) && <Button className="qe-compile" variant={pending || workspace.access.capabilities.join ? "neutral" : "primary"} title={pending ? "Cancel compilation" : "Recompile (Ctrl/Cmd+Enter)"} disabled={!model.compilerAvailable || !workspace.access.capabilities.compile || blocked || model.working}
      onClick={pending ? actions.cancel : actions.compile}>{pending ? <Icon name="close" size={16} /> : <Glyph name="play" small />}<span className="qe-label">{pending ? "Cancel compile" : "Recompile"}</span></Button>}
    <Button className="qe-branch" title={`Branch ${workspace.scope.branch}`} disabled={!workspace.access.admitted} onClick={() => actions.navigate("git")}><Glyph name="git" small /><span className="qe-label qe-branch-name">{workspace.scope.branch}{metadata.git?.upstream && ` ↑${metadata.git.ahead} ↓${metadata.git.behind}`}</span></Button>
    {peers.length > 0 && <div className="qe-avatars" aria-label={`${peers.length} connected collaborators`}>{peers.slice(0, 2).map((peer, index) =>
      <button type="button" key={peer.id} className={`qe-avatar qe-avatar--${index}`} aria-label={peer.name} title={peer.name} onClick={actions.share}>{peer.name.split(/\s+/).filter(Boolean).slice(0, 2).map(part => part.slice(0, 1)).join("")}</button>)}
      {peers.length > 2 && <Button size="small" title="Connected collaborators" onClick={actions.share}>+{peers.length - 2}</Button>}</div>}
    <Button title="Share" onClick={actions.share}><Icon name="share" /><span className="qe-label">Share</span></Button>
    {model.page !== "edit" && <Button title="Back to editor" onClick={() => actions.navigate("edit")}><Icon name="arrowLeft" /><span className="qe-label">Back to editor</span></Button>}
    <details className="qe-project-menu qe-views-menu" {...menu.disclosure}><summary className="q-button" title="Views"><Icon name="layers" /><span className="qe-label">Views</span><Icon name="chevronDown" size={14} className="qe-menu-caret" /></summary><nav aria-label="Project views">
      {viewOrder.map(page =>
        <Button key={page} variant="ghost" disabled={!workspace.access.admitted && (page === "git" || page === "agent")} aria-current={model.page === page ? "page" : undefined} onClick={() => { menu.close(); actions.navigate(page); }}>{pageLabels[page]}</Button>)}
      <Button variant="ghost" disabled={!workspace.access.capabilities.chat} onClick={() => { menu.close(); actions.chat(); }}>Project chat</Button>
      <hr />
      <Button variant="ghost" onClick={actions.projects}>All projects</Button>
    </nav></details>
  </header>;
}
/** The single desktop view switcher: side panels open beside the editor, whole-page views replace it. */
export function EditorRail({ model, actions, metadata }: ChromeProps) {
  const { page } = model;
  const panel = (tool: ToolPanel) => page === "edit" && model.toolsOpen && model.tool === tool;
  const { admitted, actorId, capabilities: { chat } } = model.session.workspace.access;
  return <>
    <Button className="qe-rail-button" variant="ghost" data-indicator="panel" aria-label="Files" title="Files" aria-pressed={panel("files")} onClick={() => actions.tool("files")}><Glyph name="file" /></Button>
    <Button className="qe-rail-button" variant="ghost" data-indicator="panel" aria-label="Project search" title="Project search" aria-pressed={panel("search")} onClick={() => actions.tool("search")}><Glyph name="search" /></Button>
    <Button className="qe-rail-button qe-sigma" variant="ghost" data-indicator="panel" aria-label="Symbols" title="Symbols" aria-pressed={panel("symbols")} onClick={() => actions.tool("symbols")}>Σ</Button>
    <hr className="qe-rail-divider" />
    <Button className="qe-rail-button" variant="ghost" data-indicator="view" aria-label="Git" title={admitted ? "Git" : "Git requires project membership"} disabled={!admitted} aria-pressed={page === "git"} onClick={() => actions.navigate(page === "git" ? "edit" : "git")}><Glyph name="git" />{!!metadata.git?.files.length && <span className="qe-count">{metadata.git.files.length}</span>}</Button>
    <Button className="qe-rail-button" variant="ghost" data-indicator="view" aria-label="Review" title="Review" aria-pressed={page === "review"} onClick={() => actions.navigate(page === "review" ? "edit" : "review")}><Glyph name="review" /></Button>
    <Button className="qe-rail-button" variant="ghost" data-indicator="view" aria-label="History" title="History" aria-pressed={page === "history"} onClick={() => actions.navigate(page === "history" ? "edit" : "history")}><Glyph name="history" /></Button>
    <Button className="qe-rail-button" variant="ghost" data-indicator="panel" aria-label="Project chat" title={chat ? "Project chat" : "Project chat is unavailable for this access"} aria-pressed={page === "edit" && model.chatOpen} disabled={!chat} onClick={actions.chat}><Glyph name="chat" /></Button>
    <Button className="qe-rail-button" variant="ghost" data-indicator={page === "agent" ? "view" : "panel"} aria-label="Assistant" title={admitted ? "Assistant" : "Assistant requires project membership"} disabled={!admitted} aria-pressed={admitted && (page === "agent" || page === "edit" && model.assistantOpen)} onClick={actions.assistant}><Glyph name="assistant" /></Button>
    <Button className="qe-rail-button qe-settings" variant="ghost" data-indicator="panel" aria-label="Project settings" title={actorId ? "Project settings" : "Sign in to see project settings"} disabled={!actorId} aria-pressed={panel("settings")} onClick={() => actions.tool("settings")}><Glyph name="settings" /></Button>
  </>;
}
export function EditorStatus({ model, actions, metadata }: ChromeProps) {
  const { snapshot, compilation, location } = model;
  const job = compilation.job;
  let compileLabel = "Not compiled";
  const status = job?.status;
  if (job) switch (job.status) {
    case "queued": compileLabel = "Compile queued"; break;
    case "running": compileLabel = "Compiling"; break;
    case "succeeded": compileLabel = job.elapsedMs === null ? "Compiled" : `Compiled in ${(job.elapsedMs / 1000).toFixed(2)} s`; break;
    case "failed": compileLabel = "Compile failed"; break;
    case "timeout": compileLabel = "Compile timed out"; break;
    case "canceled": compileLabel = "Compile canceled"; break;
    default: compileLabel = assertNever(job.status);
  }
  const environmentState = !model.session.workspace.access.admitted ? "guest" : metadata.environment ? "ready" : metadata.error ? "error" : metadata.loaded ? "missing" : "loading";
  const environmentLabels = { guest: "View only", ready: "", error: "Environment unavailable", missing: "No compiler environment", loading: "Loading environment" } as const;
  const engines = { pdflatex: "pdfLaTeX", latex: "LaTeX", xelatex: "XeLaTeX", lualatex: "LuaLaTeX", plain: "Plain TeX" } as const;
  return <>
    <span className={`qe-compile-status qe-compile-status--${status ?? "none"}`}>{compileLabel}</span>
    <span className="qe-status-environment" data-environment-state={environmentState} title={environmentState === "missing" ? "This project's compiler environment is not available on this installation" : undefined}>{engines[model.session.workspace.project.settings.engine]} · {metadata.environment?.label ?? environmentLabels[environmentState]}</span>
    <Button size="small" variant="ghost" onClick={() => actions.navigate("logs")}>{job ? `${job.diagnostics.length} ${job.diagnostics.length === 1 ? "diagnostic" : "diagnostics"}` : "Compile logs"}</Button>
    <span className="qe-status-spacer" />
    {location && <Button className="qe-status-location" size="small" variant="ghost" disabled={!compilation.preview || model.page !== "edit" && model.page !== "logs"} onClick={actions.sourceToPdf} title="Jump from source to PDF">Ln {location.line}, Col {location.column}</Button>}
    <span className="qe-status-encoding">UTF-8</span>
    <span className="qe-status-save" role="status" aria-live="polite" data-save-state={snapshot?.persistence.kind} data-save-revision={snapshot?.persistence.kind === "saved" ? snapshot.persistence.revision : undefined}>
      {snapshot?.persistence.kind === "saved" ? model.sourceTracking ? "Shared source saved · tracking on" : "Shared source saved" : snapshot?.readOnlyReason ?? (snapshot?.persistence.kind === "saving" ? "Saving changes" : "Opening source")}</span>
    {metadata.error && <span role="alert">{metadata.error}</span>}
  </>;
}
export function EditorRecovery({ retained, discard, copy }: {
  readonly retained: readonly RecoveryRecord[];
  readonly discard?: (key: string) => void;
  readonly copy: (text: string) => void;
}) {
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const selected = retained.find(entry => entry.key === selectedKey);
  return <>{retained.map(entry => <details className="qe-message" key={entry.key}>
    {"raw" in entry ? <>
      <summary>Recovery record preserved but unreadable</summary>
      <textarea aria-label="Raw recovery record" readOnly value={entry.raw} />
      <Button onClick={() => copy(entry.raw)}>Copy raw record</Button>
    </> : <>
      <summary>Unsaved local source retained: {entry.file.path}</summary>
      <textarea aria-label={`Retained source: ${entry.file.path}`} readOnly value={entry.text} />
      <Button onClick={() => copy(entry.text)}>Copy retained source</Button>
    </>}
    {discard && <Button variant="danger" onClick={() => setSelectedKey(entry.key)}>Discard recovery copy…</Button>}
  </details>)}{selected && discard && <Modal open title="Discard recovery copy?" onClose={() => setSelectedKey(null)}
    footer={<><Button onClick={() => setSelectedKey(null)}>Cancel</Button><Button variant="danger" onClick={() => { discard(selected.key); setSelectedKey(null); }}>Discard copy</Button></>}>
    <p>This removes {"raw" in selected ? "the unreadable recovery record" : `the retained local text for ${selected.file.path}`}. Copy it first if you still need it.</p>
  </Modal>}</>;
}
