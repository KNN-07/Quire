import { useEffect, useState } from "react";
import { endpoints } from "@quire/contracts";
import type { Organization, ResponseOf } from "@quire/contracts";
import { Button, Field, Spinner } from "../../ui";
import type { MarketingPageProps } from "./types";
import { InstitutionTemplates } from "../projects/InstitutionTemplates";
import { authPath } from "../account/onboarding-return";

type Eligibility = ResponseOf<typeof endpoints.institutionEligibility>;
type EligibilityCheck =
  | { readonly kind: "idle" | "loading" }
  | { readonly kind: "ready"; readonly data: Eligibility }
  | { readonly kind: "failed"; readonly message: string };

function institutionSlug(path: string) {
  const segment = path.split(/[?#]/)[0]?.split("/")[2] ?? "";
  try { return decodeURIComponent(segment); }
  catch { return segment; }
}

export function Institution({ client, path, navigate, onSessionChange, signedIn }: MarketingPageProps) {
  const slug = institutionSlug(path);
  const [institution, setInstitution] = useState<Organization | null>(null);
  const [error, setError] = useState("");
  const [receipt, setReceipt] = useState("");
  const [busy, setBusy] = useState(false);
  const [check, setCheck] = useState<EligibilityCheck>({ kind: "idle" });
  const [attempt, setAttempt] = useState(0);
  const [lookup, setLookup] = useState(0);
  useEffect(() => {
    if (!slug) return undefined;
    const abort = new AbortController();
    void client.call(endpoints.institutionGet, { params: { slug }, query: {}, body: undefined, headers: {} }, abort.signal).then(result => {
      if (!abort.signal.aborted) {
        if ("error" in result) setError(`${result.error.code}: ${result.error.message}`);
        else setInstitution(result.data);
      }
    }).catch((reason: unknown) => { if (!abort.signal.aborted && reason instanceof Error) setError(reason.message); });
    return () => abort.abort();
  }, [client, slug, lookup]);
  useEffect(() => {
    setCheck({ kind: "idle" });
    if (!slug || signedIn !== true) return undefined;
    setCheck({ kind: "loading" });
    const abort = new AbortController();
    void client.call(endpoints.institutionEligibility, { params: { slug }, query: {}, body: undefined }, abort.signal).then(result => {
      if (abort.signal.aborted) return;
      setCheck("error" in result ? { kind: "failed", message: `${result.error.code}: ${result.error.message}` } : { kind: "ready", data: result.data });
    }).catch((reason: unknown) => {
      if (!abort.signal.aborted) setCheck({ kind: "failed", message: reason instanceof Error ? reason.message : "Eligibility check failed" });
    });
    return () => abort.abort();
  }, [client, slug, signedIn, lookup, attempt]);
  useEffect(() => { document.title = `${slug ? institution?.name ?? "Institution" : "Institutions"} · Quire`; }, [slug, institution?.name]);
  async function enroll() {
    setBusy(true); setError("");
    try {
      const result = await client.call(endpoints.institutionEnroll, { params: { slug }, query: {}, body: {}, headers: { "idempotency-key": crypto.randomUUID() } });
      if ("error" in result) setError(`${result.error.code}: ${result.error.message}`);
      else { setReceipt(result.requestId); await onSessionChange(); }
      // Eligibility may have changed on the server either way; show its current answer.
      setAttempt(value => value + 1);
    } catch (reason: unknown) {
      if (reason instanceof Error) setError(reason.message);
      else throw reason;
    } finally { setBusy(false); }
  }
  const returnTo = `/institutions/${encodeURIComponent(slug)}`;
  const eligibility = check.kind === "ready" ? check.data : null;
  const domains = institution?.domains ?? [];
  return <section className="qm-wrap qm-section qm-split qm-institution"><div><h1>{institution?.name ?? "Your institution"}</h1><p className="qm-lead">Enter the slug from your institution's Quire link. To join, sign in with a verified institutional email address.</p></div>
    <div><form className="qm-institution-search" onSubmit={event => {
      event.preventDefault();
      const value = new FormData(event.currentTarget).get("slug");
      if (typeof value !== "string" || !value.trim()) return;
      if (value.trim() !== slug) navigate(`/institutions/${encodeURIComponent(value.trim())}`);
      else {
        setError("");
        setInstitution(null);
        setLookup(previous => previous + 1);
      }
    }}>
      <Field label="Institution slug" name="slug" required pattern=".*\S.*" defaultValue={slug} placeholder="e.g. research-lab" autoCapitalize="none" spellCheck={false} /><Button type="submit">Find institution</Button>
    </form>
    {slug && !institution && !error && <Spinner label="Loading institution" />}
    {error && <p role="alert" className="qm-error">{error}</p>}
    {institution && <article className="qm-card"><h2>Join {institution.name}</h2>
      {domains.length > 0 && <>
        <p>Eligible email domains: <strong>{domains.join(", ")}</strong></p>
        <p>Quire checks the verified addresses on your account when you join or reconfirm. It does not send a new verification email or contact your identity provider.</p>
      </>}
      {signedIn === false && (domains.length ? <>
        <p>Sign in to check your eligibility. You will return here to finish joining.</p>
        <div className="qm-actions qm-institution-actions">
          <a className="qm-link-button qm-primary" href={authPath("/sign-in", returnTo)}>Sign in to join</a>
          <a className="qm-link-button" href={authPath("/sign-up", returnTo)}>Create an account</a>
        </div>
      </> : <p>Ask your institution to publish an email domain before you join.</p>)}
      {signedIn === true && check.kind === "loading" && <Spinner label="Checking your eligibility" />}
      {signedIn === true && check.kind === "failed" && <>
        <p role="alert" className="qm-error">Could not check your eligibility. {check.message}</p>
        <Button onClick={() => setAttempt(value => value + 1)}>Check eligibility again</Button>
      </>}
      {eligibility && <div aria-label="Your institution eligibility">
        <p>{eligibility.state === "expired" ? "Reconfirmation overdue. Your eligibility has expired. Quire removes unlicensed memberships at the next scheduled check."
          : eligibility.state === "ineligible" ? domains.length
            ? "Your currently verified emails do not match this institution's configured domains."
            : "This institution has not published any enrollment domains, so no account can join it yet."
            : eligibility.state === "current" ? "Institution eligibility is current." : "You have not enrolled in this institution."}</p>
        {eligibility.state === "ineligible" && <p>{domains.length
          ? <>To join, add and verify an email at {domains.join(" or ")} in <a href="/settings/profile">your account settings</a>, then check again.</>
          : "Ask your Quire operator or institution administrator to publish an enrollment domain."}</p>}
        {eligibility.expiresAt && <p>Reconfirm by <time dateTime={eligibility.expiresAt}>{new Date(eligibility.expiresAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</time></p>}
        {eligibility.state !== "ineligible" && <p>{eligibility.reconfirmationDays === null ? "Your institution has not set a reconfirmation date."
          : `Your next reconfirmation renews eligibility for ${eligibility.reconfirmationDays} days.`}</p>}
        <p>Your account, projects and other sign-in methods stay with you. Separate licenses and administrator permissions are unaffected.</p>
      </div>}
      {receipt && <><p role="status">Enrollment accepted. Receipt: <code>{receipt}</code></p><a href="/projects">Open your projects</a></>}
      {eligibility && (eligibility.state === "ineligible"
        ? domains.length > 0 && <Button onClick={() => setAttempt(value => value + 1)}>Check eligibility again</Button>
        : <Button variant="primary" busy={busy} onClick={() => void enroll()}>{eligibility.checkedAt ? "Reconfirm institution eligibility" : "Join institution"}</Button>)}
    </article>}
    {institution && <InstitutionTemplates key={institution.id} client={client} organizationId={institution.id} navigate={navigate} />}
    <p>{signedIn === false && !institution && <><a href={authPath("/sign-in", slug ? returnTo : null)}>Sign in</a> · </>}<a href="/self-hosting#support">Ask your operator for your institution identifier</a></p></div>
  </section>;
}
