import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { Preferences } from "@quire/contracts";
import { Button, Icon, Modal, Spinner } from "../../ui";
import { SourcePanel } from "./source";
import type { SourceToolsHandle } from "./source";
import { draftKey, readDraft } from "./source/tracking";
import { sourceToolsClient } from "./source/tools-client";
import { VisualPanel } from "./visual";
import { ToolsPanel } from "./tools";
import type { ToolPanel } from "./tools";
import { PdfPanel } from "./pdf";
import type { DiagnosticFixRequest, PdfPanelHandle } from "./pdf";
import { ReviewPanel } from "./review";
import { GitPanel } from "./git";
import { AssistantPanel } from "./assistant";
import { EditorApiError, needsAccessRefresh, parseEditorRoute } from "./shared";
import type { AuthoringHandle, CompileController, CompileState, EditorDocument, EditorNavigation, EditorPageProps, EditorRoute, LanguageActionRequest, ReviewThreadRequest, SourceLocation, SourceSelection } from "./shared";
import { EditorWorkspaceFrame } from "./workspace";
import type { EditorAuthoringMode, EditorPanes } from "./workspace";
import { EditorSessionController } from "./session-controller";
import type { EditorSessionSnapshot } from "./session-controller";
import { EditorHeader, EditorRail, EditorRecovery, EditorSourceChrome, EditorStatus, useEditorMetadata } from "./chrome";
import type { EditorChromeActions, EditorChromeModel } from "./chrome";

const subscribeEmpty = () => () => undefined;
const snapshotEmpty = () => null;
const sessionLoading: EditorSessionSnapshot = { kind: "loading" };
const visualWhileSuggesting = "Switch to Editing in Source before using Visual. Your suggestions draft is kept.";
/** A saved default view selects the authoring producer and which panes start visible. */
function defaultPanes(view: Preferences["defaultView"]): EditorPanes {
  return view === "source" ? "authoring" : view === "pdf" ? "secondary" : "both";
}
type SessionExpiryProps = { readonly finishSessionExpiry?: (() => void) | undefined; readonly signIn?: () => void };
export function EditorPage(props: EditorPageProps & SessionExpiryProps) {
  const route = parseEditorRoute(props.path);
  if (!route) return <main><h1>Project editor not found</h1><Button onClick={() => props.navigate("/projects")}>Back to projects</Button></main>;
  return <EditorSession {...props} route={route} key={`${route.projectId}:${route.branch ?? "main"}:${route.shareToken}`} />;
}
function EditorSession(props: EditorPageProps & SessionExpiryProps & { readonly route: EditorRoute }) {
  const { route, client } = props;
  const scopeKey = `${route.projectId}:${route.branch ?? "main"}:${route.shareToken}`;
  const [controller, setController] = useState<EditorSessionController | null>(null);
  const session = useSyncExternalStore(controller?.subscribe ?? subscribeEmpty, controller?.getSnapshot ?? (() => sessionLoading));
  const loaded = session.kind === "ready" ? session : null;
  const pendingLocation = useRef<SourceLocation | null>(null);
  const activeAuthoring = useRef<{ readonly document: EditorDocument; readonly handle: AuthoringHandle } | null>(null);
  const viewer = useRef<PdfPanelHandle | null>(null);
  const [error, setError] = useState("");
  const [expiryError, setExpiryError] = useState("");
  const [generation, setGeneration] = useState(0);
  const [working, setWorking] = useState(false);
  const [mode, setMode] = useState<EditorAuthoringMode>("source");
  const [panes, setPanes] = useState<EditorPanes>("both");
  const [paneRequest, setPaneRequest] = useState<{ readonly pane: "authoring" | "secondary" } | null>(null);
  const [tool, setTool] = useState<ToolPanel>("files");
  const [toolsOpen, setToolsOpen] = useState(() => matchMedia("(min-width:1024px)").matches);
  const [assistantOpen, setAssistantOpen] = useState(() => matchMedia("(min-width:1280px)").matches);
  const [dialog, setDialog] = useState<"share" | null>(null);
  /** The right side panel hosts either the Assistant or the collaborator chat, one at a time. */
  const [side, setSide] = useState<"assistant" | "chat">("assistant");
  const [selection, setSelection] = useState<SourceSelection>({ anchor: 0, head: 0 });
  const [authoring, setAuthoring] = useState<AuthoringHandle | null>(null);
  const [sourceTools, setSourceTools] = useState<SourceToolsHandle | null>(null);
  const [sourceTracking, setSourceTracking] = useState(false);
  const [compile, setCompile] = useState<CompileController | null>(null);
  const [compilation, setCompilation] = useState<CompileState>({ job: null, preview: null });
  const [diagnosticFix, setDiagnosticFix] = useState<DiagnosticFixRequest | null>(null);
  const [threadContext, setThreadContext] = useState<ReviewThreadRequest | null>(null);
  const [languageAction, setLanguageAction] = useState<LanguageActionRequest | null>(null);
  const snapshot = useSyncExternalStore(loaded?.document?.subscribe ?? subscribeEmpty, loaded?.document?.getSnapshot ?? snapshotEmpty);
  const metadata = useEditorMetadata(client, loaded?.workspace ?? null);
  const trackingEnabled = loaded?.document
    ? readDraft(draftKey(loaded.workspace, loaded.document), loaded.document).enabled : sourceTracking;
  const toolsSession = useRef(loaded);
  toolsSession.current = loaded;
  const toolsClient = useMemo(() => sourceToolsClient(client, () => {
    const current = toolsSession.current;
    return current === null || current.document !== null
      && readDraft(draftKey(current.workspace, current.document), current.document).enabled;
  }), [client]);
  useEffect(() => () => { toolsSession.current = null; }, []);
  const visibleMode = trackingEnabled ? "source" : mode;
  useEffect(() => { if (trackingEnabled && mode === "visual") setMode("source"); }, [trackingEnabled, mode]);
  useEffect(() => { if (!trackingEnabled && error === visualWhileSuggesting) setError(""); }, [trackingEnabled, error]);
  const report = useCallback((cause: unknown) => { if (cause instanceof Error) setError(cause.message); else throw cause; }, []);
  const run = useCallback(async (action: () => Promise<unknown>) => {
    setError(""); setWorking(true);
    try { await action(); } catch (cause) { report(cause); } finally { setWorking(false); }
  }, [report]);
  const { finishSessionExpiry } = props;
  const recoverSession = useCallback(() => {
    if (!finishSessionExpiry) return;
    try {
      controller?.preserveOnExpiry();
      finishSessionExpiry();
    } catch (cause) {
      if (!(cause instanceof Error)) throw cause;
      setExpiryError(cause.message);
    }
  }, [controller, finishSessionExpiry]);
  useEffect(recoverSession, [recoverSession]);
  useEffect(() => {
    let active = true;
    const next = new EditorSessionController(client, route);
    setController(next); setError("");
    void next.start().then(() => {
      const value = next.getSnapshot();
      if (active && value.kind === "ready") {
        const tracking = value.document && readDraft(draftKey(value.workspace, value.document), value.document).enabled;
        setMode(value.preferences.defaultView === "visual" && !tracking ? "visual" : "source");
        setPanes(defaultPanes(value.preferences.defaultView));
      }
    }).catch(cause => { if (active) report(cause); });
    return () => { active = false; void next.dispose().catch(cause => window.reportError(cause)); };
  }, [client, scopeKey, generation, report]);
  const refreshWorkspace = useCallback(async () => {
    if (!controller) throw new EditorApiError("EDITOR_LOADING", "The editor is still connecting");
    const before = controller.getSnapshot();
    const recoveringAccess = before.kind === "ready" && needsAccessRefresh(before.document?.getSnapshot().persistence);
    try {
      if (await controller.refresh()) setSelection({ anchor: 0, head: 0 });
    } catch (cause) {
      if (controller.getSnapshot().kind === "loading") report(cause);
      throw cause;
    }
    const after = controller.getSnapshot();
    if (before.kind === "ready" && after.kind === "ready" && (recoveringAccess || before.userId !== after.userId)) await props.onSessionChange();
  }, [controller, props.onSessionChange, report]);
  const go = useCallback(async (page: EditorRoute["page"], branch?: string) => {
    if (!controller) throw new EditorApiError("EDITOR_LOADING", "The editor is still connecting");
    props.navigate(await controller.path(page, branch));
  }, [controller, props.navigate]);
  const navigation = useMemo<EditorNavigation>(() => ({
    async openFile(fileId) {
      if (!controller) throw new EditorApiError("EDITOR_LOADING", "The editor is still connecting");
      await controller.openFile(fileId); setSelection({ anchor: 0, head: 0 });
      setPanes(current => current === "secondary" ? "both" : current);
      setPaneRequest({ pane: "authoring" });
      if (!["edit", "logs", "review"].includes(route.page)) await go("edit");
    },
    changeBranch: branch => go("edit", branch),
    revealPdf: location => {
      if (!viewer.current) throw new EditorApiError("PDF_LOADING", "The PDF viewer is still connecting");
      viewer.current.reveal(location);
      setPanes(current => current === "authoring" ? "both" : current);
      setPaneRequest({ pane: "secondary" });
    },
    async revealSource(location) {
      if (!controller) throw new EditorApiError("EDITOR_LOADING", "The editor is still connecting");
      await controller.openFile(location.fileId);
      pendingLocation.current = location;
      const value = controller.getSnapshot();
      const text = value.kind === "ready" ? value.document?.source.toJSON() ?? "" : "";
      const prefix = text.split("\n").slice(0, location.line - 1);
      const at = prefix.reduce((sum, line) => sum + line.length + 1, 0) + location.column - 1;
      setSelection({ anchor: at, head: at });
      setPanes(current => current === "secondary" ? "both" : current);
      setPaneRequest({ pane: "authoring" });
      if (value.kind === "ready" && activeAuthoring.current?.document === value.document) {
        activeAuthoring.current.handle.reveal(location); pendingLocation.current = null;
      }
      if (!["edit", "logs", "review"].includes(route.page)) await go("edit");
    },
  }), [controller, go, route.page]);
  const onHandle = useCallback((handle: AuthoringHandle | null) => {
    activeAuthoring.current = handle && loaded?.document ? { handle, document: loaded.document } : null;
    setAuthoring(handle);
    if (handle && pendingLocation.current) { handle.reveal(pendingLocation.current); pendingLocation.current = null; }
  }, [loaded?.document]);
  const recompile = useCallback(async () => {
    if (!viewer.current) throw new EditorApiError("COMPILER_LOADING", "Compilation is still connecting");
    await viewer.current.recompile();
  }, []);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.isComposing || !controller || controller.getSnapshot().kind !== "ready" || window.document.querySelector("dialog[open]")) return;
      if (event.key === "Enter") { event.preventDefault(); event.stopPropagation(); void run(recompile); }
      else if (event.key.toLowerCase() === "s") { event.preventDefault(); event.stopPropagation(); void run(controller.settle); }
      else if (event.shiftKey && event.key.toLowerCase() === "f") { event.preventDefault(); event.stopPropagation(); setTool("search"); setAssistantOpen(false); setToolsOpen(true); }
    };
    const leaving = (event: BeforeUnloadEvent) => {
      const value = controller?.getSnapshot();
      const status = value?.kind === "ready" ? value.document?.getSnapshot().persistence : null;
      if (controller?.recoveryCopies().length || status && status.kind !== "saved" && status.kind !== "connecting") event.preventDefault();
    };
    window.addEventListener("keydown", key, true); window.addEventListener("beforeunload", leaving);
    return () => { window.removeEventListener("keydown", key, true); window.removeEventListener("beforeunload", leaving); };
  }, [run, recompile, controller]);
  if (finishSessionExpiry) return <main className="qe-loading">
    <h1>Session expired</h1>
    {expiryError ? <>
      <p role="alert">This tab could not store your recovery copies. Copy your local source before leaving this page.</p>
      <EditorRecovery retained={controller?.recoveryCopies() ?? []} copy={text => { void run(() => navigator.clipboard.writeText(text)); }} />
      {error && <p role="alert">{error}</p>}
      <Button onClick={recoverSession}>Retry saving recovery copies</Button>
    </> : <Spinner label="Preserving local source" />}
  </main>;
  if (!loaded || !controller) return <main className="qe-loading"><h1>Project editor</h1>{error ? <><p role="alert">{error}</p><Button onClick={() => setGeneration(value => value + 1)}>Retry editor</Button></> : <Spinner label="Opening project editor" />}</main>;
  const { workspace, document, preferences } = loaded;
  const { admitted, actorId } = workspace.access;
  const membersOnly = <p className="qe-message">This view requires project membership. Open Share to check your access.</p>;
  const common = { client, workspace, document, navigation, refreshWorkspace };
  const diagnostics = compilation.job?.diagnostics ?? [];
  const onPreferencesChange = (value: Preferences) => {
    if (value.defaultView !== preferences.defaultView) {
      if (value.defaultView === "visual" && trackingEnabled) setError(visualWhileSuggesting);
      else { setMode(value.defaultView === "visual" ? "visual" : "source"); setPanes(defaultPanes(value.defaultView)); }
    }
    controller.updatePreferences(value);
    window.document.documentElement.dataset["theme"] = value.theme;
    void props.onSessionChange().catch(report);
  };
  const source = document ? { ...common, document, preferences, selection, onSelectionChange: setSelection, onPreferencesChange, onHandle, diagnostics } : null;
  const committedSelection = trackingEnabled ? { anchor: 0, head: 0 } : selection;
  const chooseTool = (next: ToolPanel) => { setAssistantOpen(false); setToolsOpen(value => tool === next ? !value : true); setTool(next); };
  const prefix = document?.source.toJSON().slice(0, selection.head).split("\n") ?? [];
  const location: SourceLocation | null = document ? { fileId: document.file.id, line: prefix.length, column: (prefix.at(-1)?.length ?? 0) + 1 } : null;
  const openSide = (next: "assistant" | "chat") => {
    if (matchMedia("(max-width:1023px)").matches) setToolsOpen(false);
    setSide(next);
    if (route.page === "edit") { setAssistantOpen(value => side === next ? !value : true); return; }
    setAssistantOpen(true); void run(() => go("edit"));
  };
  const actions: EditorChromeActions = {
    navigate: page => { void run(() => go(page)); },
    projects: () => { void run(async () => {
      if (!controller) throw new EditorApiError("EDITOR_LOADING", "The editor is still connecting");
      await controller.settle(); await controller.dispose(); props.navigate("/projects");
    }); },
    tool: next => {
      if (route.page === "edit") { chooseTool(next); return; }
      setAssistantOpen(false); setTool(next); setToolsOpen(true); void run(() => go("edit"));
    },
    assistant: () => { openSide("assistant"); },
    share: () => { setAssistantOpen(false); if (matchMedia("(max-width:1023px)").matches) setToolsOpen(false); setDialog("share"); },
    chat: () => { openSide("chat"); },
    join: () => { void run(controller.join); },
    compile: () => { void run(recompile); },
    cancel: () => { void run(async () => { if (!compile) throw new EditorApiError("COMPILER_LOADING", "Compilation is still connecting"); await compile.cancel(); }); },
    sourceToPdf: () => { void run(async () => {
      if (!viewer.current || !location) throw new EditorApiError("NO_PREVIEW", "Compile a PDF and select a source location first");
      await viewer.current.forward(location);
      setPanes(current => current === "authoring" ? "both" : current);
      setPaneRequest({ pane: "secondary" });
    }); },
  };
  const changeMode = (next: EditorAuthoringMode) => {
    if (next === "visual" && trackingEnabled) {
      setError(visualWhileSuggesting);
      return;
    }
    setMode(next);
  };
  const model: EditorChromeModel = { session: loaded, page: route.page, tool, toolsOpen, assistantOpen: assistantOpen && side === "assistant", chatOpen: assistantOpen && side === "chat", snapshot, compilation, location, compilerAvailable: compile !== null, working, sourceTracking: trackingEnabled };
  const header = <><EditorHeader model={model} actions={actions} metadata={metadata} />
    {error && <p className="qe-message" role="alert">{error}</p>}
    <EditorRecovery retained={loaded.retained} discard={key => { void run(async () => controller.discardRecovery(key)); }} copy={text => { void run(() => navigator.clipboard.writeText(text)); }} /></>;
  return <><EditorWorkspaceFrame userId={loaded.userId} page={route.page} authoring={visibleMode} panes={panes} onPanesChange={setPanes} paneRequest={paneRequest}
    toolsOpen={toolsOpen} onToolsOpenChange={value => { if (value) { setAssistantOpen(false); setTool("files"); } setToolsOpen(value); }}
    assistantOpen={admitted && assistantOpen} sideLabel={side === "chat" ? "Project chat" : "Assistant"} onAssistantOpenChange={value => { if (value) { setToolsOpen(false); setSide("assistant"); } setAssistantOpen(value); }}
    rail={<EditorRail model={model} actions={actions} metadata={metadata} />}
    slots={{ header, tools: <ToolsPanel {...common} client={toolsClient} filesPresentation="compact" authoring={trackingEnabled ? null : authoring} panel={tool} onPanelChange={setTool} onPreferencesChange={onPreferencesChange}
      interfaceLanguage={props.interfaceLanguage} onSessionChange={props.onSessionChange} />,
      source: source ? <div className="qe-source">
        <EditorSourceChrome document={source.document} tools={visibleMode === "source" ? sourceTools : null} readOnly={snapshot?.readOnly ?? true}
          mode={visibleMode} onModeChange={changeMode} />
        {visibleMode === "visual" ? <VisualPanel {...source} /> : <SourcePanel {...source} presentation="embedded" onToolsHandle={setSourceTools} onTrackingChange={setSourceTracking}
          interfaceLanguage={props.interfaceLanguage} onSessionChange={props.onSessionChange}
          onLanguageAction={request => {
            setDiagnosticFix(null); setThreadContext(null); setLanguageAction(request);
            setToolsOpen(false); setSide("assistant"); setAssistantOpen(true);
          }} />}</div> : <p className="qe-message">No editable text file is selected. Open Files to create or select one.</p>,
      pdf: <PdfPanel {...common} presentation="embedded" environmentMissing={metadata.loaded && !metadata.error && !metadata.environment} preferences={preferences} onController={setCompile} onCompileStateChange={setCompilation} onViewer={value => { viewer.current = value; }} view={route.page === "logs" ? "logs" : route.page === "pdf-diff" ? "diff" : "pdf"}
        {...admitted && preferences.errorAssist && !trackingEnabled ? { onFixDiagnostic: (request: DiagnosticFixRequest) => {
          setThreadContext(null); setDiagnosticFix(request); void run(() => go("agent"));
        } } : {}} />,
      review: <ReviewPanel {...common} selection={committedSelection} view={route.page === "history" ? "history" : "review"}
        {...admitted ? { onAskThread: (request: ReviewThreadRequest) => { setDiagnosticFix(null); setThreadContext(request); void run(() => go("agent")); } } : {}} />,
      git: admitted ? <GitPanel {...common} preferences={preferences} onStatus={metadata.updateGit} /> : membersOnly,
      assistant: !admitted ? (route.page === "agent" ? membersOnly : null) : <><div className="qe-side" hidden={side !== "assistant" && route.page !== "agent"}><AssistantPanel {...common} preferences={preferences} onPreferencesChange={onPreferencesChange}
        languageAction={languageAction}
        selection={committedSelection} authoring={trackingEnabled ? null : authoring} citationClient={toolsClient} tracking={trackingEnabled}
        compile={compile} diagnostics={diagnostics} diagnosticFix={diagnosticFix} onClearDiagnosticFix={() => setDiagnosticFix(null)}
        threadContext={threadContext} onClearThreadContext={() => setThreadContext(null)} /></div>
        {side === "chat" && route.page !== "agent" && <div className="qe-side qe-side--chat"><ReviewPanel {...common} selection={selection} view="chat" /></div>}</>,
      status: <EditorStatus model={model} actions={actions} metadata={metadata} />,
    }} />
    {dialog && <Modal open className="qe-share-dialog" title={`Share “${workspace.project.name}”`} onClose={() => setDialog(null)}
      footer={<>{admitted && <a className="qe-share-dialog__git"
        href={`/projects/${workspace.scope.projectId}/git?branch=${encodeURIComponent(workspace.scope.branch)}`}>
        <Icon name="branch" size={16} />Share via Git</a>}
        {!actorId && props.signIn && <Button variant="primary" onClick={props.signIn}>Sign in</Button>}
        <Button onClick={() => setDialog(null)}>Done</Button></>}><ReviewPanel {...common} selection={selection} view={dialog} /></Modal>}</>;
}
