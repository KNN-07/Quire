import { expect, test } from "bun:test";
import { endpoints, resultSchema } from "@quire/contracts";
import { editorValue } from "../../../apps/web/src/features/editor/shared";
import { manifestFromProbe } from "../../../services/operations/environments/probe";
import { ManifestInputSchema } from "../../../services/operations/environments/model";
import { verifiedReport } from "../../operations/environments/image";
import { authenticatedContext, nextApplicationEvent, openProjects, startEditorApplication, startEditorBrowser } from "../shared";

test("an operator provisions Docker and an author creates, compiles, navigates and compares a paper", async () => {
  await using app = await startEditorApplication();
  await using browser = await startEditorBrowser();
  await using operator = await authenticatedContext(browser, app, { email: "operator@quire.local" });
  const admin = await operator.context.newPage();
  const manifest = manifestFromProbe({ id: crypto.randomUUID(), label: "Docker browser test", report: await verifiedReport() });
  await openProjects(admin);
  await admin.getByRole("button", { name: "Account settings" }).click();
  await admin.getByRole("menuitem", { name: "Server administration" }).click();
  await admin.getByRole("link", { name: "TeX Live images" }).click();
  await admin.getByLabel("Environment manifest").setInputFiles({
    name: "manifest.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(ManifestInputSchema.parse(manifest))),
  });
  await admin.getByRole("button", { name: "Register manifest" }).click();
  const row = admin.getByRole("row").filter({ hasText: manifest.label });
  await row.waitFor({ timeout: 150_000 });
  await row.getByRole("button", { name: "Set default" }).click();
  const dialog = admin.getByRole("dialog");
  expect(await dialog.getByRole("alert").count()).toBe(0);
  await dialog.getByRole("button", { name: "Set default" }).click();
  await row.getByText("Current default").waitFor();
  expect(await row.getByRole("button", { name: "Retire" }).isDisabled()).toBe(true);
  expect(await row.getByRole("button", { name: "Set default" }).isDisabled()).toBe(true);

  await using author = await authenticatedContext(browser, app, { viewport: { width: 1280, height: 800 } });
  const page = await author.context.newPage();
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await openProjects(page);
  await button("Account settings").click();
  await page.getByRole("menuitem", { name: "Settings", exact: true }).waitFor();
  expect(await page.getByRole("menuitem", { name: "Server administration" }).count()).toBe(0);
  await page.keyboard.press("Escape");
  await button("Blank project").click();
  await page.getByLabel("Start with an example document and introduction").check();
  await page.getByLabel("Project name", { exact: true }).fill("A two-page note");
  await page.getByRole("dialog").getByText(manifest.label, { exact: false }).first().waitFor();
  const created = page.waitForResponse(r => new URL(r.url()).pathname === endpoints.projectCreate.path && r.request().method() === "POST");
  await button("Create project").click();
  const project = editorValue(resultSchema(endpoints.projectCreate.output).parse(await (await created).json()));
  expect(project.settings.environmentId).toBe(manifest.id);
  const source = page.getByRole("textbox", { name: "Source: main.tex", exact: true });
  await page.locator('.cm-content[contenteditable="true"]').waitFor();
  if (await button("Assistant").getAttribute("aria-pressed") === "true") await button("Assistant").click();
  const revisions: number[] = [];
  for (const body of ["First page.", "First page.\n\\newpage\nSecond page."]) {
    await source.press("ControlOrMeta+a");
    using saved = nextApplicationEvent(app, event => event.topic === "document.saved" && event.aggregateId === project.id);
    await page.keyboard.insertText(`\\documentclass{article}\n\\begin{document}\n${body}\n\\end{document}\n`);
    const event = await saved.promise;
    if (event.topic !== "document.saved") throw new TypeError("Unexpected save event");
    const revision = event.payload.revision;
    revisions.push(revision);
    await page.locator(`[data-save-revision="${revision}"]`).waitFor();
    using compiled = nextApplicationEvent(app, e => e.topic === "job.changed" && e.aggregateId === project.id
      && !["queued", "running"].includes(e.payload.status), 90_000);
    await button("Recompile").click();
    expect(await compiled.promise).toMatchObject({ payload: { status: "succeeded" } });
    await page.getByText(`PDF is up to date. Source revision ${revision}.`).waitFor();
    await page.locator('canvas[data-rendered="true"]').waitFor();
  }

  await source.press("ControlOrMeta+Home");
  await source.press("ArrowDown");
  await source.press("ArrowDown");
  const sync = () => page.waitForResponse(response => new URL(response.url()).pathname.endsWith("/synctex"));
  const [forward] = await Promise.all([sync(), page.getByTitle("Jump from source to PDF").click()]);
  expect(forward.status()).toBe(200);
  const marker = page.getByLabel("Source location", { exact: true });
  await marker.waitFor();
  const position = await marker.evaluate(node => {
    if (!(node instanceof HTMLElement)) throw new TypeError("Expected a source marker on the PDF");
    return { x: node.offsetLeft + 1, y: node.offsetTop + 1 };
  });
  const [reverse] = await Promise.all([sync(), page.getByLabel("PDF page 1", { exact: true }).dblclick({ position })]);
  expect(reverse.status()).toBe(200);
  expect(editorValue(resultSchema(endpoints.synctex.output).parse(await reverse.json())))
    .toContainEqual(expect.objectContaining({ fileId: project.settings.mainFileId }));

  await page.getByRole("tab", { name: "PDF comparison" }).click();
  await page.getByLabel("From revision").locator("option").first().waitFor({ state: "attached" });
  for (const [index, label] of ["From revision", "To revision"].entries()) {
    const select = page.getByLabel(label, { exact: true });
    const options = await select.locator("option").allTextContents();
    expect(new Set(options).size).toBe(options.length);
    expect(await select.locator("option:checked").textContent()).toBe(`Revision ${revisions[index]}`);
  }
  for (const mode of ["side-by-side", "overlay"]) {
    await page.getByLabel("Comparison mode").selectOption(mode);
    await button("Compare PDFs").click();
    await button("Page 2").waitFor({ timeout: 120_000 });
    await button("Page 2").click();
    await button("View diff PDF").click();
    const comparison = page.getByRole("tabpanel").filter({ visible: true });
    await comparison.locator('canvas[aria-label="PDF page 2"][data-rendered="true"]').waitFor();
    await comparison.getByText(/Second page\./).waitFor();
    expect(await comparison.getByRole("spinbutton", { name: "Page" }).getAttribute("max")).toBe("2");
    expect(await comparison.getByLabel("Source location").count()).toBe(0);
    const [download] = await Promise.all([
      page.waitForEvent("download"), comparison.getByRole("link", { name: "Download diff PDF" }).click(),
    ]);
    expect(await download.failure()).toBeNull();
    await button("View page regions").click();
  }

  await button("Git").click();
  await button("Stage all").click();
  await button("Unstage all").waitFor();
  await page.getByRole("combobox", { name: "Compare", exact: true }).selectOption("staged");
  await button("Rendered PDF").click();
  using rendered = nextApplicationEvent(app, e => e.topic === "operation.changed" && e.aggregateId === project.id
    && !["queued", "running"].includes(e.payload.status), 120_000);
  await button("Render comparison").click();
  expect(await rendered.promise).toMatchObject({ payload: { status: "succeeded" } });
  await button("Check result").click();
  await button("Download comparison PDF").waitFor();
  await button("Unstage all").click();
  await button("Stage all").waitFor();
  expect(await button("Download comparison PDF").count()).toBe(0);
  expect(await button("Render comparison").isDisabled()).toBe(true);
  await button("Stage all").click();
  await page.getByLabel("Compile staged tree before commit").check();
  await page.getByLabel("Commit message").fill("Compile before publishing");
  using committed = nextApplicationEvent(app, e => e.topic === "git.changed" && e.aggregateId === project.id, 90_000);
  await button("Commit 1 hunk").click();
  await committed.promise;
  await page.getByText("Working tree clean", { exact: true }).waitFor();
  const contents = await app.application.runtime.repositories.read(project.id, ["show", "main:main.tex"]);
  expect(new TextDecoder().decode(contents)).toContain("Second page.");
  expect(errors).toEqual([]);
}, 360_000);
