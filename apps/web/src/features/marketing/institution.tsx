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

export function Institution({ client, path, navigate, onSessionChange, signedIn }: MarketingPageProps) {
  const slug = decodeURIComponent(path.split(/[?#]/)[0]?.split("/")[2] ?? "");
  const [institution, setInstitution] = useState<Organization | null>(null);
  const [error, setError] = useState("");
  const [receipt, setReceipt] = useState("");
  const [busy, setBusy] = useState(false);
  const [check, setCheck] = useState<EligibilityCheck>({ kind: "idle" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    setInstitution(null); setError(""); setReceipt("");
    if (!slug) return undefined;
    const abort = new AbortController();
    void client.call(endpoints.institutionGet, { params: { slug }, query: {}, body: undefined, headers: {} }, abort.signal).then(result => {
      if (!abort.signal.aborted) {
        if ("error" in result) setError(`${result.error.code}: ${result.error.message}`);
        else setInstitution(result.data);
      }
    }).catch((reason: unknown) => { if (!abort.signal.aborted && reason instanceof Error) setError(reason.message); });
    return () => abort.abort();
  }, [client, slug]);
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
  }, [client, slug, signedIn, attempt]);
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
  return <section className="qm-wrap qm-section qm-institution"><h1>{institution?.name ?? "Your institution"}</h1><p className="qm-lead">Find your institution's Quire workspace. Enrollment requires a signed-in account and the institution's verified identity policy.</p>
    <form className="qm-institution-search" onSubmit={event => { event.preventDefault(); const value = new FormData(event.currentTarget).get("slug"); if (typeof value === "string") navigate(`/institutions/${encodeURIComponent(value.trim())}`); }}>
      <Field key={slug} label="Institution slug" name="slug" required defaultValue={slug} placeholder="Institution identifier" /><Button type="submit">Find institution</Button>
    </form>
    {slug && !institution && !error && <Spinner label="Loading institution" />}
    {error && <p role="alert" className="qm-error">{error}</p>}
    {institution && <article className="qm-card"><h2>Join {institution.name}</h2><p>Configured enrollment domains: {domains.join(", ") || "No enrollment domains published"}</p>
      <p>Enrollment and reconfirmation check your currently stored verified email against these domains. This is not new proof of email ownership or a live identity provider check.</p>
      {signedIn === false && <>
        <p>Sign in with an account that has a verified email at {domains.length ? domains.join(" or ") : "an enrollment domain this institution publishes"}, then return here to join.</p>
        <div className="qm-actions qm-institution-actions">
          <a className="qm-link-button qm-primary" href={authPath("/sign-in", returnTo)}>Sign in to join</a>
          <a className="qm-link-button" href={authPath("/sign-up", returnTo)}>Create an account</a>
        </div>
      </>}
      {signedIn === true && check.kind === "loading" && <Spinner label="Checking your eligibility" />}
      {signedIn === true && check.kind === "failed" && <>
        <p role="alert" className="qm-error">Could not check your eligibility. {check.message}</p>
        <Button onClick={() => setAttempt(value => value + 1)}>Check eligibility again</Button>
      </>}
      {eligibility && <div aria-label="Your institution eligibility">
        <p>{eligibility.state === "expired" ? "Reconfirmation overdue. Eligibility expired; ordinary unlicensed membership is removed on the next scheduler pass."
          : eligibility.state === "ineligible" ? domains.length
            ? "Your currently verified emails do not match this institution's configured domains."
            : "This institution has not published any enrollment domains, so no account can join it yet."
            : eligibility.state === "current" ? "Institution eligibility is current." : "You have not enrolled in this institution."}</p>
        {eligibility.state === "ineligible" && <p>{domains.length
          ? <>To join, add and verify an email at {domains.join(" or ")} in <a href="/settings/profile">your account settings</a>, then check again.</>
          : "Ask your Quire operator or institution administrator to publish an enrollment domain."}</p>}
        {eligibility.expiresAt && <p>Reconfirmation due: <time dateTime={eligibility.expiresAt}>{eligibility.expiresAt}</time></p>}
        {eligibility.state !== "ineligible" && <p>{eligibility.reconfirmationDays === null ? "No period is configured for your next reconfirmation."
          : `Your next reconfirmation renews eligibility for ${eligibility.reconfirmationDays} days.`}</p>}
        <p>Your account, projects and alternative sign-in methods remain yours. Explicit licensed and administrative grants are independent.</p>
      </div>}
      {receipt && <><p role="status">Enrollment accepted. Receipt: <code>{receipt}</code></p><a href="/projects">Open your projects</a></>}
      {eligibility && (eligibility.state === "ineligible"
        ? domains.length > 0 && <Button onClick={() => setAttempt(value => value + 1)}>Check eligibility again</Button>
        : <Button variant="primary" busy={busy} onClick={() => void enroll()}>{eligibility.checkedAt ? "Reconfirm institution eligibility" : "Join institution"}</Button>)}
    </article>}
    {institution && <InstitutionTemplates key={institution.id} client={client} organizationId={institution.id} navigate={navigate} />}
    <p>{signedIn === false && !institution && <><a href={authPath("/sign-in", slug ? returnTo : null)}>Sign in</a> · </>}<a href="/self-hosting#support">Ask your operator for your institution identifier</a></p>
  </section>;
}
