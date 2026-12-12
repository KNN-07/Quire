import { expect, test } from "bun:test";
import { endpoints, resultSchema } from "@quire/contracts";
import { editorValue } from "../../../apps/web/src/features/editor/shared";
import { CoreProjects } from "../../../services/core/base";
import { fixtureIds } from "../../fixtures/foundation";
import { authenticatedContext, openProjects, startEditorApplication, startEditorBrowser } from "../../ui-editor/shared";

test("copy preserves the selected main and compiler, then survives archive, trash and restore", async () => {
  await using app = await startEditorApplication();
  await using browser = await startEditorBrowser();
  await using actor = await authenticatedContext(browser, app, { email: "mai@quire.local" });
  const page = await actor.context.newPage();
  const projects = app.application.runtime.services.get("projects");
  if (!(projects instanceof CoreProjects)) throw new TypeError("Expected native project service");
  const original = await projects.createFromFiles(fixtureIds.mai, {
    name: "Meeting notes", mainPath: "paper.tex", engine: "xelatex", environmentId: fixtureIds.environment,
    draft: true, stopOnFirstError: true,
    entries: ["appendix.tex", "paper.tex"].map(path => ({
      path, bytes: new TextEncoder().encode(`\\documentclass{article}\n\\begin{document}\n${path}\n\\end{document}\n`),
    })),
  });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await openProjects(page);
  await button("Project actions for Latent Dynamics Note").click();
  expect(await button("Rename").count()).toBe(0);
  await button("Close dialog").click();
  await button("Project actions for Meeting notes").click();
  await button("Rename").waitFor();
  const copied = page.waitForResponse(r => new URL(r.url()).pathname === `/api/projects/${original.id}/copy`);
  await button("Make a copy").click();
  const copy = editorValue(resultSchema(endpoints.projectCopy.output).parse(await (await copied).json()));
  expect(copy.name).toBe("Copy of Meeting notes");
  expect(copy.settings.mainFileId).not.toBe(original.settings.mainFileId);
  expect(copy.settings).toEqual({ ...original.settings, mainFileId: copy.settings.mainFileId });
  await page.getByRole("textbox", { name: "Source: paper.tex", exact: true }).waitFor();
  await button("Projects").click();
  const select = page.getByRole("checkbox", { name: `Select ${copy.name}`, exact: true });
  for (const [action, list] of [["Archive", "Archived"], ["Move to trash", "Trash"]] as const) {
    await select.check();
    await button(action).click();
    await select.waitFor({ state: "hidden" });
    await button(list).click();
    await select.check();
    await button("Restore").click();
    await select.waitFor({ state: "hidden" });
    await button("All projects").click();
    await button(copy.name).waitFor();
  }
  await page.reload({ waitUntil: "domcontentloaded" });
  await button(copy.name).click();
  const source = page.getByRole("textbox", { name: "Source: paper.tex", exact: true });
  await source.waitFor();
  expect(await source.innerText()).toContain("paper.tex");
}, 120_000);

test("identically titled projects have matching, distinct choices on the dashboard and in settings", async () => {
  await using app = await startEditorApplication();
  await using browser = await startEditorBrowser();
  await using owner = await authenticatedContext(browser, app, { viewport: { width: 390, height: 844 } });
  const projects = app.application.runtime.services.get("projects");
  if (!(projects instanceof CoreProjects)) throw new TypeError("Expected native project service");
  const labels = [];
  for (let i = 0; i < 2; i++) {
    const project = await projects.create(fixtureIds.kien, { name: "Meeting notes", origin: { kind: "blank" } });
    labels.push(`Meeting notes · ${project.id.slice(0, 8)}`);
  }
  const page = await owner.context.newPage();
  await openProjects(page);
  for (const name of labels) await page.getByRole("button", { name, exact: true }).waitFor();
  await page.getByRole("button", { name: "Account settings" }).click();
  await page.getByRole("menuitem", { name: "Settings", exact: true }).click();
  for (const [tab, field] of [["MCP credentials", "Project"], ["Billing", "Project for applicable limits"],
    ["Git & integrations", "Dropbox policy scope"]] as const) {
    await page.getByRole("link", { name: tab, exact: true }).click();
    const choices = page.getByRole("combobox", { name: field, exact: true }).locator("option");
    for (const label of labels) await choices.filter({ hasText: label }).waitFor({ state: "attached" });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
}, 90_000);
