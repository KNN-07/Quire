import { expect, test } from "bun:test";
import type { Page } from "@playwright/test";
import { endpoints, resultSchema } from "@quire/contracts";
import { editorValue } from "../../../apps/web/src/features/editor/shared";
import { SafeHttpClient } from "../../../services/adapters/shared";
import { defaultPolicy } from "../../../services/accounts/identity/policy";
import { githubFixture } from "../../adapters/remote-git/provider-fixture";
import { createInputFile, createProject } from "../tools/helpers";
import { authenticatedContext, projectDocument, startEditorBrowser } from "../shared";
import { startAssemblyApplication } from "./application";
import { openSurface } from "./actual-browser";

const remoteSection = (page: Page) => page.locator(".git-section").filter({ has: page.getByRole("heading", { name: "Remote" }) });

test("Git panel pulls, pushes and fetches through the project's saved remote binding", async () => {
  await using fixture = await githubFixture();
  await using app = await startAssemblyApplication({
    http: new SafeHttpClient({ fixtureOrigins: [fixture.origin] }),
    remoteGit: { fixtureOrigins: [fixture.origin] },
  });
  await using browser = await startEditorBrowser();
  await using operator = await authenticatedContext(browser, app, { email: "operator@quire.local" });
  await using actor = await authenticatedContext(browser, app);
  const origin = app.url.origin;
  const auth = { origin, "x-csrf-token": actor.session.csrfToken };
  for (const provider of ["github", "git"]) {
    const configured = await operator.context.request.put(`/api/admin/providers/${provider}`, {
      headers: { origin, "x-csrf-token": operator.session.csrfToken, "if-match": '"0"' },
      data: { baseUrl: fixture.origin, model: `remote-git-${provider}-client`, secret: `remote-git-${provider}-secret`, policy: defaultPolicy, expectedVersion: 0 },
    });
    expect(configured.status()).toBe(200);
  }
  const started = await actor.context.request.post("/api/connections/github/start", { headers: auth, data: { returnTo: "/settings/git" } });
  const authorization = await fetch((await started.json()).data.url, { redirect: "manual" });
  const location = authorization.headers.get("location");
  if (!location) throw new TypeError("GitHub fixture did not redirect to the callback");
  const callback = new URL(location);
  expect((await actor.context.request.get(callback.pathname + callback.search, { headers: auth, maxRedirects: 0 })).status()).toBe(303);
  const grants = (await (await actor.context.request.get("/api/connections?limit=50")).json()).data.items;
  const grant = grants.find((item: { provider: string }) => item.provider === "github");
  const remote = `${fixture.origin}/owner/research.git`;
  const imported = await actor.context.request.post("/api/imports", {
    headers: { ...auth, "idempotency-key": crypto.randomUUID() },
    data: { kind: "github", name: "Owned remote browser", source: { kind: "git", url: remote, branch: "main", grantId: grant.id } },
  });
  expect(imported.status(), await imported.text()).toBe(202);
  const projectId = (await imported.json()).data.result.projectId;
  const registered = await actor.context.request.post("/api/connections/git/credentials", {
    headers: auth, data: { label: "Owned generic fixture", url: remote, username: "git", secret: fixture.tokens[0] },
  });
  const generic = (await registered.json()).data;
  const cloned = await actor.context.request.post(`/api/connections/${generic.id}/actions`, {
    headers: { ...auth, "idempotency-key": crypto.randomUUID() },
    data: { action: "clone", parameters: { name: "Owned generic Git project", url: remote, branch: "main" }, expectedVersion: generic.version, expectedCursor: null },
  });
  expect(cloned.status(), await cloned.text()).toBe(202);
  const genericProjectId = (await cloned.json()).data.result.projectId;
  const unlinked = await createProject(actor, { name: "Unlinked project", origin });

  const page = await actor.context.newPage();
  async function click(id: string, name: "Pull" | "Push" | "Fetch") {
    await openSurface(page, { path: `/projects/${id}/git`, selector: ".git-workspace .git-remote" });
    const [response] = await Promise.all([
      page.waitForResponse(entry => new URL(entry.url()).pathname.endsWith("/actions")),
      remoteSection(page).getByRole("button", { name, exact: true }).click(),
    ]);
    const body = await response.json();
    expect(response.status(), JSON.stringify(body)).toBe(202);
    expect(body.data.status).toBe("succeeded");
    await page.getByText(`Remote ${name.toLowerCase()} succeeded.`).waitFor();
    return body.data;
  }
  const bindingOf = async (id: string) => editorValue(resultSchema(endpoints.remoteBindingGet.output)
    .parse(await (await actor.context.request.get(`/api/projects/${id}/remote-binding`)).json())).binding;

  // Pull applies incoming remote commits, and a second pull reuses the refreshed binding version and cursor.
  expect(await bindingOf(projectId)).toEqual({
    provider: "github", branch: "main", version: expect.any(Number),
    connection: { id: grant.id, label: grant.label, state: "ready", version: expect.any(Number) },
  });
  await fixture.commit("owner/research", "\\documentclass{article}\n\\begin{document}Owned incoming change\\end{document}\n", "Owned incoming");
  await click(projectId, "Pull");
  const project = (await (await actor.context.request.get(`/api/projects/${projectId}?branch=main`)).json()).data;
  expect((await projectDocument(actor.context, { projectId, branch: "main", fileId: project.settings.mainFileId })).text).toContain("Owned incoming change");
  await fixture.commit("owner/research", "\\documentclass{article}\n\\begin{document}Second incoming change\\end{document}\n", "Second incoming");
  await click(projectId, "Pull");
  expect((await projectDocument(actor.context, { projectId, branch: "main", fileId: project.settings.mainFileId })).text).toContain("Second incoming change");

  // A binding that changed after the page loaded is refused, refreshed, and then succeeds on retry.
  await openSurface(page, { path: `/projects/${projectId}/git`, selector: ".git-workspace .git-remote" });
  const stale = await bindingOf(projectId);
  if (!stale?.connection) throw new TypeError("Imported project lost its owned binding");
  const cursor = (await (await actor.context.request.get(`/api/connections/${grant.id}/cursor`, { params: { action: "pull", projectId } })).json()).data;
  const outOfBand = await actor.context.request.post(`/api/connections/${grant.id}/actions`, {
    headers: { ...auth, "idempotency-key": crypto.randomUUID() },
    data: { action: "pull", projectId, parameters: { branch: "main", expectedBindingVersion: stale.version }, expectedCursor: cursor.cursor, expectedVersion: cursor.grantVersion },
  });
  expect(outOfBand.status(), await outOfBand.text()).toBe(202);
  const [refused] = await Promise.all([
    page.waitForResponse(entry => new URL(entry.url()).pathname.endsWith("/actions")),
    remoteSection(page).getByRole("button", { name: "Pull", exact: true }).click(),
  ]);
  expect(refused.status()).toBe(409);
  await page.getByRole("alert").filter({ hasText: "The remote link changed since this page loaded." }).waitFor();
  const [retried] = await Promise.all([
    page.waitForResponse(entry => new URL(entry.url()).pathname.endsWith("/actions")),
    remoteSection(page).getByRole("button", { name: "Pull", exact: true }).click(),
  ]);
  expect(retried.status(), await retried.text()).toBe(202);
  await page.getByRole("status").filter({ hasText: "Remote pull succeeded." }).waitFor();

  // Push publishes a local commit to the owned bare repository.
  await createInputFile(actor, { projectId, origin, path: "pushed.tex", text: "Pushed from the browser\n" });
  await openSurface(page, { path: `/projects/${projectId}/git`, selector: ".git-workspace .git-remote" });
  await page.getByRole("button", { name: "Stage all", exact: true }).click();
  await page.locator('.git-commit button[type="submit"]:not(:disabled)').waitFor();
  await page.locator("#git-message").fill("Browser push");
  const [committed] = await Promise.all([
    page.waitForResponse(entry => new URL(entry.url()).pathname === `/api/projects/${projectId}/git/commit`),
    page.locator('.git-commit button[type="submit"]').click(),
  ]);
  expect(committed.status(), await committed.text()).toBe(202);
  await page.getByText("Browser push").first().waitFor();
  await click(projectId, "Push");
  expect(await fixture.read("owner/research", "pushed.tex")).toBe("Pushed from the browser\n");

  // Generic Git fetch uses the clone's own binding.
  await fixture.commit("owner/research", "\\documentclass{article}\n\\begin{document}Generic incoming change\\end{document}\n", "Generic incoming");
  await click(genericProjectId, "Fetch");
  const genericProject = (await (await actor.context.request.get(`/api/projects/${genericProjectId}?branch=main`)).json()).data;
  expect((await projectDocument(actor.context, { projectId: genericProjectId, branch: "main", fileId: genericProject.settings.mainFileId })).text)
    .toContain("Generic incoming change");

  // A project without a binding offers no remote actions and says how to get one.
  expect(await bindingOf(unlinked.id)).toBeNull();
  await openSurface(page, { path: `/projects/${unlinked.id}/git`, selector: ".git-workspace" });
  await remoteSection(page).getByText("This project is not linked to a remote repository.").waitFor();
  expect(await remoteSection(page).getByRole("button").count()).toBe(0);
  expect(await remoteSection(page).getByRole("link", { name: "Manage Git connections" }).getAttribute("href")).toBe("/settings/git");
}, 120_000);
