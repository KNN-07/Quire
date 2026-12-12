import { expect, test } from "bun:test";
import { fixtureIds as ids } from "../../fixtures/foundation";
import { authenticatedContext, nextApplicationEvent, startEditorApplication, startEditorBrowser } from "../shared";

test("editor branch feedback, contextual diff and commit stay in sync with the actual editor", async () => {
  await using app = await startEditorApplication();
  await using browser = await startEditorBrowser();
  await using actor = await authenticatedContext(browser, app, { email: "mai@quire.local" });
  const page = await actor.context.newPage();
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await page.goto(`/projects/${ids.project}/git`, { waitUntil: "domcontentloaded" });
  await button("New branch").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Branch name").fill("bad name");
  const rejected = page.waitForResponse(response => response.request().method() === "POST"
    && new URL(response.url()).pathname.endsWith("/git/branches"));
  await dialog.getByRole("button", { name: "Create branch" }).click();
  expect((await rejected).status()).toBe(422);
  expect(await dialog.getByRole("alert").innerText()).toContain("valid Git branch name");

  await dialog.getByLabel("Branch name").fill("paper/revision");
  await dialog.getByRole("button", { name: "Create branch" }).click();
  await page.locator('.cm-content[contenteditable="true"]').waitFor();
  await page.getByRole("textbox", { name: "Source: main.tex" }).press("ControlOrMeta+End");
  using saved = nextApplicationEvent(app, event => event.topic === "document.saved" && event.aggregateId === ids.project);
  const line = "% edit with trailing spaces  ";
  await page.keyboard.insertText(line + "\n");
  await saved.promise;
  await button("Git").click();
  await page.locator(".git-hunk").waitFor();
  for (const layout of ["Unified", "Split"]) {
    await button(layout).click();
    expect(await page.locator(".git-line--add code").allTextContents()).toEqual([line]);
    expect(await page.locator(".git-line--delete").count()).toBe(0);
  }
  await button("Stage hunk").click();
  await page.getByLabel("Commit message").fill("Edit on the topic branch");
  using committed = nextApplicationEvent(app, event => event.topic === "git.changed" && event.aggregateId === ids.project);
  await button("Commit 1 hunk").click();
  await committed.promise;
  await button("paper/revision ↑1 ↓0").waitFor();
  expect(await page.getByLabel("Commit message").inputValue()).toBe("");
  expect(await page.locator(".qe-rail-button[aria-label=Git] .qe-count").count()).toBe(0);
  const contents = await app.application.runtime.repositories.read(ids.project, ["show", "paper/revision:main.tex"]);
  expect(new TextDecoder().decode(contents)).toEndWith(line + "\n");
}, 120_000);
