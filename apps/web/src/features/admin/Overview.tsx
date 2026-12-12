import type { endpoints, ResponseOf } from "@quire/contracts";
import { Button, formatBytes, Icon, StatusBadge } from "../../ui";

const capabilityLabels: Readonly<Record<string, string>> = { ai: "AI" };
function capabilityLabel(name: string) {
  return capabilityLabels[name] ?? name.replace(/[-_]+/g, " ").replace(/^\w/, letter => letter.toUpperCase());
}

export function Overview({ data, refresh, navigate }: {
  readonly data: ResponseOf<typeof endpoints.adminOverview>;
  readonly refresh: () => void;
  readonly navigate: (path: string) => void;
}) {
  const counts = [
    { label: "Users", value: data.users.toLocaleString(), action: "View users", path: "/admin/users" },
    { label: "Projects", value: data.projects.toLocaleString(), action: "Your projects", path: "/projects" },
    { label: "Storage", value: formatBytes(data.storageBytes), action: "View storage", path: "/admin/storage" },
    { label: "Compile queue", value: data.queuedJobs.toLocaleString(), action: "Compile workers", detail: `${data.runningJobs.toLocaleString()} running`, path: "/admin/workers" },
  ];
  return <>
    <div className="admin-row admin-page-heading"><div><h1>Server overview</h1></div><Button onClick={refresh}>Refresh overview</Button></div>
    <div className="admin-overview-cards">
      {counts.map(item => <section className="admin-overview-card" key={item.label}>
        <h2>{item.label}</h2>
        <div><strong>{item.value}</strong>{item.detail && <span className="admin-muted">{item.detail}</span>}</div>
        <Button size="small" variant="ghost" onClick={() => navigate(item.path)}>{item.action}<Icon name="chevronRight" size={14} /></Button>
      </section>)}
    </div>
    <section aria-labelledby="admin-service-heading">
      <h2 id="admin-service-heading">Services</h2>
      {data.topology.length === 0 ? <p className="admin-muted">No service status has been reported.</p> : <ul className="admin-health">
        {data.topology.map((service, index) => <li key={`${service.role}-${index}`}>
          <strong>{service.role}</strong>
          <span>{service.backend}</span>
          <StatusBadge state={service.state} />
        </li>)}
      </ul>}
    </section>
    <section aria-labelledby="admin-capability-heading">
      <h2 id="admin-capability-heading">Configured capabilities</h2>
      <CapabilityTable capabilities={data.capabilities} />
    </section>
  </>;
}

export function CapabilityTable({ capabilities }: {
  readonly capabilities: ResponseOf<typeof endpoints.adminOverview>["capabilities"];
}) {
  return <div className="admin-resource">
    {Object.keys(capabilities).length === 0 ? <p>No capabilities have been reported.</p> : <table className="admin-table admin-capabilities">
      <thead><tr><th>Capability</th><th>Status</th><th>Details</th></tr></thead>
      <tbody>{Object.entries(capabilities).map(([name, capability]) => <tr key={name}>
        <td data-label="Capability">{capabilityLabel(name)}</td>
        <td data-label="Status"><StatusBadge state={capability.state} tone={capability.enabled ? undefined : "neutral"}>{capability.enabled || capability.state === "disabled" ? "" : " · disabled"}</StatusBadge></td>
        <td data-label="Details" className={capability.reason ? undefined : "admin-muted"}>{capability.reason || "None reported"}</td>
      </tr>)}</tbody>
    </table>}
  </div>;
}
