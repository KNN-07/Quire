import { useId, useState } from "react";
import type { ResponseOf, endpoints } from "@quire/contracts";
import type { ToolsPanelProps } from "../shared";
import { Button } from "../../../ui";
import { createToolsActions } from "./actions";
import { Feedback } from "./Feedback";
import { useTool } from "./use-tool";

/** A search option shown as a compact glyph toggle inside the query field, VS Code style. */
function SearchFlag({ label, glyph, checked, onChange }: {
  readonly label: string; readonly glyph: string; readonly checked: boolean; readonly onChange: (checked: boolean) => void;
}) {
  return <label className="editor-tools__flag" title={label}>
    <input type="checkbox" aria-label={label} checked={checked} onChange={event => onChange(event.target.checked)} />
    <span aria-hidden="true">{glyph}</span>
  </label>;
}

/** Source lines can hold a whole paragraph, so show the text around the match rather than the line start. */
function MatchExcerpt({ text, column, length }: { readonly text: string; readonly column: number; readonly length: number }) {
  const at = column - 1;
  const word = text.indexOf(" ", Math.max(0, at - 32));
  const from = at <= 32 ? 0 : word >= 0 && word < at ? word + 1 : at;
  return <code>{from > 0 && "…"}{text.slice(from, at)}{length > 0 && <mark>{text.slice(at, at + length)}</mark>}{text.slice(at + length)}</code>;
}

export function SearchPanel(props: ToolsPanelProps) {
  const state = useTool(props);
  const id = useId();
  const [q, setQuery] = useState("");
  const [matchCase, setCase] = useState(false);
  const [word, setWord] = useState(false);
  const [regex, setRegex] = useState(false);
  const [results, setResults] = useState<ResponseOf<typeof endpoints.projectSearch> | null>(null);
  const filename = (fileId: string) => props.workspace.files.find(file => file.id === fileId)?.path ?? "Unavailable file";
  return <section aria-label="Project search">
    <h2>Project search</h2>
    <form className="editor-tools__stack" onChange={() => {
      setResults(null);
      state.clearFeedback();
    }} onSubmit={event => {
      event.preventDefault();
      setResults(null);
      void state.run(async () => setResults(await createToolsActions(props).search({ q, matchCase, word, regex })));
    }}>
      <fieldset className="q-field" disabled={state.busy}>
        <label className="q-field__label" htmlFor={id}>Find in project source</label>
        <div className="editor-tools__search">
          <input id={id} className="q-input" type="search" placeholder="Text or pattern" value={q} required
            onChange={event => setQuery(event.target.value)} />
          <div className="editor-tools__flags" role="group" aria-label="Search options">
            <SearchFlag label="Match case" glyph="Aa" checked={matchCase} onChange={setCase} />
            <SearchFlag label="Whole word" glyph="ab" checked={word} onChange={setWord} />
            <SearchFlag label="Regular expression" glyph=".*" checked={regex} onChange={setRegex} />
          </div>
        </div>
      </fieldset>
      <Button type="submit" variant="primary" disabled={state.busy || !!state.blocked}>Search</Button>
    </form>
    <Feedback state={state} />
    {results && <>
      <p role="status" className="editor-tools__summary"><strong>{results.matches.length} source {results.matches.length === 1 ? "match" : "matches"}</strong> · PDF content is not searched.</p>
      {results.matches.length > 0 && <ol className="editor-tools__results editor-tools__matches">{results.matches.map((match, index) => <li key={`${match.fileId}-${match.line}-${match.column}-${index}`}>
        <Button variant="ghost" disabled={state.busy || !!state.blocked} onClick={() => void state.run(async () => {
          await props.document?.flush();
          await props.navigation.revealSource(match);
        })}><span className="editor-tools__match-path">{filename(match.fileId)}:{match.line}:{match.column}</span><MatchExcerpt text={match.preview} column={match.column} length={regex ? 0 : q.length} /></Button>
      </li>)}</ol>}
      {results.matches.length === 0 && <p className="editor-tools__empty">No source matches. Change the query or search options.</p>}
      {results.excluded.length > 0 && <details><summary>Excluded files ({results.excluded.length})</summary>
        <ul className="editor-tools__excluded">{results.excluded.map(file => <li key={file.fileId}><code>{filename(file.fileId)}</code> {file.reason}</li>)}</ul>
      </details>}
    </>}
  </section>;
}
