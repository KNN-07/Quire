import { expect, test } from "bun:test";
import { fixtureIds } from "../../fixtures/foundation";
import { authenticatedContext, startEditorApplication, startEditorBrowser } from "../shared";

test("accepting a shorter replacement clears the old selection before another comment or proposal", async () => {
  await using app = await startEditorApplication();
  await using browser = await startEditorBrowser();
  await using owner = await authenticatedContext(browser, app);
  const page = await owner.context.newPage();
  await page.goto(`/projects/${fixtureIds.project}/review`, { waitUntil: "domcontentloaded" });
  const source = page.getByRole("textbox", { name: "Source: main.tex", exact: true });
  await page.locator('.cm-content[contenteditable="true"]').waitFor();
  const original = await source.innerText();
  const offset = original.indexOf("article");
  expect(offset).toBeGreaterThan(0);
  await source.press("ControlOrMeta+Home");
  for (let i = 0; i < offset; i++) await source.press("ArrowRight");
  for (let i = 0; i < "article".length; i++) await source.press("Shift+ArrowRight");
  await page.getByLabel("Comment on 7 selected characters").waitFor();
  const replacement = page.getByLabel("Replacement text", { exact: true });
  await replacement.fill("book");
  await page.getByRole("button", { name: "Propose replacement", exact: true }).click();
  await page.getByRole("button", { name: "Accept", exact: true }).click();
  await page.getByLabel("Project comment", { exact: true }).waitFor();
  expect(await replacement.isDisabled()).toBe(true);
  expect(await source.innerText()).toContain("{book}");
}, 90_000);
