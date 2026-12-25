import { afterAll, beforeAll, expect, test } from "bun:test";
import type { Response } from "@playwright/test";
import { endpoints, resultSchema } from "@quire/contracts";
import { editorValue } from "../../../apps/web/src/features/editor/shared";
import { fixtureIds } from "../../fixtures/foundation";
import { authenticateApi, authenticatedContext, startEditorApplication, startEditorBrowser } from "../shared";
import type { EditorApplication, EditorBrowser } from "../shared";

const resources = new AsyncDisposableStack();
const scope = { projectId: fixtureIds.project, branch: "main" };
const project = `/api/projects/${scope.projectId}`;
let app: EditorApplication;
let browser: EditorBrowser;
beforeAll(async () => {
  app = resources.use(await startEditorApplication());
  browser = resources.use(await startEditorBrowser());
}, 120_000);
afterAll(async () => { await resources.disposeAsync(); }, 30_000);

const revision = async () => (await app.application.runtime.db.get<{ revision: number }>(
  "SELECT revision FROM branch_workspaces WHERE project_id=? AND branch=?", [scope.projectId, scope.branch]))?.revision ?? 0;
type Api = Awaited<ReturnType<typeof authenticateApi>>["http"];
const changes = {
  "adds a file": async (http: Api) => http.post(`${project.slice(1)}/files`, {
    headers: { "idempotency-key": crypto.randomUUID() },
    json: { scope, path: "added.tex", kind: "file", text: "Added.\n", expectedVersion: await revision() },
  }),
  "renames a file and replaces the session": async (http: Api) => {
    const files = editorValue(resultSchema(endpoints.filesList.output).parse(
      await (await http.get(`${project.slice(1)}/files`, { searchParams: { branch: scope.branch } })).json()));
    const file = files.find(entry => entry.path === "refs.bib");
    if (!file) throw new TypeError("Seeded bibliography missing");
    return http.patch(`${project.slice(1)}/files/${file.id}`, {
      json: { scope, path: "references.bib", expectedVersion: await revision() },
    });
  },
};

test.each(Object.entries(changes))("a chosen file still opens when a collaborator %s before it loads", async (_, change) => {
  await using actor = await authenticatedContext(browser, app, { viewport: { width: 1440, height: 900 } });
  const collaborator = await authenticateApi(app, "mai@quire.local");
  const page = await actor.context.newPage();
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto(`/projects/${scope.projectId}/edit`, { waitUntil: "domcontentloaded" });
  await page.getByRole("textbox", { name: "Source: main.tex", exact: true }).waitFor();
  await page.locator('[data-save-state="saved"]').waitFor();

  // Hold only the first read of the chosen file, so the refresh overlaps it without a timer.
  const requested = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let held = false;
  await page.route(url => /\/files\/[^/]+\/document$/u.test(url.pathname), async route => {
    if (!held) { held = true; requested.resolve(); await release.promise; }
    await route.continue().catch(() => undefined);
  });
  await page.getByRole("treeitem", { name: "sections/method.tex", exact: true }).click();
  await requested.promise;
  const refreshed = page.waitForResponse((response: Response) => new URL(response.url()).pathname === `${project}/effective-access`);
  expect((await change(collaborator.http)).status).toBe(200);
  await (await refreshed).finished();
  await page.getByRole("treeitem", { name: /added\.tex|references\.bib/u }).first().waitFor();
  release.resolve();

  await page.getByRole("textbox", { name: "Source: sections/method.tex", exact: true }).waitFor({ timeout: 15_000 });
  expect(await page.locator(".qe-source-header strong").textContent()).toBe("sections/method.tex");
  expect(errors).toEqual([]);
}, 90_000);
