import type { SourceEdit, SourceSelection } from "./contracts";

/** Apply the package and command together, with the caret in the resulting source. */
export function commandEdits(source: string, selection: SourceSelection, command: string, preamble?: SourceEdit | null) {
  const from = Math.min(selection.anchor, selection.head);
  const to = Math.max(selection.anchor, selection.head);
  // A following letter would otherwise become part of the TeX control word.
  const separate = /\\[a-zA-Z]+$/.test(command) && /[a-zA-Z]/.test(source.charAt(to));
  const edit = { from, to, insert: separate ? command + " " : command };
  const caret = from + edit.insert.length;
  if (!preamble) return { edits: [edit], caret };
  if (preamble.to <= from) {
    const edits = preamble.from === from
      ? [{ ...edit, insert: preamble.insert + edit.insert }] : [preamble, edit];
    return { edits, caret: caret + preamble.insert.length - (preamble.to - preamble.from) };
  }
  if (preamble.from < to) throw new Error("Select text within the document body before adding a package.");
  return { edits: [edit, preamble], caret };
}
