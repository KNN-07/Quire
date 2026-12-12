import { useEffect, useState } from "react";
import { endpoints } from "@quire/contracts";
import type { Id, ResponseOf } from "@quire/contracts";
import { Button } from "../../../ui";
import type { EditorWorkspace, ReviewPanelProps } from "../shared";
import { errorMessage, initials, PanelMessage } from "./common";
import "./benefits.css";

type Access = ResponseOf<typeof endpoints.accessGet>;

function ProjectLimits({ workspace }: { readonly workspace: EditorWorkspace }) {
  const { compileSeconds, historyDays, trackChanges } = workspace.access.benefits;
  return <dl className="quire-benefits__limits" aria-label="Project limits">
    <div><dt>Compile time</dt><dd>{compileSeconds} {compileSeconds === 1 ? "second" : "seconds"}</dd></div>
    <div><dt>History</dt><dd>{historyDays === null ? "Unlimited" : `${historyDays} ${historyDays === 1 ? "day" : "days"}`}</dd></div>
    <div><dt>Tracked proposals</dt><dd>{trackChanges ? "Allowed" : "Not available"}</dd></div>
  </dl>;
}

export function AccessRoleSummary({ workspace }: { readonly workspace: EditorWorkspace }) {
  const { role, effectiveRole, capacityLimited } = workspace.access;
  return <>
    {(role === "editor" || role !== effectiveRole || capacityLimited) && <p className="quire-review__fine">Assigned role: {role}. Effective role: {effectiveRole}.
      {capacityLimited && " Ask the owner to select you for writable access."}</p>}
    <ProjectLimits workspace={workspace} />
  </>;
}

export function WritableMembers({ props, access, version, reload }: {
  readonly props: ReviewPanelProps;
  readonly access: Access;
  readonly version: number;
  readonly reload: () => Promise<void>;
}) {
  const { client, workspace } = props;
  const [selected, setSelected] = useState<readonly Id[] | null>(access.writableSelection.memberIds);
  const [draftAccess, setDraftAccess] = useState(access);
  const [draftVersion, setDraftVersion] = useState(version);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failedVersion, setFailedVersion] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const signature = JSON.stringify([access.writableSelection, access.members.map(member =>
    [member.memberId, member.role, member.effectiveRole, member.capacityLimited])]);
  const capacity = access.writableSelection.capacity;
  const stale = failedVersion || draftVersion !== version || JSON.stringify([
    draftAccess.writableSelection, draftAccess.members.map(member =>
      [member.memberId, member.role, member.effectiveRole, member.capacityLimited]),
  ]) !== signature;

  useEffect(() => {
    if (dirty) return;
    setSelected(access.writableSelection.memberIds);
    setDraftAccess(access); setDraftVersion(version);
  }, [access, version, dirty]);

  if (workspace.access.role !== "owner" || !workspace.access.capabilities.manageAccess) return null;
  const candidates = access.members.filter(member => member.memberId !== null
    && (member.role === "editor" || member.role === "reviewer"));
  const count = selected === null ? candidates.length : selected.length;
  const overCapacity = capacity !== null && count > capacity;

  async function reloadCurrent() {
    setError(""); setSuccess(""); setDirty(false); setFailedVersion(false);
    setSelected(access.writableSelection.memberIds); setDraftAccess(access); setDraftVersion(version);
    try { await reload(); }
    catch (failure) { setError(errorMessage(failure)); }
  }
  async function save() {
    setBusy(true); setError(""); setSuccess("");
    try {
      const response = await client.call(endpoints.accessWritableMembersPut, {
        params: { p: workspace.scope.projectId }, query: {},
        body: { memberIds: selected === null ? null : [...selected], expectedVersion: draftVersion },
        headers: workspace.requestHeaders,
      });
      if ("error" in response) {
        setError(`${response.error.code}: ${response.error.message}`);
        setFailedVersion(response.error.code === "STALE_VERSION");
      } else {
        setDirty(false); await reload();
        setSuccess("Writable selection saved.");
      }
    } catch (failure) { setError(errorMessage(failure)); }
    finally { setBusy(false); }
  }
  return <section className="quire-benefits" aria-labelledby="writable-members-title"
    data-writable-version={version} data-selection-required={access.writableSelection.selectionRequired}>
    <header className="quire-benefits__header"><h3 id="writable-members-title">Writable collaborators</h3>
      <span className="quire-benefits__count">{access.writableSelection.effectiveCount} effective · {capacity === null ? "Unlimited capacity" : `${capacity} writable ${capacity === 1 ? "place" : "places"}`}</span></header>
    <ProjectLimits workspace={workspace} />
    {access.writableSelection.selectionRequired && <PanelMessage tone="error">
      Selection required. Editors and reviewers can only view until you choose who can write.
    </PanelMessage>}
    <form className="quire-benefits__form" data-automatic={selected === null && !dirty && !stale && candidates.length > 0} onSubmit={event => { event.preventDefault(); void save(); }}>
      <label className="quire-benefits__mode">Selection mode<select value={selected === null ? "automatic" : "explicit"} disabled={busy || stale}
        onChange={event => {
          setSelected(event.currentTarget.value === "automatic" ? null : candidates.flatMap(member =>
            member.memberId === null ? [] : [member.memberId]));
          setDirty(true); setSuccess("");
        }}>
        <option value="automatic">Automatic (all assigned)</option>
        <option value="explicit">Choose collaborators</option>
      </select></label>
      {selected !== null && <p className="quire-benefits__hint">Unselected collaborators keep their role and history but can only view.</p>}
      {selected !== null && <ul className="quire-benefits__members">
        {candidates.map(member => {
          const id = member.memberId;
          const candidate = id !== null && (member.role === "editor" || member.role === "reviewer");
          return <li key={member.user.id} data-benefit-member={member.user.id}>
            <label className="quire-benefits__member">
              <input type="checkbox" aria-label={`Writable access for ${member.user.name}`}
                checked={candidate && (selected === null || selected.includes(id))}
                disabled={!candidate || selected === null || busy || stale}
                onChange={event => {
                  if (id === null || selected === null) return;
                  setSelected(event.currentTarget.checked ? [...selected, id] : selected.filter(value => value !== id));
                  setDirty(true); setSuccess("");
                }} />
              <span className="quire-review__avatar" aria-hidden="true">{initials(member.user.name)}</span>
              <span><strong>{member.user.name}</strong><span>Assigned: {member.role} · Effective: {member.effectiveRole}</span>
                {member.capacityLimited && <span>View only for now.</span>}
              </span>
            </label>
          </li>;
        })}
      </ul>}
      {candidates.length === 0 && <p className="quire-benefits__empty">Invite an editor or reviewer to manage their access here.</p>}
      {stale && <PanelMessage tone="error">Access changed while this selection was open. Reload access and review current roles and capacity before saving again.</PanelMessage>}
      <div className="quire-benefits__actions">
        {selected !== null && <span className="quire-benefits__selected" data-over={overCapacity || undefined}>{count} selected{capacity === null ? "" : ` of ${capacity} ${capacity === 1 ? "place" : "places"}`}.
          {overCapacity ? " Choose fewer collaborators to fit the limit." : ""}</span>}
        <Button size="small" variant="ghost" disabled={busy} onClick={() => void reloadCurrent()}>Reload access</Button>
        {(dirty || selected !== null) && <Button size="small" type="submit" busy={busy} disabled={!dirty || overCapacity || stale}>Save writable selection</Button>}
      </div>
    </form>
    {error && <PanelMessage tone="error">{error}</PanelMessage>}
    {success && <PanelMessage tone="success">{success}</PanelMessage>}
  </section>;
}
