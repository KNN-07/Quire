import { useEffect } from "react";
import { BrandMark } from "../../ui";
import { Landing } from "./landing";
import { Pricing } from "./pricing";
import { SelfHosting } from "./self-hosting";
import { Institution } from "./institution";
import type { MarketingPageProps } from "./types";
import "./marketing.css";
import "../../../../../site/landing.css";

export type { MarketingPageProps } from "./types";

export function MarketingPage(props: MarketingPageProps) {
  const path = props.path.split(/[?#]/)[0] ?? "/";
  const content = path === "/pricing" ? <Pricing {...props} /> :
    path === "/self-hosting" ? <SelfHosting {...props} /> :
    path.startsWith("/institutions") ? <Institution key={path} {...props} /> :
    path === "/terms" || path === "/privacy" || path === "/security" ? <PolicyPage path={path} /> :
    <Landing signedIn={props.signedIn === true} />;
  // On phones the section links scroll sideways; keep the current page's link visible.
  useEffect(() => {
    const nav = document.querySelector(".qm-nav nav"), link = nav?.querySelector("[aria-current]");
    if (!nav || !link) return;
    const overflow = link.getBoundingClientRect().right - nav.getBoundingClientRect().right;
    if (overflow > 0) nav.scrollLeft += overflow + 20;
  }, [path]);
  // Institution pages title themselves once the organization name is known.
  useEffect(() => { if (!path.startsWith("/institutions")) document.title = `${pageTitles[path] ?? "LaTeX editor for research teams"} · Quire`; }, [path]);
  return <div className="qm">
    <a className="qm-skip" href="#main">Skip to content</a>
    <header className="qm-header"><div className="qm-nav">
      <a href="/" aria-label="Quire home"><BrandMark /></a>
      <nav aria-label="Main">
        <a href="/#views">Features</a><a href="/#git">Git</a><a href="/#ai">AI assistant</a>
        <a href="/#teams">For organizations</a>
        <a href="/self-hosting" aria-current={path === "/self-hosting" ? "page" : undefined}>Self-hosting</a>
        <a href="/pricing" aria-current={path === "/pricing" ? "page" : undefined}>Pricing</a>
        <a href="/self-hosting#install">Docs</a>
      </nav>
      <div className="qm-session" data-pending={props.signedIn === undefined || undefined}>
        {props.signedIn ? <a href="/settings/profile">Account</a> : <a href="/sign-in">Sign in</a>}
        {path === "/self-hosting" ? <a className="qm-link-button qm-primary" href="#install">Install</a> :
          props.signedIn ? <a className="qm-link-button qm-primary" href="/projects">Open projects</a> :
            <a className="qm-link-button qm-primary" href="/sign-up">Get started</a>}
      </div>
    </div></header>
    <main id="main" tabIndex={-1}>{content}</main>
    <footer className="qm-footer"><div className="qm-wrap"><BrandMark />
      <a href="/self-hosting#install">Docs</a><a href="/api/health">Status</a>
      <a href="/security" aria-current={path === "/security" ? "page" : undefined}>Security</a>
      <a href="/terms" aria-current={path === "/terms" ? "page" : undefined}>Terms</a>
      <a href="/privacy" aria-current={path === "/privacy" ? "page" : undefined}>Privacy</a>
    </div></footer>
  </div>;
}

const pageTitles: Readonly<Record<string, string>> = {
  "/pricing": "Pricing", "/self-hosting": "Self-hosting", "/terms": "Terms", "/privacy": "Privacy", "/security": "Security",
};

function PolicyPage({ path }: { readonly path: string }) {
  return <section className="qm-wrap qm-section qm-prose">
    <h1>{path === "/terms" ? "Terms" : path === "/privacy" ? "Privacy" : "Security"}</h1>
    {path === "/privacy" ? <>
      <p>Quire stores your projects on the server. Your operator chooses where to store the data, how long to keep it and which external services to connect. Ask them for the privacy policy and processor list for this installation.</p>
      <h2>Sign-in and browser storage</h2>
      <p>Signing in sets an HttpOnly session cookie with a seven-day expiry. Server-side expiry and revocation can end access earlier.
        The cookie uses SameSite=Lax and is marked Secure when the installation uses HTTPS.</p>
      <p>This browser can remember editor layout, Python configuration, Dropbox selections and operation IDs.
        A public billing-plan selection expires after 24 hours and is removed when next read.
        Onboarding screen hints and AI run IDs use session storage.</p>
      <p>Track Changes recovery stores private draft text in this browser&apos;s session storage.
        Signing out does not clear all browser storage, and browser session restoration may retain it.
        Clearing site data can discard unsubmitted drafts. Projects on the server and copies held by providers stay intact.</p>
      <h2>Analytics and extensions</h2>
      <p>Quire includes no advertising or website analytics. Ask your operator whether proxy logs or extensions collect additional data.</p>
      <p>Browser Python is opt-in. Only selected inputs are copied to its worker, and scripts run without network access.</p>
      <h2>External providers</h2>
      <p>Configured identity, AI, mail, Git, reference, Dropbox, billing and publisher services have their own processing terms.
        Connecting a service or sending content can disclose data to that provider. Configuration does not establish its retention,
        training policy or processing location.</p>
      <p>You must agree to the current terms before sending an AI request. Quire turns off AI request logging by default.
        Existing conversations, account security records and audit logs remain available.</p>
      <h2>Export and deletion</h2>
      <p>Your account export contains account metadata. Export project source and history separately.
        Session secrets, passwords and provider credentials are excluded from the account export.
        Account deletion and managed-account recovery have their own ownership and authorization requirements.</p>
      <p>Ask your operator for the applicable retention periods, processor list and a contact for access or deletion requests.</p>
    </> : <p>{path === "/terms" ? "Your administrator runs this installation. Contact them for the terms of use, pricing and support agreements that apply to your account." :
      "The local profile stores data in SQLite and files on the server. Quire compiles documents only in an isolated worker. Your operator manages server security, TLS, backups and credentials for external services."}</p>
    }
    <a href="/self-hosting#support">Contact your operator</a>
  </section>;
}
