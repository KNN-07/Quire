import { assertNever } from "@quire/contracts";
import { Icon } from "../../../ui";
import type { SourceEdit, VisualPanelProps } from "../shared";
import { VisualEditError } from "./model";
import { IncludedFile } from "./IncludedFile";
import { Prose, SourceField } from "./Prose";
import type { ParsedLatex, VisualNode } from "./model";
import { tableShape } from "./structures";
import { Figure } from "./Figure";

export type NodeProps = {
  readonly editor: VisualPanelProps;
  readonly parsed: ParsedLatex;
  readonly node: VisualNode;
  readonly apply: (edits: readonly SourceEdit[]) => boolean;
  readonly report: (error: Error) => void;
};
export function Nodes(props: NodeProps) {
  const { node, parsed } = props;
  const children = node.children.map((child, index) => <Nodes {...props} key={index + ":" + child.kind} node={child} />);
  const prose = !children.length || children.length === 1 && node.children[0]?.kind === "text"
    ? <Prose context={props} /> : children;
  switch (node.kind) {
    case "text":
      return parsed.source.slice(node.from, node.to).trim()
        ? <Prose context={props} /> : parsed.source.slice(node.from, node.to);
    case "paragraph": return <div className="q-visual-paragraph">{children}</div>;
    case "heading": return <div className="q-visual-heading" data-command={node.command} role="group" aria-label={`${node.command} heading`}>
      {prose}
    </div>;
    case "abstract": return <section className="q-visual-abstract" aria-label="Abstract"><h2>Abstract</h2>
      <div>{prose}</div></section>;
    case "byline": return node.content.from === node.content.to ? null :
      <div className="q-visual-byline" aria-label={node.command}>{children}</div>;
    case "bold": return <strong className="q-visual-bold">{prose}</strong>;
    case "italic": return <em className="q-visual-italic">{prose}</em>;
    case "list": return node.command === "enumerate" ? <ol>{children}</ol> : <ul>{children}</ul>;
    case "item": return <li>{children}</li>;
    case "math": return <label className="q-visual-math" data-inline={node.command === "$" || node.command === "\\("}><Icon name="sigma" size={14} />
      <SourceField context={props} range={node.content} label="Math expression" literal />
    </label>;
    case "include": return <IncludedFile {...props} />;
    case "bibliography": return <div className="q-visual-bibliography"><Icon name="book" size={17} /><label>Bibliography
      <SourceField context={props} range={node.content} label="Bibliography files" literal /></label></div>;
    case "citation": case "reference":
      return <span className="q-visual-token" title={node.command}>
        <span aria-hidden="true">{node.kind === "citation" ? "[" : "§"}</span>
        <SourceField context={props} range={node.content} label={node.command + " target"} literal />
        {node.kind === "citation" && <span aria-hidden="true">]</span>}
      </span>;
    case "island": {
      const raw = parsed.source.slice(node.from, node.to);
      if (raw === "\\and") return <span className="q-visual-and">·</span>;
      if (raw === "\\maketitle" || raw === "\\end{document}" || /^\\bibliographystyle\{[^{}]*\}$/.test(raw)) return null;
      return <details className="q-visual-island">
        <summary><Icon name="code" size={14} />{node.command === "comment" ? "Comment" : node.command || "LaTeX source"}</summary>
        <SourceField context={props} range={node} label="Preserved LaTeX source" literal />
      </details>;
    }
    case "table": {
      const shape = tableShape(parsed.source, node);
      if (!shape) return <details open className="q-visual-island"><summary>Complex table source</summary>
        <SourceField context={props} range={node} label="Table source" literal /></details>;
      return <div className="q-visual-table"><div className="q-visual-table-scroll" role="region"
        aria-label="Table cells" tabIndex={0}><table style={{
          minInlineSize: `calc(var(--q-space-15) * ${shape.rows[0]?.length ?? 1})`,
        }}><caption>Table</caption><tbody>
        {shape.rows.map((row, index) => <tr key={index}>{row.map((cell, column) => <td key={column}>
          <SourceField context={props} range={cell} label={`Row ${index + 1} column ${column + 1}`} literal tableCell />
        </td>)}</tr>)}
      </tbody></table></div>
      <label>Column alignment (l, c, r)
        <input className="q-input" aria-label="Column alignment" value={parsed.source.slice(shape.columns.from, shape.columns.to)}
          readOnly={props.editor.document.getSnapshot().readOnly}
          onChange={event => {
            const value = event.currentTarget.value;
            const count = value.replace(/[^lcr]/g, "").length;
            if (/^[lcr| ]+$/.test(value) && count === (shape.rows[0]?.length ?? count)) {
              props.apply([{ ...shape.columns, insert: value }]);
            } else props.report(new VisualEditError("INVALID_INPUT", "Keep one l, c or r alignment per table column."));
          }} />
      </label></div>;
    }
    case "figure": return <><Figure editor={props.editor} parsed={parsed} node={node} apply={props.apply} report={props.report} />
      <details><summary>Figure source</summary><SourceField context={props} range={node} label="Figure source" literal /></details></>;
    default: return assertNever(node.kind);
  }
}
