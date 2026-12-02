import { expect, test } from "bun:test";
import { endpoints } from "@quire/contracts";
import * as Y from "yjs";
import { retainedSourceKey } from "../../../apps/web/src/features/editor/source/recovery";
import { CoreProjects } from "../../../services/core/base";
import { fixtureIds } from "../../fixtures/foundation";
import { authenticateApi, authenticatedContext, projectDocument, startEditorApplication, startEditorBrowser } from "../shared";
import { openSurface, surfaceSignal } from "./actual-browser";
import { assemblyAssistant } from "./assistant-fixture";

test("retains genuine unacknowledged source through an epoch replacement and explicit recovery", async () => {
  // Given actual authoring and a real branch lease held before the local edit.
  await using setup = await assemblyAssistant();
  const { app, owner, context, page } = setup;
  const scope = { projectId: fixtureIds.project, branch: "main" };
  const sourceScope = { ...scope, fileId: fixtureIds.mainFile };
  await openSurface(page, { path: `/projects/${fixtureIds.project}/edit`, selector: '.qe-main .cm-content[contenteditable="true"]' });
  const projects = app.application.runtime.services.get("projects");
  if (!(projects instanceof CoreProjects)) throw new TypeError("Actual core projects required");
  const before = await projectDocument(context, sourceScope);
  const marker = `\n% genuinely unacknowledged Unicode 😀 ${crypto.randomUUID()}\n`;
  const localText = before.text + marker;
  const serverText = "\\documentclass{article}\n\\begin{document}\nNEW SERVER EPOCH\n\\end{document}\n";
  const replacement = new Y.Doc();
  replacement.getText("source").insert(0, serverText);
  const recovered = await surfaceSignal(page, '.qe-status [data-save-state="recovery"]');
  try {
    await projects.serialized(scope, async lease => {
      const files = await projects.listFiles(scope);
      const revision = (await projects.getBranch(scope)).revision;
      const saving = await surfaceSignal(page, '.qe-status [data-save-state="saving"]');
      await page.getByRole("textbox", { name: "Source: main.tex", exact: true }).press("ControlOrMeta+End");
      await page.keyboard.insertText(marker);
      await saving.observed;
      // The native update is queued behind this lease; no timer, mocked socket or lost-ack shim.
      expect((await projects.loadDocument(scope, fixtureIds.mainFile)).text).toBe(before.text);
      await projects.commitSource({ lease, actorId: owner.user.id, scope, expectedRevision: revision,
        inputs: files.map(file => file.id === fixtureIds.mainFile
          ? { file: { ...file, version: { ...file.version, epoch: file.version.epoch + 1 } }, document: replacement } : { file }),
      });
    });
    await recovered.observed;
  } finally { replacement.destroy(); }
  // When the real old-epoch update is rejected, Assistant exposes the exact retained local text.
  expect(await page.getByRole("textbox", { name: "Source: main.tex", exact: true }).getAttribute("contenteditable")).toBe("false");
  await page.locator(".qa-assistant__recovery summary").click();
  expect(await page.locator(".qa-assistant__recovery pre").textContent()).toBe(localText);
  expect((await projectDocument(context, sourceScope)).text).toBe(serverText);
  await page.screenshot({ path: `${setup.evidence}/genuine-pending-recovery.png` });
  const reopened = await surfaceSignal(page, '.qe-main .cm-content[contenteditable="true"]');
  await page.locator(".qa-assistant__header").getByRole("button", { name: "Refresh", exact: true }).click();
  await reopened.observed;
  // Then the new authoritative document opens without losing or rebasing the old pending source.
  const retained = page.getByRole("textbox", { name: "Retained source: main.tex", exact: true });
  await page.locator(".qe-message summary").click();
  const displayedText = localText.replace(/\r\n?/gu, "\n");
  expect(await retained.textContent()).toBe(localText);
  expect(await retained.inputValue()).toBe(displayedText);
  const discard = await surfaceSignal(page, "dialog[open]");
  await page.getByRole("button", { name: "Discard recovery copy…", exact: true }).click();
  await discard.observed;
  await page.getByRole("dialog", { name: "Discard recovery copy?", exact: true }).getByRole("button", { name: "Cancel", exact: true }).click();
  expect(await retained.inputValue()).toBe(displayedText);
  expect((await projectDocument(context, sourceScope)).text).toBe(serverText);
  expect(setup.errors).toEqual([]);
  await page.screenshot({ path: `${setup.evidence}/retained-source-after-reopen.png` });
}, 120_000);

test("keeps a memory-only tracked draft mounted on expiry and restores it after retry", async () => {
  await using app = await startEditorApplication();
  await using browser = await startEditorBrowser();
  await using reviewer = await authenticatedContext(browser, app, { email: "sam@quire.local" });
  const page = await reviewer.context.newPage();
  const scope = { projectId: fixtureIds.project, branch: "main", fileId: fixtureIds.mainFile };
  const path = `/projects/${scope.projectId}/edit`;
  const before = await projectDocument(reviewer.context, scope);
  const marker = "% private draft retained on expiry";
  const draft = before.text + marker;
  const displayedDraft = draft.replace(/\r\n?/gu, "\n");
  await openSurface(page, { path, selector: '.q-source-panel[data-tracking-state="ready"]' });
  await page.evaluate(() => {
    const descriptor = Object.getOwnPropertyDescriptor(Storage.prototype, "setItem");
    if (!descriptor) throw new Error("Expected native tab storage");
    Object.defineProperty(Storage.prototype, "setItem", { ...descriptor, value(this: Storage, key: string, value: string) {
      if (this === sessionStorage && key.startsWith("quire.source-proposal.")) throw new DOMException("Fixture quota exhausted", "QuotaExceededError");
      Reflect.apply(descriptor.value, this, [key, value]);
    } });
    window.addEventListener("restore-tracking-storage", () => { Object.defineProperty(Storage.prototype, "setItem", descriptor); }, { once: true });
  });
  await page.getByRole("button", { name: "Track changes off", exact: true }).click();
  const source = page.getByRole("textbox", { name: "Source: main.tex", exact: true });
  await source.press("ControlOrMeta+End");
  await page.keyboard.insertText(marker);
  expect(await page.getByLabel("Retained proposal draft").inputValue()).toBe(displayedDraft);
  expect(await page.evaluate(() => Object.keys(sessionStorage).some(key => key.startsWith("quire.source-proposal.")))).toBe(false);
  expect((await projectDocument(reviewer.context, scope)).text).toBe(before.text);
  const signedOut = await reviewer.context.request.post(endpoints.authLogout.path, {
    headers: { origin: app.url.origin, "x-csrf-token": reviewer.session.csrfToken }, data: {},
  });
  expect(signedOut.status()).toBe(200);
  const retry = page.getByRole("button", { name: "Retry saving recovery copies", exact: true });
  await retry.waitFor();
  expect(new URL(page.url()).pathname).toBe(path);
  await page.getByText("Unsaved local source retained: main.tex", { exact: true }).click();
  expect(await page.getByLabel("Retained source: main.tex").inputValue()).toBe(displayedDraft);
  await page.evaluate(() => window.dispatchEvent(new Event("restore-tracking-storage")));
  await retry.click();
  await page.waitForURL(url => url.pathname === "/sign-in");
  const stored = await page.evaluate(() => Object.entries(sessionStorage).find(([key]) => key.startsWith("quire.source-proposal."))?.[1]);
  expect(stored).toContain(JSON.stringify(draft));
  await page.getByLabel("Email", { exact: true }).fill("sam@quire.local");
  await page.getByLabel("Password", { exact: true }).fill(app.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByText("Recover complete draft text", { exact: true }).click();
  expect(await page.getByLabel("Retained proposal draft").inputValue()).toBe(displayedDraft);
  expect((await projectDocument(reviewer.context, scope)).text).toBe(before.text);
}, 120_000);

test("switches recovery copies when another tab changes the signed-in account", async () => {
  await using setup = await assemblyAssistant();
  const { app, context, page } = setup;
  const scope = { projectId: fixtureIds.project, branch: "main" };
  const ownerKey = retainedSourceKey(fixtureIds.kien, scope);
  const editorKey = retainedSourceKey(fixtureIds.mai, scope);
  const copy = (text: string) => JSON.stringify([{
    key: crypto.randomUUID(), file: { id: fixtureIds.mainFile, path: "main.tex" }, text,
  }]);
  const ownerCopy = copy("owner private recovery");
  const editorCopy = copy("editor private recovery");
  await page.addInitScript(entries => {
    for (const [key, value] of Object.entries(entries)) sessionStorage.setItem(key, value);
  }, { [ownerKey]: ownerCopy, [editorKey]: editorCopy });
  await openSurface(page, { path: `/projects/${scope.projectId}/edit`, selector: '.qe-main .cm-content[contenteditable="true"]' });
  const summary = page.getByText("Unsaved local source retained: main.tex", { exact: true });
  const retained = page.getByLabel("Retained source: main.tex");
  await summary.click();
  expect(await retained.inputValue()).toBe("owner private recovery");
  const otherTab = await context.newPage();
  const newActor = await authenticateApi(app, "mai@quire.local");
  await otherTab.context().addCookies([newActor.cookie]);
  await page.locator(".qa-assistant__header").getByRole("button", { name: "Refresh", exact: true }).click();
  await page.locator('textarea[aria-label="Retained source: main.tex"]').filter({ hasText: "editor private recovery" }).waitFor({ state: "attached" });
  await summary.click();
  expect(await retained.inputValue()).toBe("editor private recovery");
  expect(await page.getByText("owner private recovery", { exact: true }).count()).toBe(0);
  expect(await page.evaluate(key => sessionStorage.getItem(key), ownerKey)).toBe(ownerCopy);
}, 120_000);

test("opens source with an unreadable recovery record and only removes it on confirmed discard", async () => {
  await using app = await startEditorApplication();
  await using browser = await startEditorBrowser();
  await using owner = await authenticatedContext(browser, app, { permissions: ["clipboard-read", "clipboard-write"] });
  const page = await owner.context.newPage();
  const scope = { projectId: fixtureIds.project, branch: "main" };
  const key = retainedSourceKey(fixtureIds.kien, scope);
  const raw = '{"truncated":"local source';
  await page.addInitScript(entry => sessionStorage.setItem(entry.key, entry.raw), { key, raw });
  await openSurface(page, { path: `/projects/${scope.projectId}/edit`, selector: '.qe-main .cm-content[contenteditable="true"]' });
  await page.getByText("Recovery record preserved but unreadable", { exact: true }).click();
  expect(await page.getByLabel("Raw recovery record").inputValue()).toBe(raw);
  await page.getByRole("button", { name: "Copy raw record", exact: true }).click();
  await page.waitForFunction(async expected => await navigator.clipboard.readText() === expected, raw);
  await page.getByRole("button", { name: /Discard recovery copy/u }).click();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  expect(await page.evaluate(name => sessionStorage.getItem(name), key)).toBe(raw);
  await page.getByRole("button", { name: /Discard recovery copy/u }).click();
  await page.getByRole("button", { name: "Discard copy", exact: true }).click();
  await page.getByLabel("Raw recovery record").waitFor({ state: "detached" });
  expect(await page.evaluate(name => sessionStorage.getItem(name), key)).toBeNull();
}, 120_000);

test("captures pending edits to the previous file when a workspace refresh replaces the transport", async () => {
  await using setup = await assemblyAssistant();
  const { app, owner, page } = setup;
  const scope = { projectId: fixtureIds.project, branch: "main" };
  const projects = app.application.runtime.services.get("projects");
  if (!(projects instanceof CoreProjects)) throw new TypeError("Actual core projects required");
  const files = await projects.listFiles(scope);
  const second = files.find(file => file.path === "refs.bib");
  if (!second) throw new Error("Expected editable bibliography");
  const before = await projects.loadDocument(scope, fixtureIds.mainFile);
  const marker = "% edited while the bibliography opens";
  const local = before.text + marker;
  await openSurface(page, { path: `/projects/${scope.projectId}/edit`, selector: '.qe-main .cm-content[contenteditable="true"]' });
  const release = Promise.withResolvers<void>();
  const url = `**/api/projects/${scope.projectId}/files/${second.id}/document?*`;
  await page.route(url, async route => { await release.promise; await route.continue(); }, { times: 1 });
  const replacement = new Y.Doc();
  replacement.getText("source").insert(0, "server revision");
  try {
    await projects.serialized(scope, async lease => {
      await Promise.all([page.waitForRequest(url), page.getByRole("treeitem", { name: second.path, exact: true }).click()]);
      await page.getByRole("textbox", { name: "Source: main.tex", exact: true }).press("ControlOrMeta+End");
      await page.keyboard.insertText(marker);
      await page.locator('.qe-status [data-save-state="saving"]').waitFor();
      release.resolve();
      await page.getByRole("textbox", { name: `Source: ${second.path}`, exact: true }).waitFor();
      await projects.commitSource({ lease, actorId: owner.user.id, scope,
        expectedRevision: (await projects.getBranch(scope)).revision,
        inputs: files.map(file => file.id === fixtureIds.mainFile
          ? { file: { ...file, version: { ...file.version, epoch: file.version.epoch + 1 } }, document: replacement } : { file }),
      });
    });
  } finally { release.resolve(); replacement.destroy(); }
  await page.locator(".qa-assistant__header").getByRole("button", { name: "Refresh", exact: true }).click();
  await page.getByText("Unsaved local source retained: main.tex", { exact: true }).click();
  expect(await page.getByLabel("Retained source: main.tex").inputValue()).toBe(local.replace(/\r\n?/gu, "\n"));
  await page.getByRole("textbox", { name: `Source: ${second.path}`, exact: true }).waitFor({ timeout: 15_000 });
  expect((await projects.loadDocument(scope, fixtureIds.mainFile)).text).toBe("server revision");
}, 120_000);
