import { useEffect, useState } from "react";
import { endpoints } from "@quire/contracts";
import type { ProjectSummary, ResponseOf } from "@quire/contracts";
import { billingUsageEndpoints } from "../../../../../packages/contracts/src/routes-billing-usage";
import type { SettingsProps } from "./settings";
import { Button } from "../../ui";
import { projectLabels } from "../projects/api";
import { listInput, Notice, unwrap } from "./shared";

export function BillingUsage({ client }: Pick<SettingsProps, "client">) {
  const [projects, setProjects] = useState<readonly ProjectSummary[]>([]);
  const [projectId, setProjectId] = useState("");
  const [usage, setUsage] = useState<ResponseOf<typeof billingUsageEndpoints.billingUsageGet> | null>(null);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void client.call(endpoints.projectList, listInput, controller.signal).then(result => setProjects(unwrap(result).items))
      .catch((cause: unknown) => { if (!controller.signal.aborted && cause instanceof Error) setError(cause.message); });
    return () => controller.abort();
  }, [client]);
  useEffect(() => {
    const controller = new AbortController();
    setUsage(null); setError("");
    void client.call(billingUsageEndpoints.billingUsageGet, { params: {}, query: projectId ? { projectId } : {}, body: undefined }, controller.signal)
      .then(result => setUsage(unwrap(result)))
      .catch((cause: unknown) => { if (!controller.signal.aborted && cause instanceof Error) setError(cause.message); });
    return () => controller.abort();
  }, [client, projectId, refresh]);
  useEffect(() => {
    if (!usage) return undefined;
    const timer = window.setTimeout(() => setRefresh(value => value + 1), Math.max(1, Date.parse(usage.resetsAt) - Date.parse(usage.observedAt)));
    return () => window.clearTimeout(timer);
  }, [usage]);
  const project = usage?.project;
  const labels = projectLabels(projects);
  return <section className="account-stack" aria-labelledby="billing-usage-title">
    <h3 id="billing-usage-title">Usage</h3>
    <p className="account-muted">Your daily AI usage covers all projects. Changing an organization’s subscription does not reset it.</p>
    <div className="account-usage-controls"><label className="q-field"><span className="q-field__label">Project for applicable limits</span>
      <select className="q-input" value={projectId} onChange={event => setProjectId(event.target.value)}>
        <option value="">Choose a project</option>
        {projects.map(candidate => <option key={candidate.id} value={candidate.id}>{labels.get(candidate.id)}</option>)}
      </select>
    </label>
    <Button onClick={() => setRefresh(value => value + 1)}>Refresh usage</Button></div>
    {error ? <Notice error={error} message="" /> : !usage ? <p role="status">Loading usage…</p> : <>
      <div className="account-usage">
        <p>AI uses today <strong>{usage.used + usage.reserved}{project?.aiDailyLimit !== null && project?.aiDailyLimit !== undefined ? ` of ${project.aiDailyLimit}` : ""}</strong></p>
        <p className="account-muted">Resets at <time dateTime={usage.resetsAt}>00:00 UTC</time>.</p>
        <details><summary>Usage breakdown</summary>
          <p>{usage.used} dispatched · {usage.reserved} reserved · {usage.refunded} refunded and excluded from the total</p>
        </details>
      </div>
      {!project ? <p className="account-muted">Choose a project to see its limits.</p> : <>
        <h3>Limits for {labels.get(projectId) ?? project.name}</h3>
        {project.aiUnavailable && <p>AI unavailable in this project: {project.aiUnavailable}</p>}
        <p>Writable collaborators: {project.effectiveMembers} with write access, {project.assignedMembers} assigned · owner benefit limit: {project.writableMembers === null ? "Unlimited" : project.writableMembers}. The owner and viewers do not count toward this limit.</p>
        {project.selectionRequired && <p>The project owner must select writable collaborators before assigned members can write.</p>}
        <p>Compile timeout: {project.compileSeconds} seconds per job. Worker and execution limits may shorten it.</p>
      </>}
    </>}
  </section>;
}
