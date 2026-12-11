import { createRoot } from "react-dom/client";
import type { Id } from "@quire/contracts";
import { createSession } from "../../../apps/web/src/session";
import { loadEditorWorkspace, parseEditorRoute } from "../../../apps/web/src/features/editor/shared";
import type { EditorWorkspace } from "../../../apps/web/src/features/editor/shared";
import { PdfComparison } from "../../../apps/web/src/features/editor/pdf";
import "../../../apps/web/src/styles/tokens.css";
import "../../../apps/web/src/styles/global.css";
import "../../../apps/web/src/features/editor/pdf/pdf.css";

/** Mounts the production comparison view; the host only replaces its workspace like the editor session does. */
export async function mountComparison(projectId: Id, otherProjectId: Id) {
  const session = createSession();
  await session.refresh();
  const load = async (id: Id) => {
    const route = parseEditorRoute(`/projects/${id}/edit`);
    if (!route) throw new TypeError("Invalid comparison test route");
    return loadEditorWorkspace(session.client, route);
  };
  const element = document.createElement("div");
  document.body.append(element);
  const root = createRoot(element);
  const errors: string[] = [];
  const onError = (error: Error) => { errors.push(error.message); };
  let workspace = await load(projectId);
  let renders = 0;
  const render = (next: EditorWorkspace) => {
    workspace = next;
    renders += 1;
    // A fresh callback each render, as an unmemoized host would pass.
    root.render(<PdfComparison client={session.client} workspace={next} onError={error => onError(error)} />);
  };
  render(workspace);
  window.comparison = {
    errors,
    get renders() { return renders; },
    /** Same values, new object identities: the session controller's ordinary refresh. */
    refreshEquivalent() {
      render({ ...workspace, scope: { ...workspace.scope }, access: { ...workspace.access },
        requestHeaders: { ...workspace.requestHeaders } });
    },
    /** A complete server reload of the same scope and authority. */
    async reloadFromServer() { render(await load(workspace.scope.projectId)); },
    async switchProject() { render(await load(otherProjectId)); },
    unmount() { root.unmount(); element.remove(); },
  };
}
declare global {
  interface Window {
    /** Every changed-pages summary the view has shown, recorded by the test. */
    comparisonSummaries?: string[];
    comparison: {
      readonly errors: string[];
      readonly renders: number;
      refreshEquivalent(): void;
      reloadFromServer(): Promise<void>;
      switchProject(): Promise<void>;
      unmount(): void;
    };
  }
}
