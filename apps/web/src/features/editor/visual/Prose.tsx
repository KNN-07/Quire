import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { SourceSelection } from "../shared";
import type { Interval } from "./model";
import { proseText } from "./model";
import { fieldEdit } from "./commands";
import type { NodeProps } from "./Nodes";

export function proseSelection(root: HTMLElement | null, source: string): SourceSelection | null {
  const selection = window.getSelection();
  if (!selection?.anchorNode || !selection.focusNode) return null;
  const offset = (child: Node, at: number) => {
    const field = (child instanceof Element ? child : child.parentElement)?.closest<HTMLElement>(".q-visual-prose");
    if (!field || !root?.contains(field)) return null;
    const prefix = document.createRange();
    prefix.selectNodeContents(field);
    prefix.setEnd(child, at);
    const from = Number(field.dataset["sourceFrom"]);
    const to = Number(field.dataset["sourceTo"]);
    const { offsets } = proseText(source.slice(from, to));
    return from + (offsets[prefix.toString().length] ?? to - from);
  };
  const anchor = offset(selection.anchorNode, selection.anchorOffset);
  const head = offset(selection.focusNode, selection.focusOffset);
  return anchor === null || head === null ? null : { anchor, head };
}

/** Keep the browser's text node (and caret) when the shared document echoes a keystroke. */
export function Prose({ context, label = "Paragraph text" }: { readonly context: NodeProps; readonly label?: string }) {
  const { node, editor, parsed } = context;
  const range = node.content;
  const raw = parsed.source.slice(range.from, range.to);
  const { text: value, offsets } = useMemo(() => proseText(raw), [raw]);
  const ref = useRef<HTMLSpanElement>(null);
  const readOnly = editor.document.getSnapshot().readOnly;
  useLayoutEffect(() => {
    const field = ref.current;
    if (field && field.innerText !== value) field.textContent = value;
  }, [value]);
  return <span ref={ref} className="q-visual-prose" role="textbox" aria-label={label}
    aria-multiline="true" aria-readonly={readOnly} tabIndex={0} contentEditable={readOnly ? false : "plaintext-only"}
    data-source-from={range.from} data-source-to={range.to}
    onInput={event => {
      const field = event.currentTarget;
      if (readOnly) { field.textContent = value; return; }
      const edit = fieldEdit(value, { from: 0, to: value.length }, { text: field.innerText, literal: false });
      if (!context.apply([{ from: range.from + (offsets[edit.from] ?? raw.length),
        to: range.from + (offsets[edit.to] ?? raw.length), insert: edit.insert }])) field.textContent = value;
    }} />;
}

export function focusSource(root: HTMLElement | null, selection: SourceSelection, source: string): void {
  const fields = Array.from(root?.querySelectorAll<HTMLElement>("[data-source-from]") ?? []);
  const contains = (field: HTMLElement) => Number(field.dataset["sourceFrom"]) <= selection.head
    && Number(field.dataset["sourceTo"]) >= selection.head;
  const field = fields.find(entry => contains(entry) && entry.getClientRects().length) ?? fields.find(contains);
  if (!field) return;
  for (let parent = field.parentElement; parent && parent !== root; parent = parent.parentElement) {
    if (parent instanceof HTMLDetailsElement) parent.open = true;
  }
  field.focus();
  const from = Number(field.dataset["sourceFrom"]);
  const literal = field instanceof HTMLTextAreaElement;
  const { offsets } = proseText(source.slice(from, Number(field.dataset["sourceTo"])), literal);
  const offset = (position: number) => {
    const index = offsets.findIndex(at => at >= position - from);
    return index < 0 ? offsets.length - 1 : index;
  };
  if (literal) {
    field.setSelectionRange(offset(Math.min(selection.anchor, selection.head)), offset(Math.max(selection.anchor, selection.head)),
      selection.anchor > selection.head ? "backward" : "forward");
  } else {
    const text = field.firstChild;
    if (text?.nodeType === Node.TEXT_NODE) {
      const length = text.textContent?.length ?? 0;
      window.getSelection()?.setBaseAndExtent(text, Math.min(offset(selection.anchor), length),
        text, Math.min(offset(selection.head), length));
    }
  }
  field.scrollIntoView({ block: "nearest" });
}

export function SourceField({ context, range: parsedRange, label, literal = false, tableCell = false }: {
  readonly context: Pick<NodeProps, "editor" | "parsed" | "apply">;
  readonly range: Interval; readonly label: string; readonly literal?: boolean; readonly tableCell?: boolean;
}) {
  // The table parser trims alignment padding. Keep a typed space inside the
  // active field until the next word, only while it matches the live source.
  const [typed, setTyped] = useState<(Interval & { text: string }) | null>(null);
  const range = typed && typed.from <= parsedRange.from && typed.to >= parsedRange.to
    && context.parsed.source.slice(typed.from, typed.to) === typed.text ? typed : parsedRange;
  const raw = context.parsed.source.slice(range.from, range.to);
  const { text: value, offsets } = useMemo(() => proseText(raw, literal), [raw, literal]);
  const sourceOffset = (at: number) => range.from + (offsets[at] ?? raw.length);
  return <textarea aria-label={label} className={`q-visual-input${literal ? " q-visual-literal" : ""}`}
    data-source-from={range.from} data-source-to={range.to}
    value={value} rows={Math.max(1, value.split("\n").length)}
    readOnly={context.editor.document.getSnapshot().readOnly}
    onBlur={() => setTyped(null)}
    onSelect={event => {
      const field = event.currentTarget;
      const start = sourceOffset(field.selectionStart);
      const end = sourceOffset(field.selectionEnd);
      context.editor.onSelectionChange({
        anchor: field.selectionDirection === "backward" ? end : start,
        head: field.selectionDirection === "backward" ? start : end,
      });
    }}
    onChange={event => {
      const edit = fieldEdit(value, { from: 0, to: value.length }, { text: event.currentTarget.value, literal });
      const from = sourceOffset(edit.from);
      const to = sourceOffset(edit.to);
      if (context.apply([{ from, to, insert: edit.insert }]) && tableCell) {
        const text = raw.slice(0, from - range.from) + edit.insert + raw.slice(to - range.from);
        setTyped(text.trim() === text ? null : { from: range.from, to: range.from + text.length, text });
      }
    }} />;
}
