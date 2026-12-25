import { Tabs } from "../../ui";
import { SupportForm } from "./support";
import type { MarketingPageProps } from "./types";
import deploymentRunbook from "../../../../../docs/runbooks/deployment.md?url";
import installationRunbook from "../../../../../docs/runbooks/installation.md?url";
import composeDefinition from "../../../../../deploy/compose/compose.yaml?url";
import helmChart from "../../../../../deploy/helm/Chart.yaml?url";
import helmValues from "../../../../../deploy/helm/values.yaml?url";

export const nativeInstallCommands = `bun install --frozen-lockfile
BUN="$PWD/node_modules/.bin/bun"
"$BUN" run build
PREFIX="$HOME/quire-server"
"$BUN" scripts/ops/install.ts --source "$PWD" \\
  --prefix "$PREFIX" --bun "$BUN" --port 43181
"$PREFIX/bin/quire" serve`;

export function SelfHosting(props: MarketingPageProps) {
  return <>
    <section className="qm-dark"><div className="qm-wrap qm-section qm-server-hero qm-split">
      <div><h1>Self-host Quire</h1><p className="qm-lead">Run Quire on your own servers without a license key. Compilation needs a TeX environment and an isolated worker.</p><div className="qm-actions"><a className="qm-link-button" href="#install">Install Quire Server</a><a href="#requirements">Read the requirements</a></div><small>Bun 1.4.4 · Local and scale profiles</small></div>
      <div id="install" className="qm-install"><Tabs label="Install method" defaultValue="native" items={[
        { value: "native", label: "Native", content: <><pre tabIndex={0}>{nativeInstallCommands}</pre><p>Run these commands at the root of the source checkout with Bun 1.4.4. Choose a new destination directory. The installer leaves existing data untouched and does not enable a system service.</p><p>Open the installed service on port 43181. In a second terminal, run <code>$HOME/quire-server/bin/quire doctor</code> to check the running installation and confined compiler.</p><a href="#deployment-guides">Read the complete installation requirements</a></> },
        { value: "compose", label: "Docker Compose", content: <div className="qm-install-note"><h3>Docker Compose services</h3><p>Compose runs two API coordinators, one Git repository service, PostgreSQL, Redis and authenticated S3-compatible storage. Supply a private environment file, pinned platform images, persistent volumes, TLS and isolated workers.</p><pre tabIndex={0}>{`docker build -f deploy/runtime/Dockerfile \\
  -t quire-owned-app:release .
docker compose --env-file "\${COMPOSE_ENV:?Set your private compose.env path}" \\
  -f deploy/compose/compose.yaml config --quiet
docker compose --env-file "$COMPOSE_ENV" \\
  -f deploy/compose/compose.yaml up --build --wait --wait-timeout 180`}</pre><p>The supplied images target Linux/amd64. Verify image references for other platforms. The API listens on loopback, so provide a TLS reverse proxy.</p><a href="#deployment-guides">Download the definition and deployment guide</a></div> },
        { value: "helm", label: "Kubernetes (Helm)", content: <div className="qm-install-note"><h3>Helm chart</h3><p>Use the chart in <code>deploy/helm</code>. Set the verified image, runtime, TLS and signing secrets, shared backup storage and public URL in your values file.</p><pre tabIndex={0}>{`helm lint deploy/helm \\
  -f "\${QUIRE_HELM_VALUES:?Set your operator values file}"
helm template quire-owned deploy/helm -f "$QUIRE_HELM_VALUES"
helm install quire-owned deploy/helm \\
  --namespace "\${QUIRE_NAMESPACE:?Set your owned namespace}" \\
  -f "$QUIRE_HELM_VALUES" --wait --wait-for-jobs --timeout 5m`}</pre><p>Before installing, set up cluster storage, database, Redis and S3 endpoints, TLS ingress and worker isolation.</p><a href="#deployment-guides">Download chart metadata and the deployment guide</a></div> },
      ]} /></div>
    </div></section>
    <section id="deployment-guides" className="qm-wrap qm-section" aria-label="Deployment files and guides"><h2>Deployment files and guides</h2><p className="qm-lead">These files match this build of Quire. Supply your own credentials and deployment settings.</p><ul className="qm-file-list">
      <li><a href={deploymentRunbook} download="deployment.md">Deployment runbook</a></li>
      <li><a href={installationRunbook} download="installation.md">Installation and update runbook</a></li>
      <li><a href={composeDefinition} download="compose.yaml">Compose definition</a></li>
      <li><a href={helmChart} download="Chart.yaml">Helm chart definition</a></li>
      <li><a href={helmValues} download="values.yaml">Helm values</a></li>
    </ul><p className="qm-note">Signed updates require the <code>systemd-local-v1</code> driver. For Compose and Helm, follow the deployment and recovery steps in the runbook.</p></section>
    <section className="qm-wrap qm-section"><h2>Edition and support</h2><p className="qm-lead">Your operator controls deployment, provider access and project policies.</p><div className="qm-grid qm-edition-grid">
      <article className="qm-card"><h3>Quire Server</h3><p className="qm-price">Unbilled</p><p>No license key · no commercial seat limit</p><ul className="qm-grid qm-two">{["Source, Split, Visual and PDF views", "Co-editing, comments and review", "Track changes and version history", "A Git repository for each project", "Optional AI assistant", "Institutional sign-in", "Templates and installed TeX environments", "Administrative policy and audit"].map(item => <li key={item}>{item}</li>)}</ul><a className="qm-link-button" href="#install">Install guide</a></article>
      <article className="qm-card qm-tonal"><h3>Support plan</h3><p className="qm-price">Not configured</p><p>Ask your operator about installation help, response times and support agreements.</p><a className="qm-link-button" href="#support">Ask about support</a></article>
    </div></section>
    <section id="requirements" className="qm-band"><div className="qm-wrap qm-section qm-split">
      <div>
        <h2>What runs on your server</h2>
        <p className="qm-lead">In the local profile, one service handles the API and real-time editing. A separate, isolated worker compiles documents.</p>
        <dl>
          <dt>Runtime</dt><dd>Bun 1.4.4 and Git. The web build needs Node.js <code>^20.19.0</code> or <code>&gt;=22.12.0</code>.</dd>
          <dt>Compilation</dt><dd>Linux, TeX Live, latexmk and a verified Bubblewrap or Docker sandbox with resource limits.</dd>
          <dt>Storage</dt><dd>Persistent directories for SQLite, files and repositories. The scale profile uses PostgreSQL, Redis and S3.</dd>
          <dt>Hardware</dt><dd>Each compile job has a 1 GiB memory budget by default. Adjust it for your workload. Production sizing has not been measured.</dd>
        </dl>
      </div>
      <div className="qm-grid qm-two">{[
      ["Web & API", "Browser UI and Bun HTTP coordinator"],
      ["Real-time sync", "Shares edits with project collaborators"],
      ["Git repositories", "Local repository objects and working checkpoints"],
      ["Compile workers", "Installed TeX Live in verified isolation"],
      ["AI gateway", "Optional configured endpoint and model"],
      ["SQLite · local disk", "Default records and content-addressed blobs"],
      ["Scale profile", "Connect your PostgreSQL, Redis and S3 services"],
      ["Identity provider", "SAML, OIDC or LDAP credentials and configuration"],
    ].map(([name, text]) => <article className="qm-card" key={name}><h3>{name}</h3><p>{text}</p></article>)}</div></div></section>
    <section id="ai" className="qm-wrap qm-section qm-split"><div><h2>Optional AI provider</h2><p className="qm-lead">Writing and compilation work without AI. To enable the assistant, configure a supported model endpoint.</p><ul><li>External requests depend on your chosen endpoint and policy</li><li>Credentials are configured by the operator</li><li>Citation search needs its own provider configuration</li></ul></div><article className="qm-card"><h3>Provider configuration</h3><p>Administrators can test the endpoint in provider settings.</p><a href="/admin/providers">Open provider settings</a></article></section>
    <section className="qm-wrap qm-section qm-split qm-airgap"><div><h2>Build a signed offline bundle</h2><p className="qm-lead">On a connected build machine, install frozen dependencies and build the release in a clean checkout. Prepare the Docker images, environment manifests and a dedicated Ed25519 signing key.</p><p>The packager copies release files without checking for secrets. Keep private keys, credentials and live data outside the release directories. Inspect the bundle before transfer and verify it with a separately trusted public key. External identity, model and reference services still need a connection.</p><a href="#deployment-guides">Get the offline and recovery instructions</a></div><pre tabIndex={0}>{`BUN="$PWD/node_modules/.bin/bun"
"$BUN" scripts/ops/airgap.ts create --source "$PWD" \\
  --output "\${QUIRE_BUNDLE:?Choose a new bundle directory}" --bun "$BUN" \\
  --signing-key "\${QUIRE_SIGNING_KEY:?Set your private signing key}" \\
  --environments "\${QUIRE_ENVIRONMENTS:?Set executed environment manifests}" \\
  --image "\${QUIRE_APPLICATION_IMAGE:?Set your verified application image}" \\
  --image "\${QUIRE_POSTGRES_IMAGE:?Set your PostgreSQL image}" \\
  --image "\${QUIRE_REDIS_IMAGE:?Set your Redis image}" \\
  --image "\${QUIRE_S3_IMAGE:?Set your S3 image}" \\
  --image "\${QUIRE_TOOLCHAIN_IMAGE:?Set your verified toolchain image}"
"$BUN" scripts/ops/airgap.ts verify "$QUIRE_BUNDLE" \\
  --public-key "\${QUIRE_TRUSTED_KEY:?Set the separately trusted public key}"`}</pre></section>
    <SupportForm {...props} />
  </>;
}
