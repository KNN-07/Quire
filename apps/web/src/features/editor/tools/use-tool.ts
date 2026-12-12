import { useCallback, useState, useSyncExternalStore } from "react";
import { ZodError } from "zod";
import type { ToolsPanelProps } from "../shared";
import { toolBlocked } from "./actions";

const subscribeEmpty = () => () => {};
const emptySnapshot = () => null;

export function useTool(props: ToolsPanelProps) {
  useSyncExternalStore(props.document?.subscribe ?? subscribeEmpty, props.document?.getSnapshot ?? emptySnapshot);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const clearFeedback = useCallback(() => { setMessage(""); setError(""); }, []);
  const run = useCallback(async (action: () => Promise<void>, signal?: AbortSignal) => {
    setBusy(true);
    clearFeedback();
    try { await action(); }
    catch (caught) {
      if (signal?.aborted) return;
      if (!(caught instanceof Error)) throw caught;
      setError(caught instanceof ZodError ? caught.issues.map(issue => issue.message).join("; ") : caught.message);
    } finally { if (!signal?.aborted) setBusy(false); }
  }, [clearFeedback]);
  const blocked = toolBlocked(props);
  const connecting = props.document?.getSnapshot().persistence.kind === "connecting";
  return { busy, message, error, run, setMessage, clearFeedback, blocked,
    /** Transient connection setup disables tools without a visible notice. */
    notice: connecting ? null : blocked,
    canWrite: props.workspace.access.capabilities.edit && !blocked && !busy };
}

export type ToolState = ReturnType<typeof useTool>;
