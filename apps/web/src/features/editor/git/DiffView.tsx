import { Button, Icon } from "../../../ui";
import type { GitHunk } from "@quire/contracts";
import type { CompareTarget, DiffLayout } from "./types";
import { shortOid } from "./types";

type Props = {
  readonly head: string;
  readonly hunks: readonly GitHunk[];
  readonly layout: DiffLayout;
  readonly target: CompareTarget;
  readonly hasStaged: boolean;
  readonly rendered: {
    readonly operation: { readonly status: string; readonly errorCode: string | null };
    readonly previewUrl: string | null;
    readonly artifactId: string | null;
  } | null;
  readonly busy: boolean;
  readonly writable: boolean;
  readonly onLayout: (layout: DiffLayout) => void;
  readonly onTarget: (target: CompareTarget) => void;
  readonly onStage: (ids: readonly string[], staged: boolean) => void;
  readonly onDiscard: (ids: readonly string[]) => void;
  readonly onCompare: () => void;
  readonly onRefreshRendered: () => void;
  readonly onDownloadRendered: () => void;
};

type HunkProps = {
  readonly hunk: GitHunk;
  readonly busy: boolean;
  readonly writable: boolean;
  readonly onStage: (ids: readonly string[], staged: boolean) => void;
  readonly onDiscard: (ids: readonly string[]) => void;
};

function HunkHeader(props: HunkProps) {
  return <div className="git-hunk__header"><span>
    @@ -{props.hunk.oldStart},{props.hunk.oldLines} +{props.hunk.newStart},{props.hunk.newLines} @@
  </span><span className="git-hunk__controls">
    <button type="button" disabled={!props.writable || props.busy}
      onClick={() => props.onDiscard([props.hunk.id])}>Discard hunk</button>
    <button type="button" disabled={!props.writable || props.busy}
      onClick={() => props.onStage([props.hunk.id], !props.hunk.staged)}>
      {props.hunk.staged ? "Unstage hunk" : "Stage hunk"}</button>
  </span></div>;
}

function Line({ marker, text, line }: { readonly marker: string; readonly text: string | undefined; readonly line: number }) {
  const tone = marker === "+" ? "git-line--add" : marker === "-" ? "git-line--delete" : "";
  return <div className={`git-line ${tone}`} data-line={line}><span>{marker}</span><code>{text}</code></div>;
}

function Hunk(props: HunkProps & { readonly split: boolean }) {
  const { hunk, split } = props;
  const before = hunk.oldLines ? hunk.before.split("\n") : [];
  const after = hunk.newLines ? hunk.after.split("\n") : [];
  const kinds = hunk.lineKinds ?? "-".repeat(before.length) + "+".repeat(after.length);
  const rows = [];
  let left = 0, right = 0;
  for (let index = 0; index < kinds.length;) {
    const marker = kinds.charAt(index);
    if (!split) {
      const text = marker === "+" ? after[right] : before[left];
      rows.push(<Line key={index} marker={marker} text={text} line={marker === "-" ? hunk.oldStart + left : hunk.newStart + right} />);
      if (marker !== "+") left++;
      if (marker !== "-") right++;
      index++;
    } else if (marker === " ") {
      rows.push(<div className="git-split__row" key={index}>
        <Line marker=" " line={hunk.oldStart + left} text={before[left++]} /><Line marker=" " line={hunk.newStart + right} text={after[right++]} />
      </div>);
      index++;
    } else {
      const oldStart = left, newStart = right;
      while (kinds[index] === "-") { left++; index++; }
      while (kinds[index] === "+") { right++; index++; }
      for (let offset = 0; offset < Math.max(left - oldStart, right - newStart); offset++) {
        rows.push(<div className="git-split__row" key={`${index}-${offset}`}>
          {oldStart + offset < left ? <Line marker="-" line={hunk.oldStart + oldStart + offset} text={before[oldStart + offset]} /> : <div className="git-split__gap" />}
          {newStart + offset < right ? <Line marker="+" line={hunk.newStart + newStart + offset} text={after[newStart + offset]} /> : <div className="git-split__gap" />}
        </div>);
      }
    }
  }
  return <section className="git-hunk" data-hunk-id={hunk.id}>
    <HunkHeader {...props} />
    {rows.length ? <div className={split ? "git-split" : undefined}>{rows}</div>
      : <p className="git-muted">No text preview for this binary or empty file.</p>}
  </section>;
}

export function DiffView(props: Props) {
  const staged = props.target === "staged";
  const selected = staged ? props.hunks.filter(hunk => hunk.staged) : props.hunks;
  const path = props.hunks[0]?.path;
  return <main className="git-diff" aria-label="Git comparison">
    <header className="git-diff__toolbar">
      <div><strong title={path} className={path ? undefined : "git-diff__none"}>{path ?? "No changed file selected"}</strong>
        <span>{staged ? "Staged source" : "Working tree"} vs HEAD ({shortOid(props.head)})</span></div>
      <label>Compare
        <select value={props.target} onChange={event => props.onTarget(event.currentTarget.value === "staged" ? "staged" : "working")}>
          <option value="working">Working tree</option>
          <option value="staged">Staged source</option>
        </select>
      </label>
      <div className="git-segments" role="group" aria-label="Diff layout">
        {(["unified", "split", "rendered"] as const).map(layout =>
          <button key={layout} type="button" aria-pressed={props.layout === layout}
            onClick={() => props.onLayout(layout)}>
            {layout === "rendered" ? "Rendered PDF" : layout[0]?.toUpperCase() + layout.slice(1)}
          </button>)}
      </div>
    </header>
    {props.layout === "rendered" ? <div className="git-rendered">
      {!props.rendered && <div className="git-empty"><h3>No rendered comparison yet</h3>
        <p>{!props.writable ? "Rendering a comparison requires edit access and a connection."
          : staged && !props.hasStaged ? "Stage changes to compare their PDF with HEAD." : `Compare the PDF for your ${staged ? "staged changes" : "working tree"} with HEAD.`}</p>
        <Button variant="primary" busy={props.busy} disabled={!props.writable || staged && !props.hasStaged}
          onClick={props.onCompare}>Render comparison</Button></div>}
      {props.rendered && !props.rendered.previewUrl && <div className="git-empty">
        <h3>Rendered comparison {props.rendered.operation.status}</h3>
        <p>{props.rendered.operation.errorCode ?? "Choose Check result to load the preview after both versions compile."}</p>
        {["failed", "canceled", "timeout"].includes(props.rendered.operation.status)
          ? <Button busy={props.busy} disabled={!props.writable || staged && !props.hasStaged} onClick={props.onCompare}>Render again</Button>
          : <Button busy={props.busy} onClick={props.onRefreshRendered}>Check result</Button>}
      </div>}
      {props.rendered?.previewUrl && <figure><img src={props.rendered.previewUrl} alt="Rendered PDF comparison preview" />
        <figcaption><Button onClick={props.onDownloadRendered}>Download comparison PDF</Button></figcaption></figure>}
    </div> : <div className="git-diff__scroll">
      {selected.length === 0 ? <div className="git-empty"><Icon name="check2" size={24} /><h3>{staged ? "No staged changes" : "No source differences"}</h3>{staged && path && <p>Stage changes in this file to see them here.</p>}</div>
        : selected.map(hunk => <Hunk key={hunk.id} hunk={hunk} split={props.layout === "split"}
          busy={props.busy} writable={props.writable} onStage={props.onStage} onDiscard={props.onDiscard} />)}
    </div>}
    {props.layout !== "rendered" && selected.length > 0 && <footer className="git-diff__actions">
      <span>{selected.length} {selected.length === 1 ? "hunk" : "hunks"}</span>
      <Button disabled={!props.writable || props.busy} onClick={() => props.onDiscard(selected.map(hunk => hunk.id))}>Discard</Button>
      {selected.every(hunk => hunk.staged)
        ? <Button disabled={!props.writable || props.busy} onClick={() => props.onStage(selected.map(hunk => hunk.id), false)}>Unstage</Button>
        : <Button disabled={!props.writable || props.busy} onClick={() => props.onStage(selected.map(hunk => hunk.id), true)}>Stage</Button>}
    </footer>}
  </main>;
}
