import { Icon } from "../../ui";
import type { IconName } from "../../ui";
import editorScreenshot from "../../../../../site/assets/editor.png?url";

export function Landing({ signedIn }: { readonly signedIn: boolean }) {
  const start = signedIn ? { href: "/projects", label: "Open your projects" } : { href: "/sign-up", label: "Create an account" };
  return <>
    <section className="qm-wrap qm-hero">
      <h1>Write LaTeX together</h1>
      <p>Edit the same paper in source or visual mode, preview the compiled PDF and track revisions in Git.</p>
      <div className="qm-actions"><a className="qm-link-button qm-primary" href={start.href}>{start.label}<Icon name="arrowRight" className="q-icon--nudge" /></a><a className="qm-link-button" href="/projects?view=templates">Browse templates</a></div>
      <a className="qm-editor" href={editorScreenshot}><img src={editorScreenshot} width={1600} height={1000}
        alt="Open the full-size example of the Quire editor with LaTeX source, its compiled PDF and a proposed edit." /></a>
    </section>
    <section id="views" className="qm-band"><div className="qm-wrap qm-section">
      <h2>Editor views</h2>
      <div className="qm-grid qm-four">{([
        ["Source", "code", "A code editor with LaTeX autocomplete, linting and Vim or Emacs keys."],
        ["Split", "columns", "Source and PDF side by side. SyncTeX connects the source to compiled output."],
        ["Visual", "eye", "Edit the document directly, with source preserved for unsupported commands."],
        ["PDF", "pdf", "Read the compiled paper, with zoom, page navigation and presentation views."],
      ] as const).map(([name, icon, text]) => <article className="qm-card" key={name}><h3><Icon name={icon} />{name}</h3><p>{text}</p></article>)}</div>
    </div></section>
    <section id="git" className="qm-wrap qm-section qm-split">
      <div><h2>Project history in Git</h2><p className="qm-lead">Each project has a Git repository. Clone it to edit offline, then push your changes back to Quire.</p><ul><li>Review source changes before you commit</li><li>Keep branches for experiments and submissions</li><li>Connect remote providers when configured</li></ul><a href="/projects">Open your projects</a></div>
      <figure className="qm-code qm-terminal" aria-label="Example Git workflow"><figcaption aria-hidden="true">Terminal</figcaption><pre>{`git clone <your-project-clone-url>\ngit switch -c revision\n# edit your paper locally\ngit add main.tex\ngit commit -m "Revise introduction"\ngit push origin revision`}</pre></figure>
    </section>
    <section id="ai" className="qm-band qm-ai-band"><div className="qm-wrap qm-section qm-split">
      <figure className="qm-card qm-ai-sample" aria-label="Example proposed edit"><figcaption>Proposed edit to main.tex</figcaption><p>Shorten this sentence.</p><pre>- We make use of a learned model.<br />+ We use a learned model.</pre></figure>
      <div><h2>Review edits from the AI assistant</h2><p className="qm-lead">When your operator connects a model, you can ask questions about selected files or request an edit.</p><ul><li>Review proposed changes before applying them</li><li>Citation search requires a separate provider</li></ul><a href="/self-hosting#ai">Self-hosting with AI</a></div>
    </div></section>
    <section className="qm-wrap qm-section"><h2>Project tools</h2><div className="qm-grid qm-three qm-feature-list">{features([
      ["Real-time co-editing", "users", "Work with co-authors in source and visual views."],
      ["Comments and track changes", "comment", "Suggest edits, resolve threads, and review changes."],
      ["Templates", "template", "Articles, conference papers, theses, Beamer decks and your lab's own."],
      ["Isolated compile", "cpu", "pdfLaTeX, LaTeX, XeLaTeX and LuaLaTeX in installed sandbox profiles."],
      ["Reference manager", "book", "Keep bibliography entries alongside your projects."],
      ["Full history", "clock", "Review and restore earlier versions of your work."],
    ])}</div></section>
    <section id="teams" className="qm-dark"><div className="qm-wrap qm-section qm-split"><div><h2>Institution workspaces</h2><p className="qm-lead">Your IT team manages sign-in, shared templates and TeX environments.</p><a className="qm-link-button" href="/institutions">Find your institution</a></div><div className="qm-grid qm-two">{features([
      ["Single sign-on", "shield", "SAML, OIDC and LDAP require a configured identity provider."],
      ["Managed membership", "users", "Institutional enrollment follows verified identity and organization policy."],
      ["Shared templates", "template", "Publish house styles that everyone starts from."],
      ["Custom TeX Live", "image", "Pin installed environments, packages and fonts."],
      ["Audit log", "list", "Review administrative events and access changes."],
      ["Your storage", "database", "Local SQLite and disk by default; scale deployment is a separate profile."],
    ])}</div></div></section>
    <section className="qm-wrap qm-section qm-center"><h2>Pricing</h2><p className="qm-lead">The local edition is unbilled. Hosted prices and support terms come from your operator.</p><div className="qm-actions"><a className="qm-link-button" href="/pricing">Compare options</a><a href="/self-hosting">Host Quire yourself</a></div></section>
    <section className="qm-band"><div className="qm-faq qm-section"><h2>Common questions</h2><details open><summary>Do I need to install LaTeX?</summary><p>Not on your writing device. The server needs an installed and verified TeX Live environment and an isolated compile worker.</p></details><details><summary>Can I work offline?</summary><p>Clone your project with Git to edit locally. Browser collaboration needs a connection to your server.</p></details><details><summary>Can we host it ourselves?</summary><p>Yes. Start with the native local profile and read the deployment requirements before exposing it to a network.</p><a href="/self-hosting">Self-hosting guide</a></details></div></section>
  </>;
}

function features(items: readonly (readonly [string, IconName, string])[]) {
  return items.map(([name, icon, text]) => <article key={name}><span className="qm-feature-icon" aria-hidden="true"><Icon name={icon} size={18} /></span><h3>{name}</h3><p>{text}</p></article>);
}
