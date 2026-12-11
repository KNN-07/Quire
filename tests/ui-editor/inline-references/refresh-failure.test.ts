import { expect, test } from "bun:test";
import { endpoints, resultSchema } from "@quire/contracts";
import { editorValue } from "../../../apps/web/src/features/editor/shared";
import { bibliographyKeys } from "../../../apps/web/src/features/editor/tools/insertion";
import { authenticatedContext, nextApplicationEvent, projectDocument, waitForRenderedText } from "../shared";
import { createProject, responseAfter } from "../tools/helpers";
import { openSurface, surfaceSignal } from "../assembly/actual-browser";
import { remoteFixture } from "./fixture";

const success = "Inserted citation key in the existing command.";

test("a failed workspace refresh after Enter insertion keeps the durable success receipt", async () => {
  // Given: an editor at 2560 wide with an owned Crossref vendor and a real search result.
  await using setup = await remoteFixture();
  await using actor = await authenticatedContext(setup.browser, setup.app);
  const project = await createProject(actor, { name: "P71 refresh failure", origin: setup.app.url.origin });
  const scope = { projectId: project.id, branch: "main", fileId: project.settings.mainFileId };
  const page = await actor.context.newPage();
  await page.setViewportSize({ width: 2560, height: 1440 });
  await openSurface(page, { path: `/projects/${project.id}/edit`, selector: ".qe-main .cm-content" });
  await page.locator(".q-source-references summary").click();
  await page.getByLabel("Inline reference provider").selectOption("crossref");
  await page.getByRole("button", { name: "Done configuring references" }).click();
  const source = page.getByRole("textbox", { name: "Source: main.tex", exact: true });
  await source.press("ControlOrMeta+Home");
  const shown = await surfaceSignal(page, ".cm-tooltip-autocomplete [role=option]");
  using saved = nextApplicationEvent(setup.app, event => event.topic === "document.saved" && event.aggregateId === project.id);
  const searched = await responseAfter(page, { path: "/api/references/search", method: "GET" }, () =>
    page.keyboard.insertText("\\cite{refresh"));
  const publication = editorValue(resultSchema(endpoints.referencesSearch.output).parse(await searched.json())).items[0];
  if (!publication) throw new TypeError("Actual provider result required.");
  const key = bibliographyKeys(publication.bibtex)[0]?.key;
  if (!key) throw new TypeError("Actual citation key required.");
  await shown.observed;
  await saved.promise;
  // CodeMirror ignores Enter within 75 ms of the completion opening.
  await Bun.sleep(150);
  // Abort only the workspace GET that follows the retained success receipt.
  let refreshAborted = false;
  await page.route(url => url.pathname === `/api/projects/${project.id}`, async route => {
    const retained = await page.evaluate(text =>
      sessionStorage.getItem("quire:inline-reference-receipt")?.includes(text) === true, success);
    if (!retained || refreshAborted) return route.continue();
    refreshAborted = true;
    await route.abort("failed");
  });

  // When: Enter accepts the suggestion and the following refresh fails in transport.
  const copied = await responseAfter(page, { path: `/api/projects/${project.id}/citations`, method: "POST" }, () =>
    source.press("Enter"));
  expect(copied.status()).toBe(200);
  await waitForRenderedText(page, "The file list did not refresh");

  // Then: the visible notice keeps the success and names the refresh failure separately.
  expect(refreshAborted).toBe(true);
  const notice = (await page.locator(".q-source-notice").allTextContents()).join("\n");
  expect(notice).toContain(`Copied ${key} to references.bib. ${success}`);
  expect(notice).toContain("Reload the project to show the latest files.");
  // Source and BibTeX are durable.
  expect((await projectDocument(actor.context, scope)).text).toContain(`\\cite{${key}`);
  const listed = await actor.context.request.get(`/api/projects/${project.id}/files`, { params: { branch: "main" } });
  const file = editorValue(resultSchema(endpoints.filesList.output).parse(await listed.json())).find(item => item.path === "references.bib");
  if (!file) throw new TypeError("Committed bibliography required.");
  expect((await projectDocument(actor.context, { ...scope, fileId: file.id })).text).toBe(publication.bibtex + "\n");
  // The retained receipt is the success, not the transient refresh failure, and survives reopen.
  const receipt = await page.evaluate(() => sessionStorage.getItem("quire:inline-reference-receipt")?.split("\n").slice(1).join("\n"));
  expect(receipt).toBe(`Copied ${key} to references.bib. ${success}`);
  await openSurface(page, { path: `/projects/${project.id}/edit`, selector: ".qe-main .cm-content" });
  await waitForRenderedText(page, success);
  const reopened = (await page.locator(".q-source-notice").allTextContents()).join("\n");
  expect(reopened).not.toContain("Failed to fetch");
  expect(reopened).not.toContain("did not refresh");
  console.info("P71_REFRESH_FAILURE", { key, receipt, notice, reopened });
}, 120_000);
