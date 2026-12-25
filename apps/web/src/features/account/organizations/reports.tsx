import { useState } from "react";
import { endpoints } from "@quire/contracts";
import type { Organization, ResponseOf } from "@quire/contracts";
import { Button, Field } from "../../../ui";
import { mutationHeaders, Notice, Panel, unwrap, useAction, value } from "../shared";
import type { SettingsProps } from "../settings";

export function OrganizationReports({ client, organization, admin }: SettingsProps & { readonly organization: Organization; readonly admin: boolean }) {
  const [metrics, setMetrics] = useState<ResponseOf<typeof endpoints.organizationMetrics> | null>(null);
  const [audit, setAudit] = useState<ResponseOf<typeof endpoints.organizationAudit> | null>(null);
  const [operation, setOperation] = useState<ResponseOf<typeof endpoints.organizationAuditExport> | null>(null);
  const action = useAction();
  const auditing = useAction();
  return <><Panel title="Usage metrics">
    <p className="account-muted">Storage includes only files created during the selected period.</p>
    <form className="account-form" onSubmit={event => {
      event.preventDefault(); const form = new FormData(event.currentTarget);
      void action.run(async () => {
        setMetrics(unwrap(await client.call(endpoints.organizationMetrics, { params: { o: organization.id }, query: { from: new Date(value(form, "from")).toISOString(), to: new Date(value(form, "to")).toISOString() }, body: undefined })));
      });
    }}>
      <div className="account-fields"><Field label="From (UTC)" name="from" type="date" required defaultValue={new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10)} />
      <Field label="To (UTC, inclusive day start)" name="to" type="date" required defaultValue={new Date(Date.now() + 86400000).toISOString().slice(0, 10)} /></div>
      <Button type="submit" busy={action.busy}>Load metrics</Button>
    </form>
    {metrics && <dl className="organization-metrics">{([["Active users", metrics.activeUsers], ["Active projects", metrics.activeProjects], ["Compiles", metrics.compileCount], ["Compile time (ms)", metrics.compileMs], ["Storage created (bytes)", metrics.storageBytes], ["AI uses", metrics.aiUses]] as const).map(([label, count]) => <div key={label}><dt>{label}</dt><dd>{count.toLocaleString()}</dd></div>)}</dl>}
    <Notice {...action} />
  </Panel>
    {admin && <Panel title="Audit history" action={<div className="account-row"><Button busy={auditing.busy} onClick={() => { void auditing.run(async () => {
        setAudit(unwrap(await client.call(endpoints.organizationAudit, { params: { o: organization.id }, query: { limit: 50 }, body: undefined })));
      }); }}>Load audit history</Button>
        <Button busy={auditing.busy} onClick={() => { void auditing.run(async () => {
          setOperation(unwrap(await client.call(endpoints.organizationAuditExport, { params: { o: organization.id }, query: {}, body: {}, headers: mutationHeaders() })));
        }); }}>Export audit ZIP</Button>
      </div>}>
      {!audit && !operation && !auditing.error && <p className="account-muted">Load the latest entries here, or export the full history.</p>}
      {audit && <>{audit.items.length === 0 && <p className="account-muted">No audit entries.</p>}<ol className="account-list organization-audit">{audit.items.map(entry => <li key={entry.id}><strong>{entry.event}</strong><span>{entry.at}</span><code>Actor: {entry.actorId ?? "System"} / Target: {entry.targetId}</code><code>{JSON.stringify(entry.details)}</code></li>)}</ol>
        {audit.nextCursor && <Button busy={auditing.busy} onClick={() => { void auditing.run(async () => {
          const page = unwrap(await client.call(endpoints.organizationAudit, { params: { o: organization.id }, query: { limit: 50, cursor: audit.nextCursor ?? undefined }, body: undefined }));
          setAudit({ items: [...audit.items, ...page.items], nextCursor: page.nextCursor });
        }); }}>Load more audit entries</Button>}</>}
      {operation && <div role="status">Audit export {operation.status}. {operation.errorCode}
        {operation.status === "succeeded" && operation.result?.["format"] === "zip" && <a download="audit.zip" href={`/api/operations/${encodeURIComponent(operation.id)}/download`}>Download audit ZIP</a>}
      </div>}
      <Notice {...auditing} />
    </Panel>}
  </>;
}
