import { expect, test } from "bun:test";
import { fixtureIds } from "../../fixtures/foundation";
import { authenticatedContext, startEditorApplication, startEditorBrowser } from "../shared";

test("the header waits for the initial PDF preview before offering Recompile", async () => {
  await using app = await startEditorApplication();
  await using browser = await startEditorBrowser();
  await using owner = await authenticatedContext(browser, app);
  const page = await owner.context.newPage();
  const release = Promise.withResolvers<void>();
  const preview = `**/projects/${fixtureIds.project}/compile-preview?*`;
  await page.route(preview, async route => {
    await release.promise;
    await route.continue();
  });
  try {
    const requested = page.waitForRequest(preview);
    await page.goto(`/projects/${fixtureIds.project}/edit`, { waitUntil: "domcontentloaded" });
    await requested;
    const compile = page.getByRole("button", { name: "Recompile", exact: true });
    expect(await compile.isDisabled()).toBe(true);
    const response = page.waitForResponse(preview);
    release.resolve();
    expect((await response).status()).toBe(200);
    await page.locator(".qe-compile:enabled").waitFor();
    expect(await compile.isEnabled()).toBe(true);
  } finally {
    release.resolve();
    await page.unroute(preview);
    await page.close();
  }
}, 90_000);
