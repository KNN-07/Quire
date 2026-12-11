import { afterAll, beforeAll, expect, test } from "bun:test";
import { endpoints } from "@quire/contracts";
import { fixtureIds } from "../../fixtures/foundation";
import { authenticatedContext, nextApplicationEvent, projectDocument, startEditorApplication, startEditorBrowser } from "../shared";
import type { EditorApplication, EditorBrowser } from "../shared";

const resources = new AsyncDisposableStack();
let app: EditorApplication;
let browser: EditorBrowser;
beforeAll(async () => {
  try {
    app = resources.use(await startEditorApplication());
    browser = resources.use(await startEditorBrowser());
    console.info("ASSEMBLY_VIM_OWNED", { root: app.dataDir, web: app.url.origin, api: app.apiUrl.origin });
  } catch (cause) { await resources.disposeAsync(); throw cause; }
}, 90_000);
afterAll(async () => {
  await resources.disposeAsync();
  console.info("ASSEMBLY_VIM_CLOSED", { root: app.dataDir, web: app.url.origin, api: app.apiUrl.origin });
}, 90_000);

for (const autocomplete of [true, false]) {
  test(`Vim normal-mode undo reverts persisted source in the assembled editor with autocomplete ${autocomplete ? "on" : "off"}`, async () => {
    // Given the assembled editor route at 2560 with the actor's persisted Vim binding.
    await using actor = await authenticatedContext(browser, app, { viewport: { width: 2560, height: 1440 } });
    const scope = { projectId: fixtureIds.project, fileId: fixtureIds.mainFile, branch: "main" };
    const configured = await actor.context.request.patch(endpoints.preferencesPatch.path, {
      headers: { origin: app.url.origin, "x-csrf-token": actor.session.csrfToken },
      data: { expectedVersion: actor.session.preferences.version, bindings: "vim", autocomplete },
    });
    expect(configured.ok()).toBe(true);
    const page = await actor.context.newPage();
    page.setDefaultTimeout(12_000);
    await page.goto(`/projects/${fixtureIds.project}/edit`);
    const source = page.getByRole("textbox", { name: "Source: main.tex", exact: true });
    const before = (await projectDocument(actor.context, scope)).text;
    const savedFile = (event: Parameters<Parameters<typeof nextApplicationEvent>[1]>[0]) =>
      event.topic === "document.saved" && event.aggregateId === fixtureIds.project && event.payload.resourceId === fixtureIds.mainFile;
    // When insert-mode text is saved, then Escape and `u` run in normal mode.
    await source.click();
    await source.press("i");
    {
      using inserted = nextApplicationEvent(app, savedFile);
      await Promise.all([inserted.promise, page.keyboard.insertText("KEYMAP-PROOF")]);
    }
    expect((await projectDocument(actor.context, scope)).text).toContain("KEYMAP-PROOF");
    {
      using undone = nextApplicationEvent(app, savedFile);
      await source.press("Escape");
      await Promise.all([undone.promise, source.press("u")]);
    }
    // Then the collaborative history restores the authoritative bytes without typing `u`.
    expect((await projectDocument(actor.context, scope)).text).toBe(before);
    expect(await page.locator(".cm-content").innerText()).not.toContain("KEYMAP-PROOF");
  }, 60_000);
}
