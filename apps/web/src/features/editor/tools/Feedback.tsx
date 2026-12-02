import { Icon } from "../../../ui";
import type { ToolState } from "./use-tool";

export function Feedback({ state }: { readonly state: ToolState }) {
  return <>
    {state.blocked && <p role="status" className="editor-tools__note" data-tone="warning"><Icon name="lock" size={14} />{state.blocked}</p>}
    {state.busy && <p role="status" className="editor-tools__note"><span className="q-spinner" aria-hidden="true" />Working...</p>}
    {state.error && <p role="alert" className="editor-tools__note editor-tools__error" data-tone="error"><Icon name="warning" size={14} />{state.error}</p>}
    {state.message && <p role="status" className="editor-tools__note" data-tone="success"><Icon name="check" size={14} />{state.message}</p>}
  </>;
}
