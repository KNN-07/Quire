import { useEffect, useMemo, useState } from "react";
import { Button, Icon, IconButton, Modal, RelativeTime, Spinner } from "../../../ui";
import { ConflictPanel } from "./ConflictPanel";
import { DiffView } from "./DiffView";
import { cloneUrl, remoteActions, shortOid } from "./types";
import type { CompareTarget, DiffLayout, GitPanelProps } from "./types";
import { useGitWorkspace } from "./useGitWorkspace";
import "./git.css";

type MobilePanel = "changes" | "diff" | "history";

function providerName(provider: "github" | "gitlab" | "git"): string {
  return provider === "github" ? "GitHub" : provider === "gitlab" ? "GitLab" : "Git";
}

function expiresAt(): string {
  const date = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

export function GitPanel(props: GitPanelProps) {
  const git = useGitWorkspace(props);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [layout, setLayout] = useState<DiffLayout>("unified");
  const [target, setTarget] = useState<CompareTarget>("working");
  const [mobilePanel, setMobilePanel] = useState<MobilePanel>("changes");
  const [branchDialog, setBranchDialog] = useState(false);
  const [tokenDialog, setTokenDialog] = useState(false);
  const [commitMessage, setCommitMessage] = useState("");
  const [mergeFrom, setMergeFrom] = useState("");
  const [online, setOnline] = useState(navigator.onLine);
  const [compileFirst, setCompileFirst] = useState(false);
  const compileRequired = props.preferences?.compileBeforeCommit === true;
  const status = git.status;
  const { onStatus } = props;
  useEffect(() => {
    if (status) onStatus?.(status);
  }, [status, onStatus]);
  const writable = props.workspace.access.capabilities.edit && online;
  const changedPath = selectedPath && status?.files.some(file => file.path === selectedPath)
    ? selectedPath : status?.files[0]?.path ?? null;
  const hunks = useMemo(() => status?.hunks.filter(hunk => hunk.path === changedPath) ?? [],
    [changedPath, status?.hunks]);
  const mergeBranches = git.branches.filter(branch => !branch.current);
  const remote = git.remote;
  const remoteAvailability = remote.kind === "ready" || remote.kind === "disconnected" || remote.kind === "foreign"
    ? git.availability[remote.binding.provider]
    : git.availability["github"] ?? git.availability["gitlab"] ?? git.availability["git"];
  const remoteBranchMatches = remote.kind === "ready" && remote.binding.branch === props.workspace.scope.branch;
  useEffect(() => {
    if (git.conflict) setMobilePanel("diff");
  }, [git.conflict]);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  if (git.loading && !status) return <div className="git-loading"><Spinner label="Loading Git workspace" /> Loading Git workspace…</div>;
  if (!status) return <div className="git-empty"><h2>Git workspace unavailable</h2>
    <p role="alert">{git.error || "The named branch could not be loaded."}</p>
    <Button onClick={() => { void git.reload(); }}>Retry</Button></div>;

  return <section className="git-workspace" data-mobile-panel={mobilePanel}>
    <nav className="git-mobile-tabs" aria-label="Git workspace panels">
      {(["changes", "diff", "history"] as const).map(panel =>
        <button type="button" key={panel} aria-pressed={mobilePanel === panel}
          onClick={() => setMobilePanel(panel)}>{panel[0]?.toUpperCase() + panel.slice(1)}</button>)}
    </nav>
    <aside className="git-sidebar" aria-label="Source control">
      {!writable && <div className="git-permission" role="note">
        {online ? `${props.workspace.access.effectiveRole === "reviewer" ? "Reviewer" : "Viewer"} access: Git writes are disabled.` : "Offline: reconnect before changing Git state."}
      </div>}
      <section className="git-section">
        <label className="git-label" htmlFor="git-branch">Branch</label>
        <div className="git-control-row"><select id="git-branch" value={status.branch}
          onChange={event => { void git.switchBranch(event.currentTarget.value); }}>
          {git.branches.map(branch => <option key={branch.name} value={branch.name}>{branch.name}</option>)}
        </select><IconButton icon="plus" label="New branch" disabled={!writable || git.busy}
          onClick={() => { git.clearOutcome(); setBranchDialog(true); }} /></div>
        <p>{status.upstream
          ? <>{status.ahead} ahead · {status.behind} behind <code>{status.upstream}</code></>
          : <>{status.branch === props.workspace.project.defaultBranch ? "Default branch" : "Local branch"} · <code>{shortOid(status.head)}</code></>}</p>
      </section>
      <section className="git-section">
        <div className="git-section__heading"><h2>Changes · {status.files.length}</h2>
          {status.hunks.length > 0 && <Button size="small" variant="ghost" disabled={!writable || git.busy}
            onClick={() => { void git.stage(status.hunks.map(hunk => hunk.id), status.staged.length !== status.hunks.length); }}>
            {status.staged.length === status.hunks.length ? "Unstage all" : "Stage all"}</Button>}</div>
        {status.files.length === 0 ? <p className="git-muted git-clean"><Icon name="check2" size={14} />Working tree clean</p>
          : <ul className="git-files">{status.files.map(file => {
            const fileHunks = status.hunks.filter(hunk => hunk.path === file.path);
            const staged = fileHunks.length > 0 && fileHunks.every(hunk => hunk.staged);
            return <li key={file.path} className={file.path === changedPath ? "is-selected" : ""}>
              <div><input type="checkbox" checked={staged} disabled={!writable || git.busy}
                aria-label={`${staged ? "Unstage" : "Stage"} ${file.path}`}
                onChange={() => { void git.stage(fileHunks.map(hunk => hunk.id), !staged); }} />
                <button type="button" title={file.path} aria-pressed={file.path === changedPath} onClick={() => { setSelectedPath(file.path); setMobilePanel("diff"); }}>
                  <span>{file.path}</span><small>{file.status}</small>
                </button></div>
            </li>;
          })}</ul>}
      </section>
      <form className="git-commit" onSubmit={event => {
        event.preventDefault();
        void git.commit({ message: commitMessage, compileFirst: compileRequired || compileFirst }).then(committed => {
          if (committed) setCommitMessage(current => current === commitMessage ? "" : current);
        });
      }}>
        <label className="git-label" htmlFor="git-message">Commit message</label>
        <textarea id="git-message" name="message" rows={4} required placeholder="Describe the staged source"
          disabled={!writable} value={commitMessage} onChange={event => setCommitMessage(event.currentTarget.value)} />
        <label className="git-check"><input type="checkbox" name="compileFirst"
          checked={compileRequired || compileFirst} disabled={!writable || compileRequired}
          onChange={event => setCompileFirst(event.currentTarget.checked)} />Compile staged tree before commit</label>
        {compileRequired && <p className="git-muted">Required by your saved compile-before-commit preference.</p>}
        <Button type="submit" variant="primary" busy={git.busy}
          disabled={!writable || status.staged.length === 0}>Commit {status.staged.length} {status.staged.length === 1 ? "hunk" : "hunks"}</Button>
      </form>
      <section className="git-section">
        <h2>Remote</h2>
        {remote.kind === "unavailable" && <p className="git-muted" role="status">Remote link could not be loaded: {remote.reason}</p>}
        {remote.kind === "unlinked" && <p className="git-muted" title={remoteAvailability?.reason ?? undefined}>
          This project is not linked to a remote repository. <a href="/settings/git">Manage Git connections</a>
        </p>}
        {remote.kind === "foreign" && <p className="git-muted">
          Linked to a {providerName(remote.binding.provider)} repository through another member's connection. Only that member can pull or push.
        </p>}
        {remote.kind === "disconnected" && <p className="git-muted">
          Linked to a {providerName(remote.binding.provider)} repository, but its connection {remote.connection
            ? <>is {remote.connection.state}</> : <>was removed</>}. <a href="/settings/git">Reconnect in Git settings</a>
        </p>}
        {remote.kind === "ready" && <div className="git-remote">
          <span><strong>{remote.connection.label}</strong>
            <small>{providerName(remote.binding.provider)} · tracks {remote.binding.branch}</small></span>
          <span>
            {remoteActions(remote.binding.provider).map(action => <Button key={action} size="small"
              disabled={!writable || git.busy || !remoteBranchMatches || remoteAvailability?.enabled === false}
              title={remoteBranchMatches ? remoteAvailability?.reason ?? undefined : `Switch to ${remote.binding.branch} to ${action}`}
              onClick={() => { void git.remoteAction(action); }}>
              {action === "push" ? "Push" : action === "fetch" ? "Fetch" : "Pull"}</Button>)}
          </span>
        </div>}
        {remote.kind === "ready" && !remoteBranchMatches && <p className="git-muted">
          The remote tracks {remote.binding.branch}. Switch to that branch to {remote.binding.provider === "git" ? "fetch" : "pull"} or push.
        </p>}
      </section>
      <section className="git-clone">
        <h2>Clone with Git</h2>
        <label htmlFor="git-clone-url">HTTPS clone URL</label>
        <div className="git-control-row"><input id="git-clone-url" readOnly value={cloneUrl(props.workspace.scope.projectId)} />
          <IconButton size="small" icon="copy" label="Copy" onClick={() => { void git.copy(cloneUrl(props.workspace.scope.projectId), "Clone URL"); }} /></div>
        <p>User <code>git</code>, access token as password.</p>
        <Button size="small" disabled={git.busy || !online} onClick={() => { git.clearOutcome(); setTokenDialog(true); }}><Icon name="key" size={14} />Create access token</Button>
      </section>
    </aside>
    {git.conflict ? <ConflictPanel conflict={git.conflict} busy={git.busy}
      onCancel={git.clearConflict} onResolve={resolutions => { void git.resolve(resolutions); }} />
      : <DiffView head={status.head} hunks={hunks} layout={layout} target={target}
        rendered={git.rendered?.target === target ? git.rendered : null} hasStaged={status.staged.length > 0} busy={git.busy} writable={writable}
        onLayout={setLayout} onTarget={setTarget}
        onStage={(ids, staged) => { void git.stage(ids, staged); }}
        onDiscard={ids => { void git.discard(ids); }}
        onCompare={() => { void git.compare(target); }}
        onRefreshRendered={() => { void git.refreshRendered(); }}
        onDownloadRendered={() => { void git.downloadRendered(); }} />}
    <aside className="git-history" aria-label="History and branches">
      <section><div className="git-section__heading"><h2>History</h2><Button size="small" variant="ghost" onClick={() => { void git.reload(); }}><Icon name="refresh" size={14} />Refresh</Button></div>
        <ol>{git.log.map(commit => <li key={commit.oid}><strong>{commit.message}</strong>
          <span>{commit.author} · <RelativeTime value={commit.at} /></span><code>{shortOid(commit.oid)}</code></li>)}</ol></section>
      <section><h2>Branches</h2><ul>{git.branches.map(branch => <li key={branch.name}
        className={branch.current ? "is-current" : ""}><span><code>{branch.name}</code>
          <small>{branch.current ? "current" : `${branch.ahead} ahead · ${branch.behind} behind`}</small></span>
        {!branch.current && <Button size="small" onClick={() => { void git.switchBranch(branch.name); }}>Open</Button>}</li>)}</ul></section>
      <section className="git-merge"><h2>Merge branch</h2>
        <select aria-label="Merge branch" disabled={!writable || git.busy || !!git.conflict} value={mergeFrom} onChange={event => setMergeFrom(event.currentTarget.value)}>
          <option value="">Choose branch</option>{mergeBranches.map(branch =>
            <option key={branch.name} value={branch.name}>{branch.name}</option>)}</select>
        <Button disabled={!writable || !mergeFrom || git.busy || !!git.conflict} onClick={() => { void git.merge(mergeFrom); }}>Merge into {status.branch}</Button>
      </section>
    </aside>
    {!branchDialog && !tokenDialog && (git.error || git.message) && <div className="git-notices">
      {git.error && <div className="git-notice is-error" role="alert">{git.error}</div>}
      {git.message && <div className="git-notice" role="status">{git.message}</div>}
    </div>}
    <Modal open={branchDialog} onClose={() => { git.clearOutcome(); setBranchDialog(false); }} title="Create branch"
      footer={<><Button onClick={() => { git.clearOutcome(); setBranchDialog(false); }}>Cancel</Button>
        <Button type="submit" form="git-branch-form" variant="primary" busy={git.busy}>Create branch</Button></>}>
      <form id="git-branch-form" className="git-dialog-form" onSubmit={event => {
        event.preventDefault(); const name = new FormData(event.currentTarget).get("name");
        if (typeof name === "string") void git.createBranch(name).then(created => {
          if (created) setBranchDialog(false);
        });
      }}><label>Branch name<input name="name" required placeholder="draft/method-rewrite" /></label>
        {git.error && <div className="git-notice is-error" role="alert">{git.error}</div>}</form>
    </Modal>
    <Modal open={tokenDialog} onClose={() => { setTokenDialog(false); git.clearToken(); git.clearOutcome(); }} title="Git access token"
      footer={git.tokenSecret ? undefined : <><Button onClick={() => { setTokenDialog(false); git.clearToken(); git.clearOutcome(); }}>Cancel</Button>
        <Button type="submit" form="git-token-form" variant="primary" busy={git.busy}>Create token</Button></>}>
      {git.tokenSecret ? <div className="git-token"><p>Copy this token now. It is returned once.</p>
        <output aria-label="New Git token">{git.tokenSecret}</output><Button onClick={() => { void git.copy(git.tokenSecret, "Token"); }}>Copy token</Button>
        {git.message && <div role="status">{git.message}</div>}</div>
        : <form id="git-token-form" className="git-dialog-form" onSubmit={event => {
          event.preventDefault(); const form = new FormData(event.currentTarget);
          const name = form.get("name"), expiry = form.get("expiry");
          if (typeof name === "string" && typeof expiry === "string") {
            void git.createToken({ name, expiresAt: new Date(expiry).toISOString() });
          }
        }}><label>Token name<input name="name" required defaultValue="Editor clone" /></label>
          <label>Expires at<input name="expiry" type="datetime-local" required defaultValue={expiresAt()} /></label></form>}
      {git.error && <div className="git-notice is-error" role="alert">{git.error}</div>}
    </Modal>
  </section>;
}
