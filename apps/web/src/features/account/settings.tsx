import { useCallback, useEffect, useState } from "react";
import type { MouseEvent } from "react";
import { endpoints } from "@quire/contracts";
import type { ResponseOf } from "@quire/contracts";
import { AppHeader, Button, Icon } from "../../ui";
import { Notice, Panel, readInput, unwrap } from "./shared";
import type { AccountPageProps } from "./shared";
import { Profile } from "./profile";
import { PreferenceForm } from "./preferences";
import { Security } from "./security";
import { GitSettings } from "./git";
import { McpCredentials } from "./mcp-credentials";
import { Notifications } from "./notifications";
import { Billing } from "./billing";
import { Organizations } from "./organizations";
import { AccountMenu } from "../projects/AccountMenu";
import "./settings.css";

export type SettingsProps = AccountPageProps & {
  readonly account: ResponseOf<typeof endpoints.me>;
  readonly userVersion: number | null;
  readonly refresh: () => Promise<void>;
};
const tabs = [["profile", "Profile", "user"], ["security", "Sign-in & SSO", "lock"], ["editor", "Editor", "code"], ["ai", "AI assistant", "sparkle"], ["git", "Git & integrations", "branch"], ["mcp", "MCP credentials", "key"], ["notifications", "Notifications", "bell"], ["billing", "Billing", "card"], ["organizations", "Organizations", "building"]] as const;
export function Settings(props: AccountPageProps) {
  const [account, setAccount] = useState<ResponseOf<typeof endpoints.me> | null>(null);
  const [version, setVersion] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const load = useCallback(async (signal?: AbortSignal) => {
    const result = await props.client.callWithMetadata(endpoints.me, readInput, signal);
    setAccount(unwrap(result.result)); setVersion(result.metadata.expectedVersion);
  }, [props.client]);
  const refresh = useCallback(async () => { await load(); }, [load]);
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal).catch((cause: unknown) => {
      if (controller.signal.aborted) return;
      if (cause instanceof Error) setError(cause.message); else throw cause;
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [load]);
  const requestedTab = new URL(props.path, location.origin).pathname.split("/")[2] || "profile";
  const tab = requestedTab === "notif" ? "notifications" : requestedTab === "identities" ? "security" : requestedTab;
  const tabLabel = tabs.find(([id]) => id === tab)?.[1];
  useEffect(() => { document.title = `${tabLabel ? `${tabLabel} · ` : ""}Settings · Quire`; }, [tabLabel]);
  const [avatarFailed, setAvatarFailed] = useState(false);
  const settingsProps = account ? { ...props, account, userVersion: version, refresh } : null;
  function followLink(event: MouseEvent<HTMLAnchorElement>) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    event.preventDefault();
    props.navigate(event.currentTarget.pathname);
  }
  return <>
    <AppHeader className="account-header" actions={account && <AccountMenu client={props.client} navigate={props.navigate} onSessionChange={props.onSessionChange}
      name={account.user.name} email={account.user.primaryEmail} operator={account.capabilities["serverAdministration"]?.enabled === true}>
      {account.user.avatarBlob && !avatarFailed
        ? <img key={account.user.avatarBlob} className="p-account-avatar" width={32} height={32} alt="" src={props.client.url(endpoints.avatarGet, { params: {}, query: {}, body: undefined }).href} onError={() => setAvatarFailed(true)} />
        : <span className="p-account-avatar" aria-hidden="true">{account.user.name.trim().split(/\s+/u).slice(0, 2).map(part => Array.from(part)[0] ?? "").join("").toLocaleUpperCase()}</span>}
    </AccountMenu>}>
      <a href="/projects" className="account-back" onClick={followLink}><Icon name="arrowLeft" size={14} />Back to projects</a></AppHeader>
    <div className="account-shell">
      <nav className="account-nav" aria-label="Settings sections"><h1>Settings</h1>{tabs.map(([id, label, icon]) => <a key={id} href={`/settings/${id}`} aria-current={tab === id ? "page" : undefined} onClick={followLink}><Icon name={icon} />{label}</a>)}</nav>
      <main key={tab} className="account-main account-stack">
        {loading && <p role="status">Loading account settings…</p>}
        {error && <><Notice error={error} message="" /><Button onClick={() => {
          setError(""); setLoading(true);
          void refresh().catch((cause: unknown) => { if (cause instanceof Error) setError(cause.message); else throw cause; }).finally(() => setLoading(false));
        }}>Retry loading account</Button></>}
        {settingsProps && (tab === "profile" ? <Profile {...settingsProps} /> : tab === "editor" || tab === "ai" ? <PreferenceForm {...settingsProps} tab={tab} /> : tab === "security" ? <Security {...settingsProps} /> : tab === "git" ? <GitSettings {...settingsProps} /> : tab === "mcp" ? <McpCredentials key={settingsProps.account.user.id} client={props.client} /> : tab === "notifications" ? <Notifications {...settingsProps} /> : tab === "billing" ? <Billing {...settingsProps} /> : tab === "organizations" ? <Organizations {...settingsProps} /> : <Panel title="Settings section not found"><p><a href="/settings/profile">Open profile settings</a></p></Panel>)}
      </main>
    </div>
  </>;
}
