import { useCallback, useEffect, useId, useState } from "react";
import { BranchSchema, endpoints, McpPermissionSchema } from "@quire/contracts";
import type { Id, McpPermission, ResponseOf } from "@quire/contracts";
import { Button, Field } from "../../ui";
import { projectLabels, useResource } from "../projects/api";
import { Check, mutationHeaders, Notice, Panel, readInput, unwrap, useAction, value } from "./shared";
import type { AccountPageProps } from "./shared";

const permissionLabels: Record<McpPermission, string> = {
  read: "Read", edit: "Edit", delete: "Delete", review: "Review", compile: "Compile",
};
const optionalPermissions = McpPermissionSchema.options.filter(permission => permission !== "read");

export function McpCredentials({ client }: Pick<AccountPageProps, "client">) {
  const projectFieldId = useId();
  const [projectId, setProjectId] = useState("");
  const [branch, setBranch] = useState("");
  const [secret, setSecret] = useState<{ readonly grantId: Id; readonly token: string } | null>(null);
  const issue = useAction();
  const revoke = useAction();
  const busy = issue.busy || revoke.busy;

  const projects = useResource(useCallback(async (signal: AbortSignal) => {
    const items = new Map<string, ResponseOf<typeof endpoints.projectList>["items"][number]>();
    let cursor: string | undefined;
    do {
      const page = unwrap(await client.call(endpoints.projectList, {
        ...readInput, query: { sort: "title", direction: "asc", limit: 200, cursor },
      }, signal));
      for (const project of page.items) items.set(project.id, project);
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
    return items;
  }, [client]));
  const grants = useResource(useCallback(async (signal: AbortSignal) =>
    unwrap(await client.call(endpoints.mcpGrantsList, readInput, signal)), [client]));
  const project = projects.data?.get(projectId);
  const labels = projectLabels(projects.data?.values() ?? []);

  useEffect(() => {
    const clearSecret = () => setSecret(null);
    window.addEventListener("pagehide", clearSecret);
    return () => window.removeEventListener("pagehide", clearSecret);
  }, []);

  return <>
    <Panel title="MCP credentials">
      <p className="account-muted">A local agent can use this credential on one project branch, within your account permissions.</p>
      {projects.loading && <p role="status">Loading projects…</p>}
      {projects.error && <><Notice error={projects.error} message="" /><Button onClick={projects.reload}>Retry loading projects</Button></>}
      {projects.data?.size === 0 && <p>No projects are available. Create a project or ask for access to one.</p>}
      {projects.data && projects.data.size > 0 && <form className="account-form" onSubmit={event => {
        event.preventDefault();
        if (!project || busy) return;
        const fields = event.currentTarget;
        const form = new FormData(fields);
        const name = value(form, "name").trim();
        const parsedBranch = BranchSchema.safeParse(branch.trim());
        if (!name || !parsedBranch.success) {
          issue.setMessage("");
          issue.setError(!name ? "Enter a credential name." : "Enter a valid branch name.");
          return;
        }
        void issue.run(async () => {
          const { grant, token } = unwrap(await client.call(endpoints.mcpGrantCreate, {
            ...readInput, headers: mutationHeaders(), body: {
              name, scope: { projectId: project.id, branch: parsedBranch.data },
              permissions: ["read", ...optionalPermissions.filter(permission => form.has(permission))],
              expiresInDays: Number(value(form, "expiry")),
            },
          }));
          fields.reset();
          setSecret({ grantId: grant.id, token });
          grants.reload();
          issue.setMessage("Credential issued.");
        });
      }}>
        <div className="account-fields">
          <div className="q-field"><label className="q-field__label" htmlFor={projectFieldId}>Project</label>
            <select id={projectFieldId} className="q-input" value={projectId} required disabled={busy} onChange={event => {
              const nextProject = projects.data?.get(event.currentTarget.value);
              setProjectId(nextProject?.id ?? "");
              setBranch(nextProject?.defaultBranch ?? "");
            }}>
              <option value="">Select a project</option>
              {[...projects.data.values()].map(choice => <option key={choice.id} value={choice.id}>{labels.get(choice.id)} · {choice.ownerName}</option>)}
            </select>
          </div>
          <Field label="Branch" name="branch" value={branch} onChange={event => setBranch(event.currentTarget.value)}
            required maxLength={255} disabled={!project || busy} hint="Enter an existing branch name." />
          <Field label="Credential name" name="name" required maxLength={80} disabled={busy} />
          <Field label="Expires in days" name="expiry" type="number" min={1} max={30} step={1} defaultValue={7}
            required disabled={busy} hint="1 to 30 days" />
        </div>
        <fieldset disabled={busy}>
          <legend>Optional permissions</legend>
          <p className="account-muted">Read access is included.</p>
          <div className="account-checks">
            {optionalPermissions.map(permission => <Check key={permission} label={permissionLabels[permission]} name={permission} checked={false} />)}
          </div>
        </fieldset>
        <Button type="submit" variant="primary" busy={issue.busy} disabled={!project || revoke.busy}>Issue credential</Button>
      </form>}
      <Notice {...issue} />
      {secret && <McpSecret key={secret.grantId} secret={secret.token} hide={() => setSecret(null)} />}
      <div className="account-stack">
        <h3>Connect a local agent</h3>
        <p>In your local Quire checkout, run this command and paste the credential when prompted.</p>
        <code className="account-code">bun run mcp:connect {location.origin}</code>
        <p>Configure your MCP client to run <code>bun run mcp</code> from that checkout.</p>
      </div>
    </Panel>
    <Panel title="Active MCP credentials">
      {grants.loading && <p role="status">Loading credentials…</p>}
      {grants.error && <><Notice error={grants.error} message="" /><Button onClick={grants.reload}>Retry loading credentials</Button></>}
      {!grants.loading && !grants.error && (grants.data?.length === 0 ? <p className="account-muted">No active MCP credentials.</p> :
        <ul className="account-list">{grants.data?.map(grant => <li key={grant.id}>
          <div className="account-row">
            <span>{grant.name}
              <small>{labels.get(grant.scope.projectId) ?? grant.scope.projectId} · {grant.scope.branch}</small>
              <small>{grant.permissions.map(permission => permissionLabels[permission]).join(", ")}</small>
              <small>Expires <time dateTime={grant.expiresAt}>{new Date(grant.expiresAt).toLocaleString()}</time></small>
            </span>
            <Button variant="danger" disabled={busy} aria-label={`Revoke ${grant.name}`} onClick={() => {
              void revoke.run(async () => {
                unwrap(await client.call(endpoints.mcpGrantRevoke, {
                  ...readInput, params: { id: grant.id }, body: {}, headers: mutationHeaders(),
                }));
                setSecret(current => current?.grantId === grant.id ? null : current);
                grants.reload();
                revoke.setMessage("Credential revoked.");
              });
            }}>Revoke</Button>
          </div>
        </li>)}</ul>)}
      <Notice {...revoke} />
    </Panel>
  </>;
}

function McpSecret({ secret, hide }: { readonly secret: string; readonly hide: () => void }) {
  const copy = useAction();
  return <div className="account-stack" aria-label="New MCP credential" role="group">
    <p>Copy this credential now. Quire only shows it once.</p>
    <code className="account-code">{secret}</code>
    <div className="account-row">
      <Button busy={copy.busy} onClick={() => { void copy.run(async () => {
        try { await navigator.clipboard.writeText(secret); }
        catch { throw new Error("Clipboard unavailable. Select the credential and copy it manually."); }
        copy.setMessage("Credential copied.");
      }); }}>Copy credential</Button>
      <Button onClick={hide}>Hide credential</Button>
    </div>
    <Notice {...copy} />
  </div>;
}
