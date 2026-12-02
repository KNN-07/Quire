import { useEffect, useState } from "react";
import { endpoints } from "@quire/contracts";
import { Button, Icon } from "../../../ui";
import { editorValue } from "../shared";
import { parseLatex } from "./parser";
import { proseText } from "./model";
import type { VisualNode } from "./model";
import type { NodeProps } from "./Nodes";
import { SourceField } from "./Prose";

function excerpt(source: string) {
  const { nodes } = parseLatex(source, "");
  const heading = nodes.find(node => node.kind === "heading");
  const prose = nodes.find(node => node.kind === "paragraph" && node.from >= (heading?.to ?? 0)
    && node.children.some(child => child.kind === "text" && source.slice(child.from, child.to).trim()));
  const read = (node: VisualNode): string => {
    if (node.children.length) return node.children.map(read).join("");
    if (node.command === "comment") return "";
    const raw = source.slice(node.content.from, node.content.to);
    return node.kind === "text" ? proseText(raw).text : raw;
  };
  return { title: heading && read(heading), text: prose && read(prose).trim() };
}

export function IncludedFile(props: NodeProps) {
  const { editor, node, parsed } = props;
  const { client, workspace } = editor;
  const persistence = editor.document.getSnapshot().persistence.kind;
  const target = parsed.source.slice(node.content.from, node.content.to);
  const file = workspace.files.find(entry => entry.kind === "file" && entry.editable &&
    (entry.path === target || entry.path === target + ".tex"));
  const id = file?.id;
  const revision = file?.version.revision;
  const [preview, setPreview] = useState<ReturnType<typeof excerpt> | null>(null);
  const [error, setError] = useState("");
  const { scope, requestHeaders } = workspace;
  useEffect(() => {
    setPreview(null); setError("");
    if (!id) return undefined;
    const abort = new AbortController();
    void client.call(endpoints.fileDocument, { params: { p: scope.projectId, f: id },
      query: { branch: scope.branch }, headers: requestHeaders, body: undefined }, abort.signal)
      .then(result => { if (!abort.signal.aborted) setPreview(excerpt(editorValue(result).text)); })
      .catch((failure: unknown) => {
        if (!abort.signal.aborted) setError(failure instanceof Error ? failure.message : "Preview unavailable");
      });
    return () => abort.abort();
  }, [client, scope.projectId, scope.branch, id, revision, requestHeaders]);
  const open = async () => {
    if (!file) return;
    try { await editor.navigation.openFile(file.id); }
    catch (failure) { if (!(failure instanceof Error)) throw failure; props.report(failure); }
  };
  return <section className="q-visual-include" aria-label={file?.path ?? target}>
    <div className="q-visual-include-head">
      {file ? <Button variant="ghost" aria-label={"Open " + file.path} title={"Open " + file.path}
        disabled={persistence !== "saved" && persistence !== "saving"} onClick={() => { void open(); }}>
        <Icon name="file" size={14} /><span>{file.path}</span><Icon name="arrowRight" size={14} />
      </Button> : <span>{target || "Missing file path"}</span>}
      <details className="q-visual-target"><summary title="Edit include path" aria-label="Edit include path"><Icon name="edit" size={14} /></summary>
        <label>Include path<SourceField context={props} range={node.content} label={node.command + " target"} literal /></label>
      </details>
    </div>
    {preview?.title && <h3>{preview.title}</h3>}
    {preview?.text && <p className="q-visual-excerpt">{preview.text}</p>}
    {(!file || error) && <p className="q-visual-note">{file ? error : "Included file is unavailable."}</p>}
  </section>;
}
