import { useEffect, useRef, useState } from "react";
import { ArtifactSchema, IdSchema, endpoints } from "@quire/contracts";
import type { Artifact, HistoryVersion } from "@quire/contracts";
import { Button } from "../../../ui";
import { editorValue } from "../shared";
import type { EditorClient, EditorWorkspace } from "../shared";
import { useArtifact } from "./artifact";
import { comparePdfs } from "./difference";
import type { PdfDifference } from "./difference";
import { PdfViewer } from "./viewer";
import { DifferencePages } from "./difference-pages";

// Saving and compiling can each checkpoint the same source. Keep one choice
// per revision and tree, retaining a selected snapshot while it is readable.
function pdfRevisions(history: readonly HistoryVersion[], selected: { from: string; to: string }) {
  const revisions = new Map<string, HistoryVersion>();
  for (const version of history) {
    const { id, revision, tree } = version.snapshot;
    const key = `${revision}:${tree}`;
    const existing = revisions.get(key);
    if (!existing) revisions.set(key, version);
    else {
      const keep = id === selected.from || id === selected.to ? version : existing;
      revisions.set(key, { ...keep, labels: [...existing.labels, ...version.labels] });
    }
  }
  return [...revisions.values()];
}

export function PdfComparison({ client, workspace, onError }: {
  readonly client: EditorClient;
  readonly workspace: EditorWorkspace;
  readonly onError: (error: Error) => void;
}) {
  const [versions, setVersions] = useState<readonly HistoryVersion[]>([]);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [mode, setMode] = useState<"side-by-side" | "overlay">("side-by-side");
  const [result, setResult] = useState<PdfDifference | null>(null);
  const [artifact, setArtifact] = useState<Artifact | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [pdfView, setPdfView] = useState(false);
  const [page, setPage] = useState<{ readonly page: number } | null>(null);
  const abort = useRef<AbortController | null>(null);
  const live = useRef({ workspace, onError });
  live.current = { workspace, onError };
  const selection = useRef({ from, to });
  selection.current = { from, to };
  const { data, error } = useArtifact({ client, workspace, artifact });
  // Equivalent workspace refreshes keep history, selections and an in-flight
  // comparison. A different scope, actor, project token or permission ends them.
  const projectId = workspace.scope.projectId;
  const branch = workspace.scope.branch;
  const actorId = workspace.access.actorId;
  const token = workspace.requestHeaders["x-project-token"];
  const canRead = workspace.access.capabilities.read;
  const canCompile = workspace.access.capabilities.compile;
  const branchRevision = workspace.access.branchRevision;
  const historyDays = workspace.access.benefits.historyDays;
  const end = () => {
    const controller = abort.current;
    abort.current = null;
    controller?.abort();
    setBusy(false);
  };
  useEffect(() => {
    setLoading(true); setVersions([]); setFrom(""); setTo("");
    setResult(null); setArtifact(null); setPage(null);
    return end;
  }, [client, projectId, branch, actorId, token, canRead, canCompile]);
  // Saved revisions and the history window can change under the same authority:
  // re-list without resetting choices that remain accessible.
  useEffect(() => {
    const controller = new AbortController();
    const current = live.current.workspace;
    if (!canRead) { setLoading(false); return () => controller.abort(); }
    void (async () => {
      const all: HistoryVersion[] = [];
      let cursor: string | undefined;
      do {
        const next = editorValue(await client.call(endpoints.historyList, {
          params: { p: current.scope.projectId }, query: { branch: current.scope.branch, limit: 100, cursor },
          body: undefined, headers: current.requestHeaders,
        }, controller.signal));
        all.push(...next.items.filter(item => item.accessible));
        cursor = next.nextCursor ?? undefined;
      } while (cursor);
      if (controller.signal.aborted) return;
      const previous = selection.current;
      const choices = pdfRevisions(all, previous);
      const available = new Set<string>(choices.map(version => version.snapshot.id));
      if ((previous.from && !available.has(previous.from)) || (previous.to && !available.has(previous.to))) {
        // A compared revision left the readable history: its result is no longer shown.
        end(); setResult(null); setArtifact(null); setPage(null);
      }
      setVersions(choices);
      const nextTo = available.has(previous.to) ? previous.to : choices[0]?.snapshot.id ?? "";
      setFrom(available.has(previous.from) ? previous.from : choices.find(item => item.snapshot.id !== nextTo)?.snapshot.id ?? nextTo);
      setTo(nextTo);
      setLoading(false);
    })().catch(cause => {
      if (!(cause instanceof Error)) throw cause;
      if (!controller.signal.aborted) { live.current.onError(cause); setLoading(false); }
    });
    return () => controller.abort();
  }, [client, projectId, branch, actorId, token, canRead, canCompile, branchRevision, historyDays]);
  const compare = async () => {
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    const current = live.current.workspace;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(600_000)]);
    setBusy(true); setResult(null); setArtifact(null); setPage(null);
    try {
      const next = await comparePdfs({ client, workspace: current, fromSnapshotId: IdSchema.parse(from),
        toSnapshotId: IdSchema.parse(to), mode, signal });
      const job = editorValue(await client.call(endpoints.compileGet, {
        params: { id: next.toJobId }, query: {}, body: undefined, headers: current.requestHeaders,
      }, signal));
      const output = job.artifacts.find(item => item.id === next.artifactId);
      if (!output) throw new TypeError("Rendered diff PDF is absent from its generating compile job");
      if (controller.signal.aborted) return;
      setResult(next); setArtifact(ArtifactSchema.parse(output));
      setPage({ page: next.regions[0]?.page ?? 1 });
    } catch (cause) {
      if (!(cause instanceof Error)) throw cause;
      if (!controller.signal.aborted) live.current.onError(cause);
    } finally {
      // A superseded or ended comparison leaves its successor's state alone.
      if (abort.current === controller) { abort.current = null; setBusy(false); }
    }
  };
  const revision = (side: "From" | "To", value: string, setValue: (value: string) => void) =>
    <label>{side} revision <select aria-label={`${side} revision`} value={value} disabled={busy || loading} onChange={event => {
      setValue(event.target.value); setResult(null); setArtifact(null);
    }}>
      {versions.map(version => <option key={version.id} value={version.snapshot.id}>
        Revision {version.snapshot.revision}{version.labels.length ? ` · ${version.labels.map(label => label.name).join(", ")}` : ""}
      </option>)}
    </select></label>;
  return <div className="q-pdf-content">
    <div className="q-pdf-toolbar">
      {revision("From", from, setFrom)}{revision("To", to, setTo)}
      <label>Comparison mode <select aria-label="Comparison mode" value={mode} disabled={busy} onChange={event => {
        if (event.target.value === "side-by-side" || event.target.value === "overlay") {
          setMode(event.target.value); setResult(null); setArtifact(null);
        }
      }}><option value="side-by-side">Side by side</option><option value="overlay">Overlay</option></select></label>
      <Button variant="primary" disabled={busy || !from || !to || from === to || !canCompile}
        onClick={() => void compare()}>Compare PDFs</Button>
      {busy && <Button onClick={end}>Stop waiting</Button>}
    </div>

    {result && <div className="q-pdf-toolbar" aria-label="Changed PDF pages">
      <span>{result.regions.length} changed {result.regions.length === 1 ? "page" : "pages"}:</span>
      {result.regions.map(region => <Button key={region.page} aria-pressed={region.page === page?.page} onClick={() =>
        setPage({ page: region.page })}>Page {region.page}</Button>)}
      <Button aria-pressed={pdfView} onClick={() => setPdfView(!pdfView)}>{pdfView ? "View page regions" : "View diff PDF"}</Button>
      {data && !pdfView && <a className="q-button q-button--neutral q-button--regular"
        href={data.url} download={data.name}>Download diff PDF</a>}
      <p>Text reflow can change several pages at once.</p>
    </div>}
    {data && result ? pdfView ? <PdfViewer compact data={data} browser={false} location={page} onError={onError} /> :
      <DifferencePages client={client} workspace={workspace} result={result}
        page={page?.page ?? result.regions[0]?.page ?? 1} /> :
      <div className="q-pdf-body q-pdf-empty">{error ? <p role="alert">{error}</p> :
        <p role={busy ? "status" : undefined}>{loading ? "Loading revisions…" : busy ? "Compiling and comparing both revisions…"
          : result ? "Loading comparison…" : versions.length < 2 ? <><strong>Nothing to compare yet</strong>
          <span>PDF comparison needs two saved revisions.</span></>
          : !canCompile ? <strong>PDF comparison requires compile access.</strong>
          : <><strong>Choose two revisions</strong><span>Then select Compare PDFs to see the pages that changed.</span></>}</p>}
      </div>}
  </div>;
}
