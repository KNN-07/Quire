import { useState } from "react";
import { endpoints, IdentityConfigSchema, IdSchema } from "@quire/contracts";
import type { IdentityConfig } from "@quire/contracts";
import { Button, Field, Spinner } from "../../ui";
import type { AdminClient } from "./api";
import { codeLabel } from "./labels";
import { useAdminResource } from "./useAdminResource";

/** The server reports this placeholder until a recovery account is saved. */
export const noRecoveryAccount = "00000000-0000-0000-0000-000000000000";

export function IdentityAccess({ client, config, onChange, onRecoveryName }: {
  readonly client: AdminClient; readonly config: IdentityConfig; readonly onChange: (config: IdentityConfig) => void;
  readonly onRecoveryName: (name: string) => void;
}) {
  const [q, setQuery] = useState("");
  const [cursor, setCursor] = useState<string | undefined>();
  const operators = useAdminResource(client, endpoints.adminUsersList, {
    params: {}, query: { q, cursor, role: "operator", state: "active", limit: 50 }, body: undefined,
  });
  const mappingSchema = IdentityConfigSchema.unwrap().shape.mappings.unwrap().element.unwrap();
  return <>
    <fieldset className="admin-policy admin-split"><legend className="admin-split__title">Recovery operator</legend>
      <div className="admin-form">
      <Field label="Find operator" value={q} onChange={event => { setQuery(event.currentTarget.value); setCursor(undefined); }} />
      {operators.error ? <p role="alert">{operators.error}</p> : operators.loading ? <Spinner label="Loading operators" /> : <>
        <label className="admin-label">Recovery account<select value={config.breakGlassUserId}
          onChange={event => {
            onRecoveryName(event.currentTarget.selectedOptions[0]?.text ?? "");
            onChange({ ...config, breakGlassUserId: IdSchema.parse(event.currentTarget.value) });
          }}>
          {!operators.resource?.data.items.some(user => user.id === config.breakGlassUserId) &&
            <option value={config.breakGlassUserId}>{config.breakGlassUserId === noRecoveryAccount ? "No recovery account chosen" : "Current recovery account"}</option>}
          {operators.resource?.data.items.map(user => <option key={user.id} value={user.id}>{user.name} ({user.primaryEmail})</option>)}
        </select></label>
        <div className="admin-row">{cursor && <Button type="button" onClick={() => setCursor(undefined)}>First operators</Button>}
          {operators.resource?.data.nextCursor && <Button type="button" onClick={() => setCursor(operators.resource?.data.nextCursor ?? undefined)}>More operators</Button>}</div>
      </>}
      <p className="admin-muted">The recovery account needs a working password before you require SSO.</p>
      </div>
    </fieldset>
    <fieldset className="admin-policy admin-split"><legend className="admin-split__title">Group mappings</legend>
      <div className="admin-form admin-form--wide">
      {config.mappings.map((mapping, index) => <div className="admin-mapping" key={index}>
        <Field label="Provider group" required value={mapping.group} onChange={event => onChange({
          ...config, mappings: config.mappings.map((item, i) => i === index ? { ...item, group: event.currentTarget.value } : item),
        })} />
        <label className="admin-label">Role<select value={mapping.role} onChange={event => onChange({
          ...config, mappings: config.mappings.map((item, i) => i === index ? { ...item, role: mappingSchema.shape.role.parse(event.currentTarget.value) } : item),
        })}>{["admin", "manager", "member", "guest"].map(role => <option key={role} value={role}>{codeLabel(role)}</option>)}</select></label>
        <label className="admin-label">AI access<select value={mapping.ai} onChange={event => onChange({
          ...config, mappings: config.mappings.map((item, i) => i === index ? { ...item, ai: mappingSchema.shape.ai.parse(event.currentTarget.value) } : item),
        })}>{["off", "ask", "agent"].map(mode => <option key={mode} value={mode}>{codeLabel(mode)}</option>)}</select></label>
        <Button type="button" onClick={() => onChange({ ...config, mappings: config.mappings.filter((_, i) => i !== index) })}>Remove mapping</Button>
      </div>)}
      <Button type="button" onClick={() => onChange({ ...config, mappings: [...config.mappings, { group: "", role: "member", ai: "off" }] })}>Add group mapping</Button>
      </div>
    </fieldset>
  </>;
}
