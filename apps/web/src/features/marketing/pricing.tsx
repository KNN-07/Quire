import { useEffect, useState } from "react";
import { endpoints } from "@quire/contracts";
import type { ResponseOf } from "@quire/contracts";
import { Button, Spinner } from "../../ui";
import type { MarketingPageProps } from "./types";
import { billingPlanPath } from "./pricing-selection";
import { pricingComparison } from "./pricing-comparison";

export function Pricing({ client, navigate }: MarketingPageProps) {
  const [catalog, setCatalog] = useState<ResponseOf<typeof endpoints.billingCatalog> | null>(null);
  const [error, setError] = useState("");
  const [period, setPeriod] = useState<"month" | "year">("year");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    void client.call(endpoints.billingCatalog, { params: {}, query: {}, body: undefined, headers: {} }, abort.signal).then(result => {
      if (!abort.signal.aborted) {
        if ("error" in result) setError(`${result.error.code}: ${result.error.message}`);
        else {
          const { plans } = result.data;
          if (plans.length && !plans.some(plan => plan.period === "year")) setPeriod("month");
          setCatalog(result.data); setError("");
        }
      }
    }).catch((reason: unknown) => {
      if (!abort.signal.aborted && reason instanceof Error) setError(reason.message);
    });
    return () => abort.abort();
  }, [client, attempt]);
  return <>
    <section className="qm-wrap qm-hero qm-pricing-hero"><h1>Pricing</h1><p>Quire is free to self-host. Your operator sets the prices and billing periods for hosted plans.</p>{catalog?.configured && catalog.plans.length > 0 && <div className="qm-period" role="group" aria-label="Billing period"><Button aria-pressed={period === "month"} onClick={() => setPeriod("month")}>Monthly</Button><Button aria-pressed={period === "year"} onClick={() => setPeriod("year")}>Annually</Button></div>}</section>
    <section className="qm-plans" aria-label="Plans"><div className="qm-grid qm-plan-grid">
      <article className="qm-card">
        <h2>Local edition</h2>
        <p className="qm-price">Unbilled</p>
        <p>Run Quire on your own server without a license key.</p>
        <ul><li>Local SQLite and disk storage</li><li>A Git repository for each project</li><li>Project and account policies you control</li><li>Optional external services</li></ul>
        <a className="qm-link-button qm-primary" href="/self-hosting#install">Use local edition</a>
      </article>
      {!catalog && !error && <div className="qm-card"><Spinner label="Loading operator pricing" /></div>}
      {error && <div className="qm-card"><h2>Operator pricing unavailable</h2><p role="alert">{error}</p><Button onClick={() => { setError(""); setAttempt(value => value + 1); }}>Retry pricing</Button></div>}
      {catalog && (!catalog.configured || !catalog.plans.length) && <article className="qm-card"><h2>Hosted plans</h2><p className="qm-price">Not configured</p><p>Your operator has not published any hosted plans for this installation.</p><a className="qm-link-button" href="/self-hosting#support">Contact the operator</a></article>}
      {catalog?.configured && catalog.plans.filter(plan => plan.period === period).map(plan => {
        const target = billingPlanPath(plan);
        const signIn = `/sign-in?${new URLSearchParams({ returnTo: target })}`;
        return <article className="qm-card" key={plan.id}><h2>{plan.name}</h2><p className="qm-price">{new Intl.NumberFormat(undefined, { style: "currency", currency: plan.currency }).format(plan.amountMinor / 100)}</p><p>Per {plan.period} · {plan.currency}</p><p className="qm-note">Billed to your organization. Ask your operator about taxes.</p><a className="qm-link-button" href={signIn} onClick={event => {
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          void client.call(endpoints.me, { params: {}, query: {}, body: undefined, headers: {} }).then(result => navigate("error" in result ? signIn : target)).catch(() => navigate(signIn));
        }}>Choose {plan.name}</a></article>;
      })}
      {catalog?.configured && catalog.plans.length > 0 && !catalog.plans.some(plan => plan.period === period) && <article className="qm-card"><h2>No {period === "year" ? "annual" : "monthly"} plans</h2><p>Choose the other billing period to see available plans.</p></article>}
      <article className="qm-card qm-tonal"><h2>Organizations</h2><p className="qm-price">Institutional access</p><p>Check whether you can join through your institution using a verified email address.</p><a href="/self-hosting#support">Ask about support</a><a className="qm-link-button" href="/institutions">Find your institution</a></article>
    </div></section>
    <section className="qm-wrap qm-section"><h2>Self-hosted features</h2><p className="qm-lead">See what you can use locally and which tools need a provider or administrator.</p>
      <div className="qm-comparison">{pricingComparison.map(group => <section className="qm-comparison-group" key={group.name} aria-label={group.name}><h3>{group.name}</h3><div className="qm-table-wrap"><table><caption className="qm-comparison-caption">{group.name} comparison</caption><colgroup><col className="qm-col-feature" /><col /></colgroup><thead><tr><th scope="col">Feature</th><th scope="col">Local edition</th></tr></thead><tbody>{group.rows.map(([topic, local]) => <tr key={topic}><th scope="row">{topic}</th><td>{local}</td></tr>)}</tbody></table></div></section>)}</div>
    </section>
    <section className="qm-band"><div className="qm-wrap qm-section qm-faq">
      <h2>Billing questions</h2>
      <div>
      <details open><summary>Do my collaborators need a paid plan?</summary><p>No paid plan is required for the local edition. Your operator controls account registration and sharing.</p></details>
      <details><summary>Does the AI assistant cost extra?</summary><p>Your operator chooses the models and sets usage limits. The model provider may charge separately.</p></details>
      <details><summary>Is there a student discount?</summary><p>Ask your operator whether they offer student pricing and how to qualify.</p></details>
      <details><summary>What happens if I change plans?</summary><p>Check with your operator before you switch. Ask when the new price takes effect and whether your limits or support change.</p></details>
      <details><summary>Do you accept purchase orders?</summary><p>Your operator handles purchase orders, invoicing and tax terms.</p><a href="/self-hosting#support">Contact the operator</a></details>
    </div>
    </div></section>
  </>;
}
