import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { z } from "zod";
import { assertNever, endpoints, IdSchema } from "@quire/contracts";
import type { OnboardingImportDraft, Operation, Project, TemplateVersion } from "@quire/contracts";
import { Button, Field, Icon, Modal, formatBytes } from "../../ui";
import { errorMessage, mutationHeaders, useResource, value } from "./api";
import type { ProjectsPageProps } from "./api";
import { TemplateBrowser } from "./Templates";
import { OperationStatus } from "./OperationStatus";
import { CreationSettings, OptionCheck } from "./CreationSettings";
import type { OnboardingImportContinuation } from "../account/onboarding-import";
import "./projects.css";

const ModeSchema = z.enum(["blank", "template", "github", "upload", "git"]);
export type NewProjectMode = z.infer<typeof ModeSchema>;
const modes = [
  { value: "blank", label: "Blank", icon: "filePlus", description: "Start a LaTeX document" },
  { value: "template", label: "From template", icon: "template", description: "Articles, theses, slides" },
  { value: "github", label: "Import from GitHub", icon: "github", description: "A connected repository" },
  { value: "upload", label: "Upload .zip", icon: "upload", description: "From your computer" },
  { value: "git", label: "Clone git URL", icon: "branch", description: "Use a saved Git connection" },
] as const;
const mainHints = { blank: "main.tex", template: "from the template", github: "detected after import", upload: "detected in the .zip", git: "detected after cloning" } as const;
const labels = { blank: "Create project", template: "Create from template", github: "Import repository", upload: "Upload and create", git: "Clone and create" } as const;
export type NewProjectDialogProps = {
  readonly client: ProjectsPageProps["client"];
  readonly navigate: ProjectsPageProps["navigate"];
  readonly open: boolean;
  readonly onClose: () => void;
  readonly onCreated: (project: Project) => void;
  readonly initialMode?: NewProjectMode;
  readonly initialTemplate?: TemplateVersion;
  readonly onboardingImport?: OnboardingImportContinuation;
};

function sameDraft(left: OnboardingImportDraft, right: OnboardingImportDraft) {
  const canonical = (draft: OnboardingImportDraft) => JSON.stringify(Object.entries(draft).sort(([a], [b]) => a.localeCompare(b)));
  return canonical(left) === canonical(right);
}

export function NewProjectDialog(props: NewProjectDialogProps) {
  // Normal dialogs discard unsubmitted fields; onboarding supplies its saved draft.
  return props.open ? <CreationForm {...props} /> : null;
}
function CreationForm({ client, navigate, onClose, onCreated, initialMode = "template", initialTemplate, onboardingImport }: NewProjectDialogProps) {
  const [mode, setMode] = useState<NewProjectMode>(onboardingImport?.draft.mode ?? initialMode);
  const [name, setName] = useState(onboardingImport?.draft.name ?? "");
  const [workspace, setWorkspace] = useState<string>(onboardingImport?.draft.workspaceId ?? "");
  const [template, setTemplate] = useState(initialTemplate);
  const [example, setExample] = useState(true);
  const [engineChoice, setEngine] = useState<Project["settings"]["engine"] | undefined>(onboardingImport?.draft.engine);
  const [environment, setEnvironment] = useState<string>(onboardingImport?.draft.environmentId ?? "");
  const [mainPath, setMainPath] = useState(onboardingImport?.draft.mainPath ?? "");
  const [preserveHistory, setPreserveHistory] = useState(onboardingImport?.draft.preserveHistory ?? true);
  const [keepConnected, setKeepConnected] = useState(onboardingImport?.draft.keepConnected ?? true);
  const [url, setUrl] = useState(onboardingImport?.draft.url ?? "");
  const [branch, setBranch] = useState(onboardingImport?.draft.branch ?? "main");
  const [grant, setGrant] = useState<string>(onboardingImport?.draft.grantId ?? "");
  const [file, setFile] = useState<File>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [operation, setOperation] = useState<Operation | undefined>(onboardingImport?.operation ?? undefined);
  const [created, setCreated] = useState<Project>();
  const railId = useId();
  const tabRefs = useRef(new Map<NewProjectMode, HTMLButtonElement>());
  const saveImportDraft = onboardingImport?.saveDraft;
  const importLocked = Boolean(onboardingImport?.locked);
  const choicesLocked = busy || Boolean(created) || Boolean(operation) || importLocked;
  useEffect(() => {
    if (onboardingImport) setOperation(onboardingImport.operation ?? undefined);
  }, [onboardingImport?.operation]);
  const attempt = useRef<{
    readonly fingerprint: string;
    readonly file: File | undefined;
    readonly headers: ReturnType<typeof mutationHeaders>;
  } | undefined>(undefined);
  const organizations = useResource(useCallback(async (signal: AbortSignal) => value(await client.call(endpoints.organizationsList, {
    params: {}, query: { limit: 100 }, body: undefined, headers: {},
  }, signal)).items, [client]));
  const environments = useResource(useCallback(async (signal: AbortSignal) => value(await client.call(endpoints.environmentsAdmission, {
    params: {}, query: {}, body: undefined, headers: {},
  }, signal)), [client]));
  const preferences = useResource(useCallback(async (signal: AbortSignal) => value(await client.call(endpoints.preferencesGet, {
    params: {}, query: {}, body: undefined, headers: {},
  }, signal)), [client]));
  const grants = useResource(useCallback(async (signal: AbortSignal) => value(await client.call(endpoints.connectionsList, {
    params: {}, query: { limit: 100 }, body: undefined, headers: {},
  }, signal)).items, [client]));
  const engine = engineChoice ?? (mode === "blank" ? preferences.data?.defaultEngine : "pdflatex");
  const compatible = (environments.data ?? []).filter(item => engine && (mode !== "blank" || engine !== "plain") && item.environment.engines.includes(engine));
  const available = compatible.filter(item => item.selectable);
  const environmentId = environment || available.find(item => item.isDefault)?.environment.id || available[0]?.environment.id;
  const selectedEnvironment = available.find(item => item.environment.id === environmentId);
  const grantsForMode = (grants.data ?? []).filter(item => item.provider === (mode === "github" ? "github" : "git"));
  const readyGrants = grantsForMode.filter(item => item.state === "ready");
  const remote = mode === "github" || mode === "git";
  // Drafts may defer the toolchain choice; creation below still requires a selectable environment.
  const importDraft = useMemo((): OnboardingImportDraft | null => !saveImportDraft || mode === "blank" || mode === "template" ? null : {
    mode, name, workspaceId: workspace ? IdSchema.parse(workspace) : null,
    url, branch, grantId: grant ? IdSchema.parse(grant) : null,
    ...(mainPath.trim() ? { mainPath: mainPath.trim() } : {}), ...(engine ? { engine } : {}),
    ...(environmentId ? { environmentId: IdSchema.parse(environmentId) } : {}),
    ...(remote ? { preserveHistory, keepConnected } : {}),
  }, [saveImportDraft, mode, name, workspace, url, branch, grant, mainPath, engine, environmentId, remote, preserveHistory, keepConnected]);
  const environmentsSettling = environments.loading && !environments.data && !environments.error;
  useEffect(() => {
    if (!saveImportDraft || importLocked || !importDraft || environmentsSettling) return;
    void saveImportDraft(importDraft).catch(cause => setError(errorMessage(cause)));
  }, [saveImportDraft, importLocked, importDraft, environmentsSettling]);
  const importDraftSaved = Boolean(importDraft && onboardingImport && sameDraft(importDraft, onboardingImport.draft));
  const projectName = name.trim() || (template && mode === "template" ? `Untitled ${template.name}` : "Untitled project");
  async function create() {
    setBusy(true);
    setError("");
    try {
      if (!importLocked && !selectedEnvironment) {
        setError("Choose an environment with passed toolchain probes and execution admission.");
        return;
      }
      if (onboardingImport?.locked && !onboardingImport.requiredFile) {
        setOperation(await onboardingImport.submit());
        return;
      }
      const workspaceFields = workspace ? { workspaceId: IdSchema.parse(workspace) } : {};
      if (remote && !importLocked && !readyGrants.some(item => item.id === grant)) {
        setError("Choose a ready saved connection before importing this repository."); return;
      }
      const selection = {
        ...(mode !== "blank" && mainPath.trim() ? { mainPath: mainPath.trim() } : {}),
        ...(engine ? { engine } : {}), ...(environmentId ? { environmentId: IdSchema.parse(environmentId) } : {}),
      };
      const fingerprint = JSON.stringify({ mode, projectName, workspace, example, ...selection, template: template?.id,
        url, branch, grant, preserveHistory, keepConnected });
      const previous = attempt.current;
      const headers = previous && previous.fingerprint === fingerprint && previous.file === file ? previous.headers : mutationHeaders();
      attempt.current = { fingerprint, file, headers };
      switch (mode) {
        case "blank":
        case "template": {
          if (mode === "template" && !template) { setError("Select a template."); return; }
          let project = created;
          if (project) project = value(await client.call(endpoints.projectGet, {
            params: { p: project.id }, query: { branch: project.defaultBranch }, body: undefined, headers: {},
          }));
          if (!project) {
            const origin = mode === "template" && template ? { kind: "template" as const, templateVersionId: template.id } :
              { kind: example ? "example" as const : "blank" as const };
            project = value(await client.call(endpoints.projectCreate, {
              params: {}, query: {}, body: { name: projectName, ...workspaceFields, origin,
                ...selection }, headers,
            }));
            setCreated(project);
          }
          const readiness = value(await client.call(endpoints.environmentsAdmission, {
            params: {}, query: {}, body: undefined, headers: {},
          }));
          if (!readiness.some(item => item.environment.id === project.settings.environmentId && item.selectable)) {
            setError("The project exists, but its environment is not executable. Open it to choose an admitted environment in project settings.");
            return;
          }
          onCreated(project);
          return;
        }
        case "upload": {
          if (!file) { setError("Choose a ZIP file."); return; }
          const form = new FormData();
          form.set("kind", "zip");
          form.set("name", projectName);
          form.set("source", file);
          if (workspace) form.set("workspaceId", workspace);
          if (selection.mainPath) form.set("mainPath", selection.mainPath);
          if (selection.engine) form.set("engine", selection.engine);
          if (selection.environmentId) form.set("environmentId", selection.environmentId);
          setOperation(onboardingImport ? await onboardingImport.submit(form)
            : value(await client.call(endpoints.importCreate, { params: {}, query: {}, body: form, headers })));
          return;
        }
        case "github":
        case "git": {
          if (onboardingImport) {
            setOperation(await onboardingImport.submit({ kind: mode, name: projectName, ...workspaceFields,
              source: { kind: "git", url, branch, ...(grant ? { grantId: IdSchema.parse(grant) } : {}) },
              ...selection, preserveHistory, keepConnected,
            }));
            return;
          }
          setOperation(value(await client.call(endpoints.importCreate, {
            params: {}, query: {}, headers, body: {
              kind: mode, name: projectName, ...workspaceFields,
              source: { kind: "git", url, branch, ...(grant ? { grantId: IdSchema.parse(grant) } : {}) },
              ...selection, preserveHistory, keepConnected,
            },
          })));
          return;
        }
        default: assertNever(mode);
      }
    } catch (cause) { setError(errorMessage(cause)); }
    finally { setBusy(false); }
  }
  const blank = <OptionCheck label="Start with an example document and introduction" disabled={choicesLocked} checked={example} onChange={setExample}
    description={example ? "Adds main.tex with a title and a sections/introduction.tex file to edit."
      : "Starts from a single, empty main.tex article."} />;
  const gitFields = <div className="p-stack">
    <Field label="Repository URL" type="url" required disabled={choicesLocked} value={url} onChange={event => setUrl(event.target.value)} placeholder="https://gitlab.example.edu/group/paper.git" />
    <div className="p-form-grid"><Field label="Branch" required disabled={choicesLocked} value={branch} onChange={event => setBranch(event.target.value)} />
      <label className="p-field">Saved connection<select aria-label="Saved connection" required disabled={choicesLocked} value={grant} onChange={event => setGrant(event.target.value)}>
        <option value="">Choose a ready connection</option>
        {readyGrants.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
      </select></label>
      <p className="p-full p-hint">This installation requires a saved connection, including for public repositories.{" "}
        <Button size="small" variant="ghost" className="p-link" onClick={() => navigate("/settings/connections")}>Connection settings</Button></p></div>
    {grants.loading && <p className="p-env-status" role="status"><span className="q-spinner" aria-hidden="true" />Loading connections…</p>}
    {grants.error && <div className="p-callout" data-tone="error" role="alert"><Icon name="warning" /><div><p>{grants.error}</p>
      <Button size="small" onClick={grants.reload}>Retry connections</Button></div></div>}
    {mode === "github" && grants.data && !grants.loading && !grants.error && readyGrants.length === 0 && <div className="p-callout p-connect" data-tone="info" role="status">
      <Icon name="github" /><div><strong>GitHub connection required</strong><p>Choose an account with read access to the repository.</p></div>
      <Button size="small" variant="dark" onClick={() => navigate("/settings/connections")}>Connect GitHub</Button></div>}
    {grantsForMode.filter(item => item.state !== "ready").map(item => <p className="p-hint" key={item.id}>{item.label}: {item.state}</p>)}
    <div className="p-options">
      <OptionCheck label="Import full Git history" disabled={choicesLocked} checked={preserveHistory}
        onChange={checked => { setPreserveHistory(checked); if (!checked) setKeepConnected(false); }}
        description={preserveHistory ? "Retain the repository's branches, tags and commit history."
          : "Create an independent project with one source snapshot, without remote history. The repository is still fetched for inspection."} />
      <OptionCheck label="Keep remote connection for pull and push" disabled={choicesLocked || !preserveHistory} checked={keepConnected}
        onChange={setKeepConnected}
        description={preserveHistory ? "Pull and push remain explicit actions, not automatic background synchronization."
          : "An independent snapshot cannot keep a connection to unrelated remote history."} />
    </div>
  </div>;
  const upload = onboardingImport && operation ? <p>The original upload is saved.</p> : <div className="p-upload" onDragOver={event => event.preventDefault()} onDrop={event => {
    event.preventDefault(); if (!busy && !created && !operation && (!importLocked || onboardingImport?.requiredFile)) setFile(event.dataTransfer.files[0]);
  }}><Icon name="upload" size={24} /><strong>Drop a .zip project here</strong><p>Folders and file names are kept as they are. Server upload limits apply.</p>
    <Field label="Choose file" type="file" accept=".zip,application/zip" disabled={busy || Boolean(created) || Boolean(operation) || importLocked && !onboardingImport?.requiredFile} onChange={event => setFile(event.target.files?.[0])} />
    {file && <p className="p-upload__file"><Icon name="archive" />{file.name} · {formatBytes(file.size)}</p>}
    {onboardingImport?.requiredFile && <p>To finish uploading, reselect {onboardingImport.requiredFile.filename} ({onboardingImport.requiredFile.bytes} bytes). The saved attempt will not be replaced.</p>}
    {importLocked && !onboardingImport?.requiredFile && <p>The original upload is saved. Resume without selecting a file again.</p>}
  </div>;
  const content = { blank, template: <fieldset className="p-template-choice" aria-label="Template selection" disabled={choicesLocked}><TemplateBrowser client={client} compact {...(template ? { selection: template.id } : {})} onChoose={setTemplate} /></fieldset>, github: gitFields, upload, git: gitFields };
  const choose = (next: NewProjectMode) => { setMode(next); setGrant(""); setFile(undefined); setError(""); };
  const sourceDisabled = (item: NewProjectMode) => busy || Boolean(created) || Boolean(operation) || importLocked
    || Boolean(onboardingImport) && (item === "blank" || item === "template");
  return <Modal open onClose={() => { if (!busy) onClose(); }} title="New project" size="wide" className="p-create-dialog"
    footer={<div className="p-dialog-footer">{template && mode === "template" && <span className="p-dialog-footer__note"><Icon name="template" />Selected: {template.name}</span>}<Button disabled={busy} onClick={onClose}>Cancel</Button><Button variant="primary" busy={busy}
      disabled={Boolean(operation) || onboardingImport?.pending || !importLocked && (!selectedEnvironment || remote && !readyGrants.some(item => item.id === grant))}
      type="submit" form="new-project-form">{created ? "Retry opening project" : importLocked ? "Resume import" : labels[mode]}</Button></div>}>
    <div className="p-create__rail"><div className="p-create__rail-inner">
      <p className="p-create__rail-heading" aria-hidden="true">Start from</p>
      <div role="tablist" aria-label="How to start" aria-orientation="vertical" className="p-create__sources">
        {modes.map(item => <button type="button" role="tab" key={item.value} className="p-source"
          id={`${railId}-tab-${item.value}`} aria-controls="new-project-form" aria-selected={mode === item.value}
          aria-label={item.label} aria-describedby={`${railId}-desc-${item.value}`}
          tabIndex={mode === item.value ? 0 : -1} disabled={sourceDisabled(item.value)}
          ref={node => { if (node) tabRefs.current.set(item.value, node); else tabRefs.current.delete(item.value); }}
          onClick={() => choose(item.value)}
          onKeyDown={event => {
            const enabled = modes.filter(tab => !sourceDisabled(tab.value));
            const current = enabled.findIndex(tab => tab.value === item.value);
            const next = event.key === "Home" ? enabled[0] : event.key === "End" ? enabled.at(-1)
              : event.key === "ArrowDown" || event.key === "ArrowRight" ? enabled[(current + 1) % enabled.length]
                : event.key === "ArrowUp" || event.key === "ArrowLeft" ? enabled[(current - 1 + enabled.length) % enabled.length] : undefined;
            if (next) { event.preventDefault(); choose(next.value); tabRefs.current.get(next.value)?.focus(); }
          }}>
          <Icon name={item.icon} size={18} />
          <span className="p-source__text"><span className="p-source__title">{item.label}</span>
            <span className="p-source__description" id={`${railId}-desc-${item.value}`}>{item.description}</span></span>
        </button>)}
      </div>
    </div></div>
    <form id="new-project-form" role="tabpanel" className="p-stack p-create-form" aria-labelledby={`${railId}-tab-${mode}`} onSubmit={event => { event.preventDefault(); void create(); }}>
      {content[mode]}
      <div className="p-form-grid"><Field label="Project name" value={name} placeholder={projectName} disabled={choicesLocked} onChange={event => setName(event.target.value)} />
        <label className="p-field">Workspace<select aria-label="Workspace" disabled={choicesLocked} value={workspace} onChange={event => setWorkspace(event.target.value)}><option value="">Personal</option>{organizations.data?.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}</select>
          <small>{workspace ? "Created in this organization's workspace." : "Private to you until you share it."}</small>
          {organizations.error && <span role="alert">{organizations.error}</span>}</label></div>
      {importLocked && (!onboardingImport?.draft.engine || !onboardingImport.draft.environmentId)
        ? <p>The saved import did not specify all compiler settings. Its service defaults remain unchanged;
          open the imported project to review the resulting settings.</p>
        : <CreationSettings blank={mode === "blank"} disabled={choicesLocked} loading={environments.loading && !environments.data}
        engine={engine} environmentId={environmentId} compatible={compatible} selected={selectedEnvironment}
        mainPath={mainPath} mainHint={mainHints[mode]} onMainPath={setMainPath} onEngine={next => { setEngine(next); setEnvironment(""); }} onEnvironment={setEnvironment} />}
      {environments.error && <div className="p-callout" data-tone="error" role="alert"><Icon name="warning" /><div><p>{environments.error}</p>
        <Button size="small" onClick={environments.reload}>Retry environments</Button></div></div>}
      {mode === "blank" && preferences.error && <div className="p-callout" data-tone="error" role="alert"><Icon name="warning" /><div><p>{preferences.error}</p>
        <Button size="small" onClick={preferences.reload}>Retry saved compiler</Button></div></div>}
      {onboardingImport && <p role="status">{onboardingImport.pending ? "Saving import choices..." : importLocked ? "Import attempt saved." : importDraftSaved ? "Import choices saved." : "Import choices not saved."}</p>}
      {(error || onboardingImport?.error) && <div className="p-callout" data-tone="error" role="alert"><Icon name="warning" /><div><p>{error || onboardingImport?.error}</p></div></div>}
      {created && error && <Button onClick={() => { onCreated(created); }}>Open created project to review settings</Button>}
      {operation && <OperationStatus key={operation.id} operation={operation} client={client} navigate={navigate} />}
    </form>
  </Modal>;
}
