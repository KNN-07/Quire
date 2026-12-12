import { afterAll, beforeAll, expect, test } from "bun:test";
import { endpoints, resultSchema } from "@quire/contracts";
import { editorValue } from "../../../apps/web/src/features/editor/shared";
import { fixtureIds } from "../../fixtures/foundation";
import { authenticatedContext, nextApplicationEvent, projectDocument, startEditorApplication, startEditorBrowser } from "../shared";
import type { EditorApplication, EditorBrowser } from "../shared";
import { openSurface } from "./actual-browser";

const resources = new AsyncDisposableStack();
const scope = { projectId: fixtureIds.project, fileId: fixtureIds.mainFile, branch: "main" };
const projectPath = `/api/projects/${scope.projectId}`;
let app: EditorApplication;
let browser: EditorBrowser;
beforeAll(async () => {
  try {
    app = resources.use(await startEditorApplication());
    browser = resources.use(await startEditorBrowser());
  } catch (cause) { await resources.disposeAsync(); throw cause; }
}, 90_000);
afterAll(async () => { await resources.disposeAsync(); }, 30_000);

async function openEditor() {
  const actor = await authenticatedContext(browser, app, { viewport: { width: 1280, height: 800 } });
  try {
    const page = await actor.context.newPage();
    page.setDefaultTimeout(15_000);
    await openSurface(page, { path: `/projects/${scope.projectId}/edit`, selector: '.qe-main .cm-content[contenteditable="true"]' });
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    return { page, button, async [Symbol.asyncDispose]() { await actor[Symbol.asyncDispose](); } };
  } catch (cause) { await actor[Symbol.asyncDispose](); throw cause; }
}

test("cancelling a failed file creation clears its source and validation before the next dialog", async () => {
  await using editor = await openEditor();
  const { page, button } = editor;
  const files = page.getByRole("region", { name: "Files", exact: true });
  const open = async () => {
    await files.getByLabel("File actions").click();
    await button("New file").click();
  };
  await open();
  await page.getByLabel("Project path").fill("main.tex");
  await page.getByLabel("Initial source").fill("Cancelled draft");
  await button("Create").click();
  await files.getByRole("alert").waitFor();
  expect(await page.getByLabel("Initial source").inputValue()).toBe("Cancelled draft");
  await button("Cancel").click();
  expect(await files.getByRole("alert").count()).toBe(0);
  await open();
  expect(await page.getByLabel("Initial source").inputValue()).toBe("");
  expect(await page.getByLabel("Project path").inputValue()).toBe("");
  await button("Cancel").click();
}, 60_000);

test("project search clears old results and errors when the query or search options change", async () => {
  await using editor = await openEditor();
  const { page, button } = editor;
  await button("Project search").click();
  const panel = page.getByRole("region", { name: "Project search", exact: true });
  const input = panel.getByRole("searchbox");
  await input.fill("documentclass");
  await button("Search").click();
  const result = panel.getByRole("button", { name: /main\.tex:1:/ });
  await result.waitFor();
  await panel.getByTitle("Regular expression").click();
  expect(await result.count()).toBe(0);
  await input.fill("[");
  await button("Search").click();
  await panel.getByRole("alert").waitFor();
  expect(await result.count()).toBe(0);
  await input.fill("documentclass");
  expect(await panel.getByRole("alert").count()).toBe(0);
  await button("Search").click();
  await result.click();
  await button("Ln 1, Col 2").waitFor();
}, 60_000);

test("renaming alone omits compiler settings and preserves the persisted environment", async () => {
  await using editor = await openEditor();
  const { page, button } = editor;
  const before = await page.request.get(projectPath, { params: { branch: scope.branch } });
  const project = editorValue(resultSchema(endpoints.projectGet.output).parse(await before.json()));
  await button("Project settings").click();
  const name = "Authoring controls project";
  await page.getByLabel("Project name", { exact: true }).fill(name, { timeout: 60_000 });
  const save = button("Save project settings");
  if (await page.getByText(/This TeX environment is unavailable/).isVisible()) {
    const draft = page.getByRole("checkbox", { name: /Draft mode/ });
    await draft.click();
    expect(await save.isDisabled()).toBe(true);
    await draft.click();
  }
  let patch: unknown;
  await page.route(projectPath, async route => {
    if (route.request().method() === "PATCH") patch = route.request().postDataJSON();
    await route.continue();
  });
  const [response] = await Promise.all([
    page.waitForResponse(item => item.request().method() === "PATCH" && new URL(item.url()).pathname === projectPath),
    save.click(),
  ]);
  expect(patch).toEqual({ name, expectedVersion: project.version });
  const saved = editorValue(resultSchema(endpoints.projectPatch.output).parse(await response.json()));
  expect(saved.name).toBe(name);
  expect(saved.settings).toEqual(project.settings);
  await page.getByRole("navigation", { name: "Breadcrumb" }).getByText(name).waitFor();
}, 90_000);

test("language actions do not intercept source tools, and symbols preserve TeX boundaries and Visual order", async () => {
  await using editor = await openEditor();
  const { page, button } = editor;
  const source = page.getByRole("textbox", { name: "Source: main.tex" });
  const saved = async (action: () => Promise<void>) => {
    using event = nextApplicationEvent(app, entry => entry.topic === "document.saved"
      && entry.aggregateId === scope.projectId && entry.payload.resourceId === scope.fileId);
    await Promise.all([event.promise, action()]);
    return (await projectDocument(page.context(), scope)).text;
  };
  await button("Assistant").click();
  await source.press("Control+Home");
  await source.press("Shift+End");
  await page.getByRole("toolbar", { name: "Contextual language actions" }).waitFor();
  await page.locator('summary[aria-label="Source actions"]').click();
  await button("Code Check").click();
  const check = page.getByRole("complementary", { name: "Code Check" });
  await check.getByRole("button", { name: "Close", exact: true }).click();
  await source.press("Control+a");
  const text = "\\documentclass{article}\n\\begin{document}\n$x$\n\\end{document}";
  expect(await saved(() => page.keyboard.insertText(text))).toBe(text);
  await source.press("Control+Home");
  await source.press("ArrowDown");
  await source.press("ArrowDown");
  await source.press("ArrowRight");
  await button("Symbols").click();
  const withAlpha = text.replace("$x$", "$\\alpha x$");
  expect(await saved(() => button("Insert \\alpha").click())).toBe(withAlpha);
  await source.press("Control+Home");
  await button("Visual").click();
  await page.getByRole("region", { name: "Visual editor" }).waitFor();
  const boundary = "\\begin{document}";
  const search = page.getByRole("textbox", { name: "Search symbols" });
  await search.fill("triangleq");
  const withPackage = withAlpha.replace(boundary, "\\usepackage{amssymb}\n" + boundary + "\\triangleq");
  expect(await saved(() => button("Insert \\triangleq with amssymb").click())).toBe(withPackage);
  await search.fill("gamma");
  expect(await saved(() => button("Insert \\gamma").click())).toBe(withPackage.replace("\\triangleq", "\\triangleq\\gamma"));
}, 90_000);

test("clearing a visual table cell preserves keyboard focus and spaces between words", async () => {
  await using editor = await openEditor();
  const { page, button } = editor;
  await button("Visual").click();
  await button("Add paragraph").click();
  await button("Table").click();
  const cell = page.getByRole("textbox", { name: "Row 1 column 2", exact: true });
  await cell.press("Control+a");
  await page.keyboard.press("Backspace");
  expect(await cell.evaluate(element => element === document.activeElement)).toBe(true);
  await page.keyboard.insertText("Data");
  await page.keyboard.press("Space");
  await page.keyboard.insertText("set");
  expect(await cell.inputValue()).toBe("Data set");
  await button("Code").click();
  const source = page.getByRole("textbox", { name: "Source: main.tex" });
  expect(await source.innerText()).toContain("Column 1 & Data set");
}, 60_000);

test("both language selectors update the open editor and retain the sidebar's unsaved dictionary", async () => {
  await using editor = await openEditor();
  const { page, button } = editor;
  await page.getByRole("combobox", { name: "Editor tool" }).selectOption("preferences");
  const sidebar = page.getByRole("region", { name: "Interface preferences", exact: true });
  const language = sidebar.getByRole("combobox", { name: "Interface language", exact: true });
  const words = sidebar.getByLabel("Custom dictionary words");
  await words.fill("Uncommitted");
  await page.locator('summary[aria-label="Source actions"]').click();
  await button("Source preferences").click();
  await page.locator("select[name=interfaceLanguage]").selectOption("vi");
  await page.getByRole("heading", { name: "Tùy chọn", exact: true }).waitFor();
  await sidebar.locator("select[aria-label='Interface language']:has(option[value=vi]:checked)").waitFor();
  expect(await words.inputValue()).toBe("Uncommitted");
  await language.selectOption("en");
  await button("Save interface language").click();
  await page.getByRole("heading", { name: "Preferences", exact: true }).waitFor();
  expect(await page.locator("select[name=interfaceLanguage]").inputValue()).toBe("en");
  expect(await page.locator("html").getAttribute("lang")).toBe("en");
}, 60_000);

test("switching back to Editing clears the Visual restriction and retains the private draft", async () => {
  await using editor = await openEditor();
  const { page, button } = editor;
  const source = page.getByRole("textbox", { name: "Source: main.tex" });
  await button("Suggesting").click();
  await source.press("Control+End");
  await page.keyboard.insertText("% unsubmitted");
  await button("Visual").click();
  const warning = page.getByText(/Switch to Editing in Source before using Visual/);
  await warning.waitFor();
  await button("Editing").click();
  await warning.waitFor({ state: "hidden" });
  await button("Visual").click();
  await page.getByRole("region", { name: "Visual editor" }).waitFor();
  expect((await projectDocument(page.context(), scope)).text).not.toContain("% unsubmitted");
  await button("Code").click();
  await button("Suggesting").click();
  expect(await page.getByLabel("Retained proposal draft").inputValue()).toContain("% unsubmitted");
}, 60_000);
