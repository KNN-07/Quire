import { useEffect, useRef } from "react";
import { playOnScroll } from "../../../../../site/landing.js";
import editorScreenshot from "../../../../../site/assets/editor.png?url";
import gitScreenshot from "../../../../../site/assets/git.png?url";

/** Shares its layout with site/index.html through site/landing.css; the copy differs where the product does. */
export function Landing({ signedIn }: { readonly signedIn: boolean }) {
  const start = signedIn ? { href: "/projects", label: "Open your projects" } : { href: "/sign-up", label: "Create an account" };
  const land = useRef<HTMLDivElement>(null);
  useEffect(() => land.current ? playOnScroll(land.current) : undefined, []);
  return <div className="land" ref={land}>
      <section className="l-cover" aria-labelledby="hero-title">
        <div className="l-in">
          <div className="l-copy">
            <h1 id="hero-title" aria-label="Write LaTeX together">Write <span className="l-tex"><span>L</span><span>a</span><span>T</span><span>e</span><span>X</span></span> together</h1>
            <p>Write with co-authors in source or visual mode. Preview the compiled PDF and track revisions in Git.</p>
            <div className="l-actions"><a className="l-button l-button--paper" href={start.href}>{start.label}</a><a className="l-button l-button--line" href="/projects?view=templates">Browse templates</a></div>
            <p className="l-hint">Point at a line of source to find it on the page. In the editor, SyncTeX makes the same jump.</p>
          </div>
          <figure className="l-spread" aria-label="LaTeX source beside the page it typesets">
            <div className="l-sheet l-sheet--source"><pre aria-label="LaTeX source"><span data-pair="title"><i><b>{"\\title"}</b>{"{Latent Dynamics for"}</i><i>{"  Sample-Efficient Control}"}</i></span><span data-pair="authors"><i><b>{"\\author"}</b>{"{Kien Nguyen "}<b>{"\\and"}</b>{" Mai Tran}"}</i></span><span><i><b>{"\\maketitle"}</b></i></span><span data-pair="section"><i><b>{"\\section"}</b>{"{Method}"}</i></span><span data-pair="state"><i>{"Let "}<b>{"\\("}</b>{"z_t"}<b>{"\\)"}</b>{" denote the latent state"}</i><i>{"and "}<b>{"\\("}</b>{"a_t"}<b>{"\\)"}</b>{" the selected action."}<span className="l-caret" data-name="Mai" aria-hidden="true"></span></i></span><span data-pair="equation"><i><b>{"\\begin"}</b>{"{equation}"}</i><i>{"  z_{t+1} = f_"}<b>{"\\theta"}</b>{"(z_t, a_t)"}</i><i><b>{"\\end"}</b>{"{equation}"}</i></span><span data-pair="loss"><i>{"We optimize the prediction error"}</i><i>{"jointly with the control objective."}</i></span><span data-pair="contributions"><i><b>{"\\section"}</b>{"{Contributions}"}</i></span><span data-pair="items"><i><b>{"\\begin"}</b>{"{itemize}"}</i><i>{"  "}<b>{"\\item"}</b>{" A multi-step objective"}</i><i>{"  "}<b>{"\\item"}</b>{" A reachability regulariser"}<span className="l-caret l-caret--two" data-name="Kien" aria-hidden="true"></span></i><i><b>{"\\end"}</b>{"{itemize}"}</i></span></pre></div>
            <div className="l-sheet l-sheet--page"><div className="l-page">
            <p className="l-title" data-pair="title">Latent Dynamics for Sample-Efficient Control</p>
            <p className="l-authors" data-pair="authors">Kien Nguyen&emsp;Mai Tran</p>
            <p className="l-section" data-pair="section">1&ensp;Method</p>
            <p data-pair="state">Let <em>z<sub>t</sub></em> denote the latent state and <em>a<sub>t</sub></em> the selected action.</p>
            <p className="l-equation" data-pair="equation"><span><em>z</em><sub><em>t</em>+1</sub> = <em>f<sub>θ</sub></em>(<em>z<sub>t</sub></em>, <em>a<sub>t</sub></em>)</span><span>(1)</span></p>
            <p data-pair="loss">We optimize the prediction error jointly with the control objective.</p>
            <p className="l-section" data-pair="contributions">2&ensp;Contributions</p>
            <ul data-pair="items"><li>A multi-step objective</li><li>A reachability regulariser</li></ul>
            <span className="l-folio" aria-hidden="true">1</span>
            </div></div>
          </figure>
        </div>
      </section>

      <section className="l-part l-part--first" id="views" aria-labelledby="views-title">
        <div className="l-in">
          <div className="l-head"><h2 id="views-title"><span aria-hidden="true">1</span><span>Write the source, read the page</span></h2><p>One of you can work in LaTeX code while another uses the visual editor, in the same project at the same time. Every PDF comes from a real compile.</p></div>
          <figure className="l-shot"><a href={editorScreenshot}><img src={editorScreenshot} alt="The Quire editor: a project file tree, LaTeX source, the compiled PDF, and the project chat with messages between co-authors." width={1600} height={1000} /></a></figure>
          <dl className="l-views">
            <div><dt>Source</dt><dd>Complete LaTeX commands as you type and spot errors with inline diagnostics.</dd></div>
            <div><dt>Split</dt><dd>See source and PDF side by side. Use SyncTeX to jump between a line and its place on the page.</dd></div>
            <div><dt>Visual</dt><dd>Edit the text directly. Quire preserves the source for commands the visual editor cannot display.</dd></div>
            <div><dt>PDF</dt><dd>Zoom in on a figure, jump to a page or present the compiled paper.</dd></div>
          </dl>
        </div>
      </section>

      <section className="l-part" id="git" aria-labelledby="git-title">
        <div className="l-in">
          <div className="l-head"><h2 id="git-title"><span aria-hidden="true">2</span><span>Keep every draft in Git</span></h2><p>Each project is a Git repository. Clone it to edit offline, then push your changes back to Quire.</p></div>
          <div className="l-git">
            <figure className="l-shot"><a href={gitScreenshot}><img src={gitScreenshot} alt="The Git view in Quire: two changed files, a highlighted source diff for the introduction, and a box for the commit message." width={1440} height={760} loading="lazy" /></a></figure>
            <div>
              <ul className="l-list"><li>Review source changes before you commit</li><li>Keep branches for experiments and submissions</li><li>Sync with GitHub or GitLab when your operator enables it</li></ul>
              <pre className="l-command" tabIndex={0}><span>{`git clone "$PROJECT_URL" paper
cd paper
git switch -c revision
# edit your paper locally
git commit -am "Revise introduction"
git push origin revision`}</span></pre>
              <p className="l-note">Use your project clone URL for PROJECT_URL.</p>
            </div>
          </div>
        </div>
      </section>

      <section className="l-part l-proof-part" id="ai" aria-labelledby="ai-title">
        <div className="l-in">
          <div className="l-head"><h2 id="ai-title"><span aria-hidden="true">3</span><span>Approve AI edits one by one</span></h2><p>If your operator connects a model, you can ask about selected files or request an edit. Nothing changes in your source until you accept it.</p></div>
          <figure className="l-proof"><figcaption>Example edit to main.tex. Try it:</figcaption>
            <fieldset aria-label="Your decision on the example edit"><label><input type="radio" name="proof" value="propose" defaultChecked /><span>Suggested</span></label><label><input type="radio" name="proof" value="accept" /><span>Accept</span></label><label><input type="radio" name="proof" value="reject" /><span>Reject</span></label></fieldset>
            <p>We <del>make use of</del> <ins>use</ins> a learned model.</p></figure>
          <ul className="l-facts"><li>You choose which files and selections it can read.</li><li>Accept or reject each proposed edit before it reaches your files.</li><li>Citation search needs a separate provider. <a href="/self-hosting#ai">Self-hosting with AI</a></li></ul>
        </div>
      </section>

      <section className="l-part" aria-labelledby="tools-title">
        <div className="l-in">
          <div className="l-head"><h2 id="tools-title"><span aria-hidden="true">4</span><span>Everything else a paper needs</span></h2></div>
          <dl className="l-index">
            <div><dt>Comments and track changes</dt><dd>Suggest edits, resolve threads, and review changes.</dd></div>
            <div><dt>Templates</dt><dd>Start with a published template, or use one from your lab.</dd></div>
            <div><dt>Isolated compilation</dt><dd>Run pdfLaTeX, LaTeX, XeLaTeX or LuaLaTeX in a sandbox on the server.</dd></div>
            <div><dt>Reference manager</dt><dd>Keep bibliography entries alongside your projects.</dd></div>
            <div><dt>Version history</dt><dd>Compare and restore earlier versions available to your project.</dd></div>
          </dl>
        </div>
      </section>

      <section className="l-part l-host" id="teams" aria-labelledby="host-title">
        <div className="l-in">
          <div className="l-head"><h2 id="host-title"><span aria-hidden="true">5</span><span>Set it up for your institution</span></h2><p>Your IT team manages sign-in, shared templates and TeX environments.</p></div>
          <dl className="l-index">
            <div><dt>Single sign-on</dt><dd>SAML, OIDC and LDAP require a configured identity provider.</dd></div>
            <div><dt>Managed membership</dt><dd>Join with a verified email address from your institution.</dd></div>
            <div><dt>Shared templates</dt><dd>Give your lab a common starting point for papers and slides.</dd></div>
            <div><dt>Custom TeX Live</dt><dd>Pin the packages and fonts your projects need.</dd></div>
            <div><dt>Audit log</dt><dd>Review administrative events and access changes.</dd></div>
            <div><dt>Your storage</dt><dd>Store projects locally or use PostgreSQL, Redis and S3 with the scale profile.</dd></div>
          </dl>
          <div className="l-actions"><a className="l-button l-button--paper" href="/institutions">Find your institution</a><a href="/self-hosting">Host Quire yourself</a></div>
        </div>
      </section>

      <section className="l-part" aria-labelledby="questions-title">
        <div className="l-in l-questions">
          <h2 id="questions-title">Common questions</h2>
          <div>
            <details open><summary>Do I need to install LaTeX?</summary><p>Not on your writing device. The server needs an installed and verified TeX Live environment and an isolated compile worker.</p></details>
            <details><summary>Can I work offline?</summary><p>Clone your project with Git to edit locally. Browser collaboration needs a connection to your server.</p></details>
            <details><summary>Can we host it ourselves?</summary><p>Yes. Start with the native local profile and read the deployment requirements before exposing it to a network. The <a href="/self-hosting">self-hosting guide</a> covers both.</p></details>
          </div>
        </div>
      </section>

      <section className="l-close" aria-labelledby="close-title">
        <div className="l-in"><h2 id="close-title">Free to self-host</h2><div className="l-actions"><a className="l-button l-button--paper" href="/self-hosting">Host Quire yourself</a><a className="l-button l-button--line" href="/pricing">Compare options</a></div></div>
        <div className="l-sorts" aria-hidden="true"><span>∑</span><span>A</span><span>θ</span><span>∫</span><span>§</span><span>E</span><span>π</span><span>{"{"}</span><span>∂</span><span>T</span><span>{"&"}</span><span>{"}"}</span><span>∞</span><span>X</span></div>
      </section>
  </div>;
}
