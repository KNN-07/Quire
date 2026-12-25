import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Button, Icon, Spinner, Tabs } from "../../../ui";
import type { CompileJob, CompileSettings } from "@quire/contracts";
import { EditorApiError } from "../shared";
import type { CompileState, PdfLocation, PdfPanelProps, SourceLocation } from "../shared";
import { useEditorMenu } from "../use-editor-menu";
import { useArtifact } from "./artifact";
import { PdfCompileController } from "./controller";
import { CompileLogs } from "./logs";
import type { DiagnosticFixRequest } from "./logs";
import { forwardSync, reverseSync } from "./navigation";
import { PdfViewer } from "./viewer";
import { PdfComparison } from "./comparison";
import "./pdf.css";

export type PdfPanelHandle = {
  readonly reveal: (location: PdfLocation) => void;
  readonly forward: (location: SourceLocation) => Promise<void>;
  readonly recompile: () => Promise<CompileJob>;
};
export type PdfPanelOptions = PdfPanelProps & {
  readonly presentation?: "standalone" | "embedded";
  readonly environmentMissing?: boolean;
  readonly view?: "pdf" | "logs" | "diff";
  readonly onViewer?: (handle: PdfPanelHandle | null) => void;
  readonly sourceLocation?: SourceLocation;
  readonly onFixDiagnostic?: (request: DiagnosticFixRequest) => void;
};
const empty: CompileState = { job: null, preview: null };
const noop = () => () => {};
/** Explains known compiler stop codes; a plain failed or timed-out job needs no second label, and an unknown code stays visible for support. */
function failureReason({ failureCode }: CompileJob): string {
  switch (failureCode) {
    case null: case "COMPILE_FAILED": return "";
    case "WALL_LIMIT": return " · time limit reached";
    case "MEMORY_LIMIT": return " · memory limit reached";
    case "WORKER_RESTARTED": case "WORKER_STOPPED": case "WORKER_LEASE_EXPIRED": return " · the compiler was interrupted, try again";
    case "POLICY_CHANGED": return " · compile settings changed on the server";
    default: return ` · ${failureCode}`;
  }
}
export function PdfPanel(props: PdfPanelOptions) {
  const { engine, mainFileId, environmentId, draft, stopOnFirstError } = props.workspace.project.settings;
  const baseSettings = useMemo<CompileSettings>(() => ({ engine, mainFileId, environmentId, draft, stopOnFirstError }),
    [engine, mainFileId, environmentId, draft, stopOnFirstError]);
  const [controller, setController] = useState<PdfCompileController | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [generation, setGeneration] = useState(0);
  const [action, setAction] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [automatic, setAutomatic] = useState(props.preferences.autoCompile);
  const [settings, setSettings] = useState<CompileSettings>(baseSettings);
  const [browser, setBrowser] = useState(props.preferences.viewer === "browser");
  const [location, setLocation] = useState<PdfLocation | null>(null);
  const [tab, setTab] = useState(props.view ?? "pdf");
  const callbacks = useRef(props);
  callbacks.current = props;
  const live = useRef({ controller, settings });
  live.current = { controller, settings };
  const recompile = useCallback(async (): Promise<CompileJob> => {
    const current = live.current;
    if (!current.controller) throw new EditorApiError("COMPILER_NOT_READY", "Wait for the compiler to connect");
    const { workspace } = callbacks.current;
    return current.controller.compile({ scope: workspace.scope, expectedRevision: workspace.access.branchRevision,
      settings: current.settings, clean: false });
  }, []);
  const onError = useCallback((cause: Error) => setError(cause.message), []);
  useEffect(() => {
    let active = true;
    setLoading(true); setError(null);
    const next = new PdfCompileController({ client: props.client, get workspace() { return callbacks.current.workspace; },
      document: props.document, onError: cause => { if (active) onError(cause); } });
    setController(next);
    void next.ready.then(() => {
      if (!active) return;
      callbacks.current.onController(next);
      setLoading(false);
    }).catch(cause => {
      if (!(cause instanceof Error)) throw cause;
      if (active) { setError(cause.message); setLoading(false); }
    });
    return () => { active = false; callbacks.current.onController(null); void next.dispose(); };
  }, [props.client, props.workspace.scope.projectId, props.workspace.scope.branch,
    props.workspace.requestHeaders["x-project-token"], props.document, generation, onError]);
  const state = useSyncExternalStore(controller?.subscribe ?? noop, controller?.getSnapshot ?? (() => empty));
  const documentState = useSyncExternalStore(props.document?.subscribe ?? noop,
    props.document?.getSnapshot ?? (() => null));
  useEffect(() => { callbacks.current.onCompileStateChange(state); }, [state]);
  useEffect(() => { if (props.view) setTab(props.view); }, [props.view]);
  useEffect(() => { controller?.configureAutomatic(automatic, settings); },
    [controller, automatic, settings, props.workspace.access.capabilities.compile]);
  useEffect(() => { setAutomatic(props.preferences.autoCompile); }, [props.preferences.autoCompile]);
  useEffect(() => { setBrowser(props.preferences.viewer === "browser"); }, [props.preferences.viewer]);
  useEffect(() => { setSettings(baseSettings); }, [baseSettings]);
  const artifact = state.preview?.artifact ?? null;
  const { data, error: artifactError } = useArtifact({ client: props.client, workspace: props.workspace, artifact });
  const previewJobId = artifact?.jobId;
  const forward = useCallback(async (source: SourceLocation) => {
    if (!previewJobId) throw new EditorApiError("NO_PREVIEW", "Compile a PDF before navigating");
    const targets = await forwardSync({ client: props.client, workspace: props.workspace, jobId: previewJobId }, source);
    const target = targets[0];
    if (!target) throw new EditorApiError("NO_SYNCTEX_MATCH", "No PDF location matches this source line");
    setLocation(target); setTab("pdf");
  }, [props.client, props.workspace, previewJobId]);
  useEffect(() => {
    const handle: PdfPanelHandle = {
      reveal: target => { setLocation(target); setTab("pdf"); },
      forward,
      recompile,
    };
    callbacks.current.onViewer?.(handle);
    return () => callbacks.current.onViewer?.(null);
  }, [forward, recompile]);
  const busy = state.job?.status === "running" || state.job?.status === "queued";
  const persistence = documentState?.persistence;
  const offline = persistence?.kind === "offline" || persistence?.kind === "recovery" || persistence?.kind === "closed";
  const canCompile = props.workspace.access.capabilities.compile && !offline && !loading;
  const run = async (operation: () => Promise<unknown>) => {
    setAction(true); setError(null); setNotice(null);
    try { await operation(); }
    catch (cause) { if (cause instanceof Error) setError(cause.message); else throw cause; }
    finally { setAction(false); }
  };
  const dirty = persistence && persistence.kind !== "saved";
  const sourceAhead = persistence?.kind === "saved" && state.preview !== null
    && persistence.revision > state.preview.snapshot.revision;
  const stale = state.preview?.stale || dirty || sourceAhead;
  const failed = state.job && ["failed", "timeout", "canceled"].includes(state.job.status);
  const reverse = async (target: PdfLocation) => {
    if (!previewJobId) return;
    const targets = await reverseSync({ client: props.client, workspace: props.workspace, jobId: previewJobId }, target);
    const source = targets[0];
    if (!source) throw new EditorApiError("NO_SYNCTEX_MATCH", "No source location matches this PDF point");
    await props.navigation.revealSource(source);
  };
  const viewerChoice = <label className="q-pdf-viewer-choice">Viewer <select aria-label="Viewer" value={browser ? "browser" : "builtin"}
    onChange={event => setBrowser(event.target.value === "browser")}>
    <option value="builtin">Built-in PDF.js</option><option value="browser">Browser</option>
  </select></label>;
  const options = useEditorMenu();
  const embedded = props.presentation === "embedded";
  // Embedded panels share the editor header's Recompile control, so the options popover holds settings only.
  const controls = <div className="q-pdf-toolbar">
      {embedded ? <strong className="q-pdf-options__title">Compile options</strong> : <>
        <Button variant={tab === "diff" ? "neutral" : "primary"} disabled={!canCompile || busy || action}
          onClick={() => void run(recompile)}>Recompile</Button>
        <Button disabled={!canCompile || !busy || action} onClick={() => void run(async () => controller?.cancel())}>Cancel compile</Button>
      </>}
      <label><input type="checkbox" checked={automatic} disabled={!canCompile}
        onChange={event => {
          controller?.configureAutomatic(event.target.checked, settings); setAutomatic(event.target.checked);
        }} />Automatic compile</label>
      <label><input type="checkbox" checked={settings.draft} disabled={!canCompile}
        onChange={event => {
          const next = { ...settings, draft: event.target.checked };
          controller?.configureAutomatic(automatic, next); setSettings(next);
        }} />Draft (skip images)</label>
      <label><input type="checkbox" checked={settings.stopOnFirstError} disabled={!canCompile}
        onChange={event => {
          const next = { ...settings, stopOnFirstError: event.target.checked };
          controller?.configureAutomatic(automatic, next); setSettings(next);
        }} />Stop on first error</label>
      {embedded && viewerChoice}
      <Button className="q-pdf-options__cache" size={embedded ? "small" : "regular"} variant={embedded ? "ghost" : "neutral"}
        disabled={!canCompile || busy || action} onClick={() => void run(async () => {
          await controller?.clearCache(); setNotice("Generated cache cleared. Uploaded source assets are unchanged.");
        })}>Clear generated cache</Button>
    </div>;
  const quietStatus = !loading && !stale && !offline && !notice && (props.presentation === "embedded" && state.job?.status === "succeeded" || !state.job);
  const emptyPreview = () => {
    if (artifactError) return <strong>Could not load the PDF</strong>;
    if (artifact || loading || busy) return <Spinner label={busy ? "Compiling" : "Loading compiled PDF"} />;
    if (failed) return <><strong>No PDF available</strong><span>Open Logs to check the last compilation.</span></>;
    return <><strong>No PDF yet</strong>
      {props.environmentMissing ? <span>The compiler is unavailable. Check the TeX environment in project settings.</span>
        : !props.workspace.access.capabilities.compile ? <span>Ask a collaborator with compile access to build the PDF.</span>
        : !offline && <><span>Recompile to preview your document.</span>{embedded && <kbd>Ctrl/Cmd+Enter</kbd>}</>}
    </>;
  };
  return <section className="q-pdf-panel" aria-label="Compilation and PDF" data-presentation={props.presentation ?? "standalone"}>
    {embedded ? <details className="q-pdf-options" {...options.disclosure}><summary aria-label="PDF options" title="PDF options"><Icon name="sliders" /><span className="q-sr-only">PDF options</span></summary>{controls}</details> : controls}
    <div className={`q-pdf-status${quietStatus ? " q-sr-only" : ""}`} role="status" aria-live="polite"
      data-compile-status={state.job?.status ?? "uncompiled"} data-preview-stale={stale}>
      {loading ? "Checking for a compiled PDF…" : state.job ?
        `Compile ${state.job.status} · revision ${state.job.snapshot.revision}${state.job.elapsedMs === null ? "" : ` · ${(state.job.elapsedMs / 1000).toFixed(2)} s`}${failureReason(state.job)}` :
        "No compilation yet."}
      {state.preview && <p>{failed ? "Showing the last successful PDF." :
        stale ? "The PDF is out of date." : "PDF is up to date."}
        {" "}Source revision {state.preview.snapshot.revision}.</p>}
      {offline && <p>Reconnect and save source before compiling.</p>}
      {notice && <p>{notice}</p>}
    </div>
    {(error || artifactError) && <div className="q-pdf-error" role="alert">
      <p>{error ?? artifactError}</p>
      <Button onClick={() => setGeneration(generation + 1)}>Reconnect and reload</Button>
    </div>}
    <Tabs label="PDF workspace" value={tab} onValueChange={value => {
      if (value === "pdf" || value === "logs" || value === "diff") setTab(value);
    }} items={[
      { value: "pdf", label: "PDF", content: <div className="q-pdf-content">
        {(props.presentation !== "embedded" || props.sourceLocation) && <div className="q-pdf-toolbar">
        {props.presentation !== "embedded" && viewerChoice}
        {props.sourceLocation && <Button disabled={!previewJobId || offline} onClick={() => {
          const source = props.sourceLocation;
          if (source) void run(() => forward(source));
        }}>Source to PDF</Button>}
        </div>}
        {data ? <PdfViewer compact={props.presentation === "embedded"} data={data} browser={browser} location={location} onReverse={reverse} onError={onError} /> :
          <div className="q-pdf-body q-pdf-empty"><p>{emptyPreview()}</p></div>}
      </div> },
      { value: "logs", label: "Logs", content: tab === "logs" ? <div className="q-pdf-content"><CompileLogs client={props.client}
        workspace={props.workspace} job={state.job} navigation={props.navigation} onError={onError} onFixDiagnostic={props.onFixDiagnostic} /></div> : null },
      { value: "diff", label: "PDF comparison", content: tab === "diff" ? <PdfComparison client={props.client}
        workspace={props.workspace} onError={onError} /> : null },
    ]} />
  </section>;
}
