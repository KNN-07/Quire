import { useCallback, useEffect, useState } from "react";
import { z } from "zod";
import { endpoints, IdSchema, resourceVersionTag } from "@quire/contracts";
import type { Id, Operation, ProjectSummary, Tag, TemplateVersion } from "@quire/contracts";
import { AppHeader, Button, EmptyState, Field, Icon, IconButton, Modal, RelativeTime, Spinner } from "../../ui";
import { errorMessage, mutationHeaders, projectLabels, useResource, value } from "./api";
import type { ProjectsPageProps } from "./api";
import { NewProjectDialog } from "./NewProjectDialog";
import type { NewProjectMode } from "./NewProjectDialog";
import { TemplateBrowser } from "./Templates";
import { ProjectActions, TagDialog } from "./ProjectActions";
import { OperationStatus } from "./OperationStatus";
import { AccountMenu } from "./AccountMenu";
import { OnboardingImportDialog } from "../account/OnboardingImportDialog";
import "./projects.css";

const OwnerSchema = z.enum(["all", "me", "shared"]);
const StateSchema = z.enum(["active", "archived", "trash"]);
const SortSchema = z.enum(["updated", "title", "owner"]);
const DirectionSchema = z.enum(["asc", "desc"]);
const WorkspaceSchema = z.union([z.enum(["all", "personal"]), IdSchema]);
const engines: Record<string, string> = { pdflatex: "pdfLaTeX", latex: "LaTeX", xelatex: "XeLaTeX", lualatex: "LuaLaTeX", plain: "Plain TeX" };
const lists = [
  { label: "All projects", owner: "all", state: "active", icon: "folder" },
  { label: "Your projects", owner: "me", state: "active", icon: "user" },
  { label: "Shared with you", owner: "shared", state: "active", icon: "users" },
  { label: "Archived", owner: "all", state: "archived", icon: "archive" },
  { label: "Trash", owner: "all", state: "trash", icon: "trash" },
] as const;
export function ProjectsPage({ client, navigate, path, onSessionChange }: ProjectsPageProps) {
  const onboardingImport = new URL(path, window.location.origin).searchParams.get("onboarding") === "1"
    && new URL(path, window.location.origin).searchParams.get("new") === "import";
  const workspaceQuery = new URL(path, window.location.origin).searchParams.get("workspace") ?? "all";
  const parsedWorkspace = WorkspaceSchema.safeParse(workspaceQuery);
  const pathWorkspace = parsedWorkspace.success ? parsedWorkspace.data : "all";
  const [workspace, setWorkspace] = useState(pathWorkspace);
  const [owner, setOwner] = useState<z.infer<typeof OwnerSchema>>("all");
  const [state, setState] = useState<z.infer<typeof StateSchema>>("active");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<z.infer<typeof SortSchema>>("updated");
  const [direction, setDirection] = useState<z.infer<typeof DirectionSchema>>("desc");
  const [tagId, setTagId] = useState<Id>();
  const [cursor, setCursor] = useState<string>();
  const [selected, setSelected] = useState<readonly Id[]>([]);
  const [drawer, setDrawer] = useState(false);
  const [creation, setCreation] = useState<{ readonly mode: NewProjectMode; readonly template?: TemplateVersion }>();
  useEffect(() => {
    if (new URL(path, window.location.origin).searchParams.get("new") === "import") setCreation({ mode: "upload" });
  }, [path]);
  function closeCreation() {
    setCreation(undefined);
    const destination = new URL(path, window.location.origin);
    if (destination.searchParams.get("new") === "import") {
      destination.searchParams.delete("new");
      if (onboardingImport) destination.searchParams.delete("onboarding");
      navigate(`${destination.pathname}${destination.search}${destination.hash}`);
    }
  }
  const [actionProject, setActionProject] = useState<ProjectSummary>();
  const [tagEditor, setTagEditor] = useState<{ readonly tag?: Tag }>();
  const [bulkTag, setBulkTag] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [operation, setOperation] = useState<Operation>();
  const [downloadable, setDownloadable] = useState(false);
  const [avatarError, setAvatarError] = useState("");
  const account = useResource(useCallback(async (signal: AbortSignal) => value(await client.call(endpoints.me, {
    params: {}, query: {}, body: undefined,
  }, signal)), [client]));
  const user = account.data?.user;
  useEffect(() => {
    setWorkspace(pathWorkspace);
    setCursor(undefined);
    setSelected([]);
    setActionProject(undefined);
    setError("");
  }, [pathWorkspace]);
  const workspaces = useResource(useCallback(async (signal: AbortSignal) => {
    const items: z.infer<typeof endpoints.projectWorkspaces.output>["items"][number][] = [];
    let next: string | undefined;
    do {
      const page = value(await client.call(endpoints.projectWorkspaces, {
        params: {}, query: { limit: 100, ...(next ? { cursor: next } : {}) }, body: undefined, headers: {},
      }, signal));
      items.push(...page.items); next = page.nextCursor ?? undefined;
    } while (next);
    return items;
  }, [client]));
  const projects = useResource(useCallback(async (signal: AbortSignal) => value(await client.call(endpoints.projectList, {
    params: {}, query: { workspace, q: query, owner, state, sort, direction, limit: 50, ...(tagId ? { tag: tagId } : {}), ...(cursor ? { cursor } : {}) }, body: undefined, headers: {},
  }, signal)), [client, workspace, query, owner, state, sort, direction, tagId, cursor]));
  const tags = useResource(useCallback(async (signal: AbortSignal) => {
    const items: Tag[] = [];
    let next: string | undefined;
    do {
      const page = value(await client.call(endpoints.tagsList, { params: {}, query: { limit: 100, ...(next ? { cursor: next } : {}) }, body: undefined, headers: {} }, signal));
      items.push(...page.items); next = page.nextCursor ?? undefined;
    } while (next);
    return items;
  }, [client]));
  const rows = projects.data?.items ?? [];
  const filtered = Boolean(query.trim() || tagId || cursor);
  const currentTag = tags.data?.find(tag => tag.id === tagId);
  const emptyTitle = filtered ? "No projects found" : state === "trash" ? "Trash is empty"
    : state === "archived" ? "No archived projects" : owner === "shared" ? "No projects shared with you" : "No projects yet";
  const isEmpty = !projects.loading && !projects.error && rows.length === 0;
  const offersBlank = isEmpty && !filtered && state === "active" && owner !== "shared";
  const shownRows = projects.loading || projects.error ? [] : rows;
  const labels = projectLabels(shownRows);
  const title = lists.find(item => item.owner === owner && item.state === state)?.label ?? "Projects";
  useEffect(() => { document.title = "Projects · Quire"; }, []);
  const resetSelection = () => { setSelected([]); setCursor(undefined); };
  const reload = () => { setSelected([]); projects.reload(); };
  async function bulk(action: "archive" | "trash" | "restore" | "download") {
    setBusy(true); setError("");
    try {
      const result = value(await client.call(endpoints.projectBulk, {
        params: {}, query: {}, headers: mutationHeaders(),
        body: { action, items: rows.filter(row => selected.includes(row.id)).map(row => ({ id: row.id, expectedVersion: row.version })) },
      }));
      setOperation(result);
      setDownloadable(action === "download");
      if (result.status === "succeeded") reload();
    } catch (cause) { setError(errorMessage(cause)); }
    finally { setBusy(false); }
  }
  async function assignTag() {
    setBusy(true); setError("");
    const completed: string[] = [];
    try {
      const id = IdSchema.parse(bulkTag);
      for (const row of rows.filter(item => selected.includes(item.id))) {
        value(await client.call(endpoints.projectTags, {
          params: { p: row.id }, query: {}, body: { tagIds: [...new Set([...row.tagIds, id])], expectedVersion: row.version },
          headers: { "if-match": resourceVersionTag(row.version) },
        }));
        completed.push(row.name);
      }
      reload();
    } catch (cause) { setError(`${errorMessage(cause)}${completed.length ? ` Already tagged: ${completed.join(", ")}. Refresh before retrying.` : ""}`); projects.reload(); }
    finally { setBusy(false); }
  }
  function clearFilters() {
    setQuery("");
    setTagId(undefined);
    resetSelection();
  }
  function updateTags(removedId?: Id) {
    if (removedId && removedId === tagId) { setTagId(undefined); resetSelection(); }
    if (removedId && removedId === bulkTag) setBulkTag("");
    tags.reload();
    if (removedId) projects.reload();
  }
  const navigation = <nav className="p-nav" aria-label="Project lists">
    <Button variant="primary" onClick={() => { setCreation({ mode: "template" }); setDrawer(false); }}><Icon name="plus" />New project</Button>
    {lists.map(item => <Button key={item.label} variant="ghost" aria-current={owner === item.owner && state === item.state ? "page" : undefined}
      onClick={() => { setOwner(item.owner); setState(item.state); setTagId(undefined); resetSelection(); setDrawer(false); }}><Icon name={item.icon} />{item.label}</Button>)}
    <div className="p-heading"><h2>Tags</h2><IconButton variant="ghost" label="New tag" icon="plus" onClick={() => { setDrawer(false); setTagEditor({}); }} /></div>
    {tags.loading && <Spinner label="Loading tags" />}
    {tags.error && <p role="alert">{tags.error}<Button onClick={tags.reload}>Retry tags</Button></p>}
    {tags.data?.map(tag => <div className="p-tag-row" key={tag.id}><Button variant="ghost" aria-pressed={tagId === tag.id} onClick={() => { setTagId(tagId === tag.id ? undefined : tag.id); resetSelection(); setDrawer(false); }}><span className="p-dot" style={{ backgroundColor: tag.colorHex }} />{tag.name}</Button><IconButton variant="ghost" label={`Edit tag ${tag.name}`} icon="edit" onClick={() => { setDrawer(false); setTagEditor({ tag }); }} /></div>)}
  </nav>;
  return <div className="p-projects" data-path={path}>
    <AppHeader actions={<AccountMenu client={client} navigate={navigate} onSessionChange={onSessionChange}
      name={user?.name} email={user?.primaryEmail} operator={account.data?.capabilities["serverAdministration"]?.enabled === true}>
      {user && (user.avatarBlob && !avatarError
        ? <img className="p-account-avatar" width={32} height={32} alt="" src={client.url(endpoints.avatarGet, {
          params: {}, query: {}, body: undefined,
        }).href} onError={() => setAvatarError("The saved profile photo could not be loaded.")} />
        : <span className="p-account-avatar" aria-hidden="true">{user.name.trim().split(/\s+/u)
          .slice(0, 2).map(part => Array.from(part)[0] ?? "").join("").toLocaleUpperCase()}</span>)}
      </AccountMenu>}>
      <div className="p-search"><Icon name="search" /><Field label="Search projects and templates" placeholder="Search projects and templates" type="search" value={query} onChange={event => { setQuery(event.target.value); resetSelection(); }} /></div>
      <label className="p-field p-workspace"><span className="q-sr-only">Workspace</span><select aria-label="Workspace" value={workspace} disabled={busy} onChange={event => {
        const destination = new URL(path, window.location.origin);
        if (event.target.value === "all") destination.searchParams.delete("workspace");
        else destination.searchParams.set("workspace", event.target.value);
        resetSelection();
        navigate(`${destination.pathname}${destination.search}${destination.hash}`);
      }}>
        <option value="all">All workspaces</option>
        <option value="personal">Personal projects</option>
        {workspaces.data?.map(item => <option key={item.id} value={item.id}>{item.name} ({item.kind === "institution" ? "institution" : "team"})</option>)}
        {workspace !== "all" && workspace !== "personal" && !workspaces.data?.some(item => item.id === workspace)
          && <option value={workspace}>Unavailable workspace</option>}
      </select></label>
    </AppHeader>
    {account.error && <p role="alert">{account.error} <Button onClick={account.reload}>Retry account</Button></p>}
    {avatarError && <p role="status">{avatarError}</p>}
    <div className="p-shell"><aside className="p-sidebar">{navigation}</aside><main className="p-main"><div className="p-list">
      <div className="p-list-header">
      <div className="p-heading"><IconButton className="p-drawer-trigger" label="Project filters" icon="menu" onClick={() => setDrawer(true)} /><h1>{title}</h1><Button className="p-mobile-new" variant="primary" onClick={() => setCreation({ mode: "template" })}><Icon name="plus" />New project</Button></div>
      <div className="p-cluster p-toolbar">
        <label className="p-field p-inline"><span className="p-toolbar__label">Sort by</span><select aria-label="Sort by" value={sort} onChange={event => { setSort(SortSchema.parse(event.target.value)); resetSelection(); }}><option value="updated">Last edited</option><option value="title">Title</option><option value="owner">Owner</option></select></label>
        <label className="p-field p-inline"><select aria-label="Direction" value={direction} onChange={event => { setDirection(DirectionSchema.parse(event.target.value)); resetSelection(); }}><option value="desc">Descending</option><option value="asc">Ascending</option></select></label>
        <IconButton icon="refresh" label="Refresh projects" onClick={reload} />
      </div>
      </div>
      {tagId && <div className="p-cluster">
        <Button size="small" aria-label="Clear tag filter" onClick={() => { setTagId(undefined); resetSelection(); }}>
          {currentTag && <span className="p-dot" style={{ backgroundColor: currentTag.colorHex }} />}
          {currentTag?.name ?? "Tag filter"}<Icon name="close" size={14} />
        </Button>
      </div>}
      {error && <p role="alert">{error}</p>}
      {workspaces.loading && <Spinner label="Loading workspaces" />}
      {workspaces.error && <p role="alert">{workspaces.error}<Button onClick={workspaces.reload}>Retry workspaces</Button></p>}
      {projects.loading && <Spinner label="Loading projects" />}
      {projects.error && <div role="alert">{projects.error}<Button onClick={projects.reload}>Retry projects</Button></div>}
      {isEmpty && <EmptyState icon="folder" title={emptyTitle} description={filtered ? "Try a different project name or remove a filter."
        : state === "trash" ? "Projects you move to the trash appear here."
          : state === "archived" ? "Archive a project to move it out of your active list."
            : owner === "shared" ? "Projects appear here when you accept an invitation." : "Start with a blank document or choose a template."}
        action={filtered ? <Button onClick={clearFilters}>Clear filters</Button>
          : offersBlank && <Button onClick={() => setCreation({ mode: "blank" })}>Blank project</Button>} />}
      {shownRows.length > 0 && <div className="p-table-wrap"><table className="p-table"><thead><tr><th className="p-column-select"><label className="p-select"><input type="checkbox" aria-label="Select all projects on this page"
        ref={node => { if (node) node.indeterminate = selected.length > 0 && selected.length < shownRows.length; }} checked={shownRows.every(row => selected.includes(row.id))} onChange={event => setSelected(event.target.checked ? shownRows.map(row => row.id) : [])} /><span>Select all on this page</span></label></th><th className="p-column-title">Title</th><th className="p-column-owner">Owner</th><th className="p-column-edited">Last edited</th><th className="p-column-branch">Branch</th><th className="p-column-compiler">Compiler</th><th className="p-column-actions"><span className="q-sr-only">Actions</span></th></tr></thead><tbody>
        {shownRows.map(row => <tr key={row.id} data-selected={selected.includes(row.id) || undefined}><td><label className="p-select"><input type="checkbox" aria-label={`Select ${labels.get(row.id)}`} checked={selected.includes(row.id)} onChange={event => setSelected(previous => event.target.checked ? [...previous, row.id] : previous.filter(id => id !== row.id))} /></label></td>
          <td data-label="Title"><div className="p-title-cell"><Button variant="ghost" className="p-project-title" onClick={() => navigate(`/projects/${row.id}/edit`)}><Icon name="file" className="p-project-icon" />{labels.get(row.id)}</Button>{row.tagIds.length > 0 && <span className="p-cluster">{row.tagIds.map(id => tags.data?.find(tag => tag.id === id)).filter(tag => tag !== undefined).map(tag => <span className="p-tag" key={tag.id}><span className="p-dot" style={{ backgroundColor: tag.colorHex }} />{tag.name}</span>)}</span>}</div></td>
          <td data-label="Owner">{row.ownerName}</td><td data-label="Last edited"><RelativeTime value={row.updatedAt} /></td><td data-label="Branch"><code className="p-branch" title={row.defaultBranch}><Icon name="branch" size={13} /><span>{row.defaultBranch}</span></code></td><td data-label="Compiler">{engines[row.settings.engine] ?? row.settings.engine}</td><td className="p-row-actions"><IconButton variant="ghost" icon="more" label={`Project actions for ${labels.get(row.id)}`} title="Project actions" onClick={() => setActionProject(row)} /></td>
        </tr>)}
      </tbody></table></div>}
      {selected.length > 0 && <div className="p-bulk" role="group" aria-label="Selected projects"><strong>{selected.length} selected</strong>
        {state === "active" && <Button disabled={busy} onClick={() => void bulk("archive")}>Archive</Button>}
        {state !== "trash" && <Button disabled={busy} onClick={() => void bulk("trash")}>Move to trash</Button>}
        {state !== "active" && <Button disabled={busy} onClick={() => void bulk("restore")}>Restore</Button>}
        <Button disabled={busy} onClick={() => void bulk("download")}>Download source</Button>
        {Boolean(tags.data?.length) && <><label className="p-field p-inline"><select aria-label="Tag" value={bulkTag} onChange={event => setBulkTag(event.target.value)}><option value="">Choose tag</option>{tags.data?.map(tag => <option key={tag.id} value={tag.id}>{tag.name}</option>)}</select></label>
        <Button disabled={busy || !bulkTag} onClick={() => void assignTag()}>Add tag to selected</Button></>}
        <Button variant="ghost" className="p-bulk__clear" onClick={() => setSelected([])}>Clear selection</Button>
      </div>}
      {(cursor || projects.data?.nextCursor) && <div className="p-cluster p-pager">
      {cursor && <Button onClick={() => { setCursor(undefined); setSelected([]); }}>First page</Button>}
      {projects.data?.nextCursor && !projects.loading && !projects.error && <Button onClick={() => { setCursor(projects.data?.nextCursor ?? undefined); setSelected([]); }}>Next page</Button>}
      </div>}
      {operation && <OperationStatus key={operation.id} operation={operation} client={client} navigate={navigate} downloadable={downloadable} onComplete={reload} />}
      </div>
      {(state === "active" || query.trim()) && <div className="p-start">
      {state === "active" && <section className="p-quick-start" aria-label="Start a new project"><h2>Start a new project</h2><div className="p-cluster">
        {!offersBlank && <Button onClick={() => setCreation({ mode: "blank" })}><Icon name="filePlus" />Blank project</Button>}
        <Button onClick={() => setCreation({ mode: "upload" })}><Icon name="upload" />Upload .zip</Button>
        <Button onClick={() => setCreation({ mode: "github" })}><Icon name="github" />Import from GitHub</Button>
        <Button onClick={() => setCreation({ mode: "git" })}><Icon name="branch" />Clone git URL</Button>
      </div></section>}
      <TemplateBrowser client={client} externalQuery={query} onChoose={template => setCreation({ mode: "template", template })} />
      </div>}
    </main></div>
    {drawer && <Modal open title="Project filters" onClose={() => setDrawer(false)}>{navigation}</Modal>}
    {creation && (onboardingImport ? <OnboardingImportDialog client={client} navigate={navigate} path={path} onSessionChange={onSessionChange}
      onClose={closeCreation} onCreated={project => { setCreation(undefined); reload(); navigate(`/projects/${project.id}/edit`); }} />
      : <NewProjectDialog open client={client} navigate={navigate} initialMode={creation.mode} {...(creation.template ? { initialTemplate: creation.template } : {})} onClose={closeCreation} onCreated={project => { setCreation(undefined); reload(); navigate(`/projects/${project.id}/edit`); }} />)}
    {actionProject && <ProjectActions project={actionProject} tags={tags.data ?? []} client={client} navigate={navigate} onClose={() => setActionProject(undefined)} onChanged={reload} />}
    {tagEditor && <TagDialog client={client} {...(tagEditor.tag ? { tag: tagEditor.tag } : {})} onClose={() => setTagEditor(undefined)} onChanged={updateTags} />}
  </div>;
}
