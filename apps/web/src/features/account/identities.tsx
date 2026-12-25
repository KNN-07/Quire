import { useEffect, useState } from "react";
import { endpoints } from "@quire/contracts";
import type { LinkedIdentity } from "@quire/contracts";
import { Button } from "../../ui";
import { capabilityLabel, listInput, Notice, Requirement, unwrap, useAction } from "./shared";
import type { SettingsProps } from "./settings";
import { useAuthOptions } from "./auth-options";

export function LinkedIdentities(props: SettingsProps) {
  const [identities, setIdentities] = useState<readonly LinkedIdentity[] | null>(null);
  const version = props.userVersion;
  const [error, setError] = useState("");
  const action = useAction();
  const availability = useAuthOptions(props.client);
  async function load(signal?: AbortSignal) {
    const response = await props.client.call(endpoints.identitiesList, listInput, signal);
    setIdentities(unwrap(response).items); setError("");
  }
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal).catch((cause: unknown) => {
      if (controller.signal.aborted) return;
      if (cause instanceof Error) setError(cause.message); else throw cause;
    });
    return () => controller.abort();
  }, [props.client]);
  // The operator-only federation test cannot be linked from here, so it is not offered.
  const providers = availability.options?.providers.filter(provider => provider.id !== "federation-test" || provider.capability.enabled) ?? [];
  return <div className="account-stack account-identities">
    <h3>Linked identities</h3>
    {error ? <><Notice error={error} message="" /><Button onClick={() => { void action.run(async () => { await load(); }); }}>Reload linked identities</Button></> : identities === null ? <p role="status">Loading linked identities…</p> : identities.length === 0 ? <p className="account-muted">No linked identities.</p> : <ul className="account-list">{identities.map(identity => <li key={identity.id}>
      <div className="account-row"><span><strong>{identity.issuer}</strong><small>{identity.subject} · Linked {new Date(identity.createdAt).toLocaleDateString()}</small></span>
        <Button disabled={version === null} busy={action.busy} onClick={() => { void action.run(async () => {
          if (version === null) return;
          unwrap(await props.client.call(endpoints.identityUnlink, { params: { id: identity.id }, query: {}, body: { expectedVersion: version } }));
          location.assign("/sign-in");
        }); }} aria-label={`Unlink ${identity.issuer}`}>Unlink</Button>
      </div>
    </li>)}</ul>}
    {availability.error && <Notice error={availability.error} message="" />}
    {!availability.options && !availability.error && <p role="status">Loading provider availability…</p>}
    {providers.length > 0 && <ul className="account-list">{providers.map(provider => <li key={provider.id} className="account-row">
      <span><strong>{provider.label}</strong>{!provider.capability.enabled && <small>{capabilityLabel(provider.capability.state)}</small>}
        {!provider.capability.enabled && provider.capability.reason && <Requirement reason={provider.capability.reason} summary="Setup requirements" />}</span>
      <Button disabled={!provider.capability.enabled || version === null} busy={action.busy} onClick={() => { void action.run(async () => {
        if (version === null) return;
        const response = await props.client.callWithMetadata(endpoints.identityLink, { params: { provider: provider.id }, query: {}, body: { expectedVersion: version } });
        unwrap(response.result);
        const redirect = response.metadata.headers["location"];
        if (!redirect) throw new Error("Identity provider authorization redirect was not returned.");
        location.assign(redirect);
      }); }}>Link {provider.label}</Button>
    </li>)}</ul>}
    {availability.options?.passwordEnabled ? <p><a href="/reset-password">Reset your password</a></p> : availability.options && <p>Password sign-in is disabled by this server.</p>}
    <Notice {...action} />
  </div>;
}
