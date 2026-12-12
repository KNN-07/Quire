import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Button, Icon, IconButton } from "../../../ui";
import type { SourceEdit, SourceSelection, VisualPanelProps } from "../shared";
import { commandEdits, needsAccessRefresh } from "../shared";
import { applyVisualEdits, parseDocument, selectionEdit, sourceRevision } from "./commands";
import { VisualEditError } from "./model";
import { tsvTable } from "./structures";
import { prepareImagePaste, prepareProjectFigure } from "./upload";
import { clipboardImage, projectFigure } from "./media";
import { Nodes } from "./Nodes";
import { focusSource, proseSelection, SourceField } from "./Prose";
import "./visual.css";

export function VisualPanel(props: VisualPanelProps) {
  const { document, onHandle, selection, onSelectionChange } = props;
  const status = useSyncExternalStore(document.subscribe, document.getSnapshot, document.getSnapshot);
  const subscribe = useMemo(() => (listener: () => void) => {
    document.source.observe(listener);
    return () => document.source.unobserve(listener);
  }, [document]);
  const revision = useSyncExternalStore(subscribe, () => sourceRevision(document));
  const parsed = useMemo(() => parseDocument(document), [document, revision]);
  const boundary = parsed.nodes.findIndex(entry => entry.command === "document boundary");
  const preamble = boundary < 0 ? [] : parsed.nodes.slice(0, boundary + 1);
  const bodyNodes = boundary < 0 ? parsed.nodes : [
    ...preamble.filter(entry => entry.kind === "heading" || entry.kind === "byline"), ...parsed.nodes.slice(boundary + 1),
  ];
  const pendingFocus = useRef<SourceSelection | null>(null);
  const root = useRef<HTMLElement>(null);
  const abort = useRef<AbortController | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const online = status.persistence.kind === "saved" || status.persistence.kind === "saving";
  const report = (failure: Error) => setError(failure.message);
  const apply = (edits: readonly SourceEdit[]) => {
    try { applyVisualEdits(document, parsed, edits); setError(null); return true; }
    catch (failure) { if (!(failure instanceof Error)) throw failure; report(failure); return false; }
  };
  const insert = (text: string, start = text.length, end = start, at = selection, focus = true) => {
    const edit = selectionEdit(at, text);
    const next = { anchor: edit.from + start, head: edit.from + end };
    pendingFocus.current = focus ? next : null;
    if (apply([edit])) onSelectionChange(next);
    else pendingFocus.current = null;
  };
  useLayoutEffect(() => {
    if (pendingFocus.current) {
      focusSource(root.current, pendingFocus.current, parsed.source);
      pendingFocus.current = null;
    }
  }, [parsed]);
  useEffect(() => {
    const dom = root.current?.ownerDocument;
    const changed = () => {
      const next = proseSelection(root.current, parsed.source);
      if (next) onSelectionChange(next);
    };
    dom?.addEventListener("selectionchange", changed);
    return () => dom?.removeEventListener("selectionchange", changed);
  }, [onSelectionChange, parsed.source]);
  const bodyStart = preamble.at(-1)?.to ?? 0;
  const commandSelection = selection.head === 0 && selection.anchor === 0
    ? { anchor: bodyStart, head: bodyStart } : selection;
  useEffect(() => {
    const focusAt = (head: number, anchor = head) => focusSource(root.current, { anchor, head }, parsed.source);
    onHandle({
      focus: () => { if (!pendingFocus.current) focusAt(selection.head, selection.anchor); },
      select: next => { onSelectionChange(next); focusAt(next.head, next.anchor); },
      reveal: location => {
        if (location.fileId !== document.file.id) return;
        const lines = parsed.source.split("\n").slice(0, location.line - 1);
        focusAt(lines.reduce((sum, line) => sum + line.length + 1, 0) + location.column - 1);
      },
      replaceSelection: (text, packageInsertion) => {
        const { edits, caret } = commandEdits(parsed.source, commandSelection, text, packageInsertion);
        applyVisualEdits(document, parsed, edits);
        setError(null);
        pendingFocus.current = { anchor: caret, head: caret };
        onSelectionChange(pendingFocus.current);
      },
    });
    return () => onHandle(null);
  }, [document, onHandle, parsed, selection, onSelectionChange]);
  useEffect(() => () => abort.current?.abort(), [document]);
  const wrap = (open: string, placeholder: string, close = "}") => {
    const selected = parsed.source.slice(Math.min(commandSelection.anchor, commandSelection.head),
      Math.max(commandSelection.anchor, commandSelection.head)) || placeholder;
    insert(open + selected + close, open.length, open.length + selected.length, commandSelection);
  };
  const images = props.workspace.files.filter(projectFigure);
  const addParagraph = () => {
    const ending = bodyNodes.flatMap(entry => entry.kind === "paragraph" ? entry.children : [])
      .find(entry => entry.command === "end" && parsed.source.slice(entry.from, entry.to) === "\\end{document}");
    const at = ending?.from ?? parsed.source.length;
    const prefix = at === 0 ? "" : "\n\n";
    const placeholder = "New paragraph";
    insert(prefix + placeholder + "\n", prefix.length, prefix.length + placeholder.length, { anchor: at, head: at });
  };
  const recoverAccess = needsAccessRefresh(status.persistence);
  return <section className="q-visual" ref={root} aria-label="Visual editor" onPaste={event => {
    const pasteSelection = proseSelection(root.current, parsed.source) ?? selection;
    if (Array.from(event.clipboardData.items).some(item => item.kind === "file")) {
      event.preventDefault();
      if (status.readOnly || abort.current) return;
      let file: File | null;
      try { file = clipboardImage(event.clipboardData); }
      catch (failure) { if (!(failure instanceof Error)) throw failure; report(failure); return; }
      if (!file) return;
      if (!online) { report(new VisualEditError("OFFLINE", "Reconnect before uploading an image.")); return; }
      const controller = new AbortController();
      abort.current = controller;
      setBusy(true);
      void prepareImagePaste(props, file, pasteSelection, controller.signal).then(edits => {
        if (controller.signal.aborted) return;
        document.replace(edits);
        setError(null);
      }).catch((failure: unknown) => {
        if (!(failure instanceof Error)) throw failure;
        if (!controller.signal.aborted) report(failure);
      }).finally(() => {
        if (abort.current === controller) { setBusy(false); abort.current = null; }
      });
    } else {
      const text = event.clipboardData.getData("text/plain");
      if (text.includes("\t")) { event.preventDefault(); if (!status.readOnly) {
        try {
          const table = "\n" + tsvTable(text) + "\n";
          insert(table, table.length, table.length, pasteSelection, false);
        }
        catch (failure) { if (!(failure instanceof Error)) throw failure; report(failure); }
      } }
    }
  }}>
    <div className="q-visual-toolbar" role="group" aria-label="Visual formatting">
      <div className="q-visual-tool-group">
        <Button variant="ghost" title="Heading" aria-label="Heading" onClick={() => wrap("\\section{", "Section title")} disabled={status.readOnly}>
          <span className="q-visual-type-icon" aria-hidden="true">Tt</span><span className="q-visual-heading-label">Heading</span>
        </Button>
        <Button className="q-visual-letter" variant="ghost" title="Bold" aria-label="Bold" disabled={status.readOnly}
          onClick={() => wrap("\\textbf{", "Bold text")}><b>B</b></Button>
        <Button className="q-visual-letter" variant="ghost" title="Italic" aria-label="Italic" disabled={status.readOnly}
          onClick={() => wrap("\\emph{", "Italic text")}><i>I</i></Button>
        <IconButton variant="ghost" icon="list" label="List" disabled={status.readOnly}
          onClick={() => wrap("\\begin{itemize}\n\\item ", "List item", "\n\\end{itemize}")} />
      </div>
      <div className="q-visual-tool-group">
        <IconButton variant="ghost" icon="sigma" label="Math" disabled={status.readOnly} onClick={() => wrap("$", "x", "$")} />
        <IconButton variant="ghost" icon="book" label="Citation" disabled={status.readOnly} onClick={() => wrap("\\cite{", "key")} />
        <IconButton variant="ghost" icon="link" label="Reference" disabled={status.readOnly} onClick={() => wrap("\\ref{", "label")} />
        <IconButton variant="ghost" icon="template" label="Table" disabled={status.readOnly}
          onClick={() => { const table = "\n" + tsvTable("Column 1\tColumn 2\nValue\tValue") + "\n";
            const first = table.indexOf("Column 1"); insert(table, first, first + "Column 1".length, commandSelection); }} />
      </div>
      <label className="q-visual-image-picker" title={images.length ? "Insert project image" : "No project images. Paste an image to insert it."}>
        <Icon name="image" size={16} /><span>Figure</span><Icon name="chevronDown" size={12} />
        <select aria-label="Insert project image" value="" disabled={status.readOnly || busy || !images.length}
          onChange={event => {
            const path = event.currentTarget.value;
            if (!path) return;
            const controller = new AbortController();
            abort.current = controller;
            setBusy(true);
            void prepareProjectFigure(props, path, commandSelection, controller.signal).then(edits => {
              if (!controller.signal.aborted) { document.replace(edits); setError(null); }
            }).catch((failure: unknown) => {
              if (!(failure instanceof Error)) throw failure;
              if (!controller.signal.aborted) report(failure);
            }).finally(() => {
              if (abort.current === controller) { setBusy(false); abort.current = null; }
            });
          }}>
          <option value="">Choose image…</option>
          {images.map(file =>
            <option value={file.path} key={file.id}>{file.path}</option>)}
        </select>
      </label>
    </div>
    {status.readOnly && <div className="q-visual-notice" role="status"><Icon name="lock" />
      <span>{status.readOnlyReason}</span>{recoverAccess && <Button size="small" onClick={() => {
        void props.refreshWorkspace().catch((failure: unknown) => { if (failure instanceof Error) report(failure); });
      }}>Reconnect</Button>}</div>}
    {status.persistence.kind === "offline" && <p role="status" className="q-visual-notice">Offline edits are waiting to sync.</p>}
    {busy && <div role="status" className="q-visual-notice">Preparing image… <Button size="small" onClick={() => abort.current?.abort()}>Cancel image insertion</Button></div>}
    {error && <p role="alert" className="q-visual-notice q-visual-error">{error}</p>}
    <div className="q-visual-body" tabIndex={0}>
      <article className="q-visual-document" key={document.file.id} aria-label={document.file.path}>
        {bodyNodes.map((entry, index) => <Nodes key={index + ":" + entry.kind} editor={props}
          parsed={parsed} node={entry} apply={apply} report={report} />)}
        {!status.readOnly && <Button className="q-visual-add" variant="ghost" size="small" onClick={addParagraph}>
          <Icon name="plus" size={14} /> Add paragraph</Button>}
        <details className="q-visual-source"><summary><Icon name="code" size={15} /> LaTeX source <Icon name="chevronDown" size={14} /></summary>
          <SourceField context={{ editor: props, parsed, apply }} range={{ from: 0, to: parsed.source.length }}
            label="Document LaTeX source" literal />
        </details>
      </article>
    </div>
  </section>;
}
