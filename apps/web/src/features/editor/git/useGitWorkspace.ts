import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { endpoints } from "@quire/contracts";
import type { Operation, ResponseOf } from "@quire/contracts";
import { EditorApiError } from "../shared";
import type { GitPanelProps } from "../shared";
import type {
  CompareTarget, GitBranch, GitConflict, GitLog, GitRemote, GitRemoteAction, GitResolution, GitStatus,
} from "./types";
import { remoteActions } from "./types";
import {
  createGitToken, downloadRenderedComparison, readRenderedComparison,
  runRemoteAction, startRenderedComparison, stageHunks, discardHunks,
  commitStaged, createNamedBranch, mergeNamedBranch, resolveMergeConflict,
} from "./operations";

type RenderedState = {
  readonly target: CompareTarget;
  readonly sourceKey: string;
  readonly operation: Operation;
  readonly previewUrl: string | null;
  readonly artifactId: string | null;
};
function comparisonSource(scope: string, status: GitStatus, version: number | null, target: CompareTarget) {
  return JSON.stringify([scope, status.head, version, target === "staged" ? status.staged : null]);
}
type WorkspaceState = {
  readonly status: GitStatus | null;
  readonly version: number | null;
  readonly branches: readonly GitBranch[];
  readonly log: GitLog;
  readonly availability: ResponseOf<typeof endpoints.connectionAvailability>;
  readonly remote: GitRemote;
};
const emptyState: WorkspaceState = {
  status: null, version: null, branches: [], log: [], availability: {}, remote: { kind: "unlinked" },
};
const busyRetryDelays = [150, 400, 1000, 2000] as const;

/** Git reads share the branch lease with writers, so a read beside a write can briefly be refused. */
async function retryBusy(load: (signal?: AbortSignal) => Promise<void>, signal?: AbortSignal): Promise<void> {
  for (const delay of busyRetryDelays) {
    try {
      await load(signal);
      return;
    } catch (cause) {
      if (!(cause instanceof EditorApiError) || cause.code !== "BRANCH_BUSY" || signal?.aborted) throw cause;
      await new Promise(resolve => setTimeout(resolve, delay));
    }
  }
  await load(signal);
}

/**
 * The latest action outcome per actor and project branch. A pull or fetch can reload the
 * whole editor, which remounts this panel, and a background refresh must not
 * erase it, so the outcome lives outside the component.
 */
type Outcome = { readonly tone: "status" | "error"; readonly text: string };
const outcomes = new Map<string, Outcome>();
const outcomeListeners = new Set<() => void>();
function publishOutcome(scope: string, outcome: Outcome | null): void {
  if (outcome) outcomes.set(scope, outcome);
  else outcomes.delete(scope);
  for (const listener of outcomeListeners) listener();
}
function subscribeOutcomes(listener: () => void): () => void {
  outcomeListeners.add(listener);
  return () => { outcomeListeners.delete(listener); };
}
const remoteConflicts = new Set(["VERSION_CONFLICT", "CURSOR_CONFLICT", "REMOTE_BINDING_NOT_FOUND"]);

async function loadRemote(props: Pick<GitPanelProps, "client" | "workspace">, signal?: AbortSignal): Promise<GitRemote> {
  const projectId = props.workspace.scope.projectId;
  const bound = await props.client.call(endpoints.remoteBindingGet, {
    params: { p: projectId }, query: {}, body: undefined, headers: props.workspace.requestHeaders,
  }, signal);
  if ("error" in bound) return { kind: "unavailable", reason: bound.error.message };
  const binding = bound.data.binding;
  if (!binding) return { kind: "unlinked" };
  const connection = binding.connection;
  if (!connection) return { kind: "foreign", binding };
  if (connection.state !== "ready") return { kind: "disconnected", binding, connection };
  const actions = remoteActions(binding.provider);
  const cursors = await Promise.all(actions.map(action => props.client.call(endpoints.connectionCursor, {
    params: { id: connection.id }, query: { action, projectId }, body: undefined,
  }, signal)));
  const read: { readonly cursor: string | null; readonly grantVersion: number }[] = [];
  for (const result of cursors) {
    if ("error" in result) return { kind: "unavailable", reason: result.error.message };
    read.push(result.data);
  }
  return {
    kind: "ready", binding, connection,
    grantVersion: read[0]?.grantVersion ?? connection.version,
    cursors: Object.fromEntries(actions.map((action, index) => [action, read[index]?.cursor ?? null])),
  };
}

export function useGitWorkspace(props: GitPanelProps) {
  const [state, setState] = useState<WorkspaceState>(emptyState);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState("");
  const { access, scope } = props.workspace;
  const outcomeScope = `${access.actorId ?? `anonymous:${access.source}`}:${scope.projectId}:${scope.branch}`;
  const outcome = useSyncExternalStore(subscribeOutcomes, () => outcomes.get(outcomeScope));
  const setOutcome = useCallback((tone: Outcome["tone"], text: string) =>
    publishOutcome(outcomeScope, text ? { tone, text } : null), [outcomeScope]);
  const error = outcome?.tone === "error" ? outcome.text : loadError;
  const [conflict, setConflict] = useState<GitConflict | null>(null);
  const message = outcome?.tone === "status" ? outcome.text
    : conflict ? "Resolve every conflicted file before completing the merge." : "";
  const [comparison, setRendered] = useState<RenderedState | null>(null);
  const rendered = comparison && state.status
    && comparison.sourceKey === comparisonSource(outcomeScope, state.status, state.version, comparison.target)
    ? comparison : null;
  const [tokenSecret, setTokenSecret] = useState("");

  const load = useCallback(async (signal?: AbortSignal) => {
    const project = {
      params: { p: props.workspace.scope.projectId },
      query: { branch: props.workspace.scope.branch },
      body: undefined,
      headers: props.workspace.requestHeaders,
    };
    const [status, branches, log] = await Promise.all([
      props.client.callWithMetadata(endpoints.gitStatus, project, signal),
      props.client.call(endpoints.gitBranches, project, signal),
      props.client.call(endpoints.gitLog, {
        ...project, query: { ...project.query, limit: 50 },
      }, signal),
    ]);
    const [remote, availability] = await Promise.all([
      loadRemote({ client: props.client, workspace: props.workspace }, signal),
      props.client.call(endpoints.connectionAvailability, {
        params: {}, query: {}, body: undefined,
      }, signal),
    ]);
    if ("error" in status.result) {
      throw new EditorApiError(status.result.error.code,
        `Git status: ${status.result.error.message} ${JSON.stringify(status.result.error.details ?? {})}`);
    }
    if ("error" in branches) {
      throw new EditorApiError(branches.error.code,
        `Git branches: ${branches.error.message} ${JSON.stringify(branches.error.details ?? {})}`);
    }
    if ("error" in log) {
      throw new EditorApiError(log.error.code,
        `Git log: ${log.error.message} ${JSON.stringify(log.error.details ?? {})}`);
    }
    setState({
      status: status.result.data,
      version: status.metadata.expectedVersion,
      branches: branches.data,
      log: log.data.items,
      availability: "error" in availability ? {} : availability.data,
      remote,
    });
  }, [props.client, props.workspace]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    void retryBusy(load, controller.signal).then(() => {
      if (!controller.signal.aborted) { setLoading(false); setLoadError(""); }
    }).catch((cause: unknown) => {
      if (!controller.signal.aborted) {
        if (cause instanceof Error) setLoadError(cause.message);
        else throw cause;
        setLoading(false);
      }
    });
    return () => controller.abort();
  }, [load]);
  useEffect(() => () => {
    if (comparison?.previewUrl) URL.revokeObjectURL(comparison.previewUrl);
  }, [comparison?.previewUrl]);
  useEffect(() => {
    if (comparison && !rendered) setRendered(null);
  }, [comparison, rendered]);

  const run = useCallback(async (action: () => Promise<string | void>) => {
    setBusy(true); setLoadError(""); setOutcome("status", "");
    try {
      await props.document?.flush();
      const result = await action();
      if (!result) {
        await load();
        return true;
      }
      // The action already succeeded on the server; a refresh collision must not replace that result.
      setOutcome("status", result);
      try {
        await retryBusy(load);
      } catch (cause) {
        if (!(cause instanceof Error)) throw cause;
        setOutcome("status", `${result} The Git view has not refreshed yet (${cause.message}). Use Refresh in History to try again.`);
      }
      return true;
    } catch (cause) {
      if (cause instanceof Error) setOutcome("error", cause.message || "The Git request failed. Check your input and try again.");
      else throw cause;
      return false;
    } finally {
      setBusy(false);
    }
  }, [load, props.document, setOutcome]);

  const mutation = () => {
    const status = state.status;
    const version = state.version;
    if (!status || version === null) throw new TypeError("Git status is not loaded");
    return { status, version };
  };

  return {
    ...state, loading, busy, error, message, conflict, rendered, tokenSecret,
    clearOutcome: () => setOutcome("status", ""),
    copy: async (value: string, description: string) => {
      try {
        await navigator.clipboard.writeText(value);
        setOutcome("status", `${description} copied.`);
      } catch {
        setOutcome("error", "Clipboard unavailable. Select and copy the value manually.");
      }
    },
    reload: () => run(async () => { await load(); return "Git status refreshed."; }),
    switchBranch: (branch: string) => run(async () => {
      await props.navigation.changeBranch(branch);
    }),
    stage: (hunkIds: readonly string[], staged: boolean) => run(async () => {
      const current = mutation();
      await stageHunks({
        context: { client: props.client, workspace: props.workspace },
        ...current, hunkIds, staged,
      });
    }),
    discard: (hunkIds: readonly string[]) => run(async () => {
      const current = mutation();
      await discardHunks({
        context: { client: props.client, workspace: props.workspace },
        ...current, hunkIds,
      });
      await props.refreshWorkspace();
      return "Selected browser changes discarded.";
    }),
    commit: (input: { readonly message: string; readonly compileFirst: boolean }) => run(async () => {
      const current = mutation();
      const operation = await commitStaged({
        context: { client: props.client, workspace: props.workspace },
        ...current, ...input,
      });
      return operation.status === "succeeded" ? "Commit created." : `Commit ${operation.status}.`;
    }),
    createBranch: async (name: string) => {
      const created = await run(async () => {
        const current = mutation();
        await createNamedBranch({
          context: { client: props.client, workspace: props.workspace },
          version: current.version, name,
        });
        return `Created branch ${name}.`;
      });
      if (created) await props.navigation.changeBranch(name);
      return created;
    },
    merge: (from: string) => run(async () => {
      const current = mutation();
      const result = await mergeNamedBranch({
        context: { client: props.client, workspace: props.workspace },
        ...current, from,
      });
      if (result.kind === "conflict") {
        setConflict(result.conflict);
        return undefined;
      }
      setConflict(null);
      await props.refreshWorkspace();
      return "Branch merged.";
    }),
    resolve: (resolutions: readonly GitResolution[]) => run(async () => {
      if (!conflict) throw new TypeError("No merge conflict is open");
      await resolveMergeConflict({
        context: { client: props.client, workspace: props.workspace },
        conflict, resolutions,
      });
      setConflict(null);
      await props.refreshWorkspace();
      return "Merge conflict resolved and committed.";
    }),
    compare: (target: CompareTarget) => run(async () => {
      const current = mutation();
      const operation = await startRenderedComparison({
        context: { client: props.client, workspace: props.workspace },
        status: current.status, version: current.version, target,
      });
      setRendered({ target, operation, previewUrl: null, artifactId: null,
        sourceKey: comparisonSource(outcomeScope, current.status, current.version, target) });
      return "Rendered comparison started.";
    }),
    refreshRendered: () => run(async () => {
      if (!rendered) throw new TypeError("No rendered comparison is running");
      const result = await readRenderedComparison({
        context: { client: props.client, workspace: props.workspace },
        operationId: rendered.operation.id,
      });
      if (!result.preview || !result.artifactId) {
        setRendered({ ...rendered, operation: result.operation });
        return result.operation.status === "failed"
          ? `Rendered comparison failed: ${result.operation.errorCode ?? "unknown"}.`
          : `Rendered comparison ${result.operation.status}.`;
      }
      const previewUrl = URL.createObjectURL(new Blob([result.preview], { type: "image/png" }));
      setRendered({ ...rendered, operation: result.operation, previewUrl, artifactId: result.artifactId });
      return "Rendered comparison ready.";
    }),
    downloadRendered: () => run(async () => {
      if (!rendered?.artifactId) throw new TypeError("Rendered comparison is not ready");
      await downloadRenderedComparison({
        context: { client: props.client, workspace: props.workspace },
        artifactId: rendered.artifactId,
      });
    }),
    createToken: (input: { readonly name: string; readonly expiresAt: string }) => run(async () => {
      setTokenSecret(await createGitToken({
        context: { client: props.client, workspace: props.workspace }, ...input,
      }));
      return "Git token created.";
    }),
    clearToken: () => setTokenSecret(""),
    remoteAction: (action: GitRemoteAction) => run(async () => {
      try {
        const operation = await runRemoteAction({
          context: { client: props.client, workspace: props.workspace }, remote: state.remote, action,
        });
        return `Remote ${action} ${operation.status}.`;
      } catch (cause) {
        if (cause instanceof EditorApiError && remoteConflicts.has(cause.code)) {
          await load();
          throw new EditorApiError(cause.code, `The remote link changed since this page loaded. It has been refreshed; review it and try ${action} again.`);
        }
        throw cause;
      }
    }),
    clearConflict: () => { setConflict(null); setOutcome("status", ""); },
  };
}
