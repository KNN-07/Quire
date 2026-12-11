import { expect, test } from "bun:test";
import { endpoints, resultSchema } from "@quire/contracts";
import { authenticatedContext, startEditorApplication, startEditorBrowser, waitForRenderedText } from "../ui-editor/shared";

test("fresh-auth recovery link shows sign-in for a signed-in operator and the renewed session completes the write", async () => {
  // Given: an operator with a still-valid session that has crossed the freshness threshold.
  await using app = await startEditorApplication();
  await using browser = await startEditorBrowser();
  await using operator = await authenticatedContext(browser, app, { email: "operator@quire.local", viewport: { width: 1280, height: 1000 } });
  const page = await operator.context.newPage();
  await page.goto("/sign-in", { waitUntil: "domcontentloaded" });
  await page.waitForURL(url => url.pathname === "/projects");
  await page.goto("/admin/benefits", { waitUntil: "domcontentloaded" });
  await waitForRenderedText(page, "Grant configured");
  await page.getByLabel("Grant scope").selectOption("plan");
  await page.getByLabel("Scope key").fill("manual:fresh-recovery");
  await page.getByRole("button", { name: "Load grant", exact: true }).click();
  await waitForRenderedText(page, "No grant contribution");
  await app.application.runtime.db.run("UPDATE sessions SET created_at=? WHERE user_id=?", [
    "2000-01-01T00:00:00.000Z", operator.session.user.id,
  ]);
  await page.getByLabel("Compile seconds", { exact: true }).fill("77");
  await page.getByLabel("Writable collaborators", { exact: true }).fill("2");
  await page.getByLabel("History days", { exact: true }).fill("5");
  await page.getByRole("button", { name: "Review grant change" }).click();
  await page.getByLabel("I reviewed this scope, version and grant change.").check();
  const refused = page.waitForResponse(entry => entry.request().method() === "PUT"
    && new URL(entry.url()).pathname.includes("/project-benefits/plan/"));
  await page.getByRole("button", { name: "Confirm grant change" }).click();
  expect((await refused).status()).toBe(403);
  await waitForRenderedText(page, "FRESH_AUTH_REQUIRED");

  // When: the operator follows the recovery link while the aged session still exists.
  await page.getByRole("link", { name: "Sign in again", exact: true }).click();
  await page.waitForURL(url => url.pathname === "/sign-in" && url.searchParams.get("reauth") === "1");
  await waitForRenderedText(page, "This action needs a recent sign-in.");
  expect(new URL(page.url()).searchParams.get("returnTo")).toBe("/admin/benefits");
  await page.getByLabel("Email").fill("operator@quire.local");
  await page.getByLabel("Password", { exact: true }).fill(app.password);
  const login = page.waitForResponse(entry => new URL(entry.url()).pathname === endpoints.authLogin.path);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  expect((await login).status()).toBe(200);
  await page.waitForURL(url => url.pathname === "/admin/benefits");

  // Then: the renewed session performs the same privileged write.
  await waitForRenderedText(page, "Grant configured");
  await page.getByLabel("Grant scope").selectOption("plan");
  await page.getByLabel("Scope key").fill("manual:fresh-recovery");
  await page.getByRole("button", { name: "Load grant", exact: true }).click();
  await waitForRenderedText(page, "No grant contribution");
  await page.getByLabel("Compile seconds", { exact: true }).fill("77");
  await page.getByLabel("Writable collaborators", { exact: true }).fill("2");
  await page.getByLabel("History days", { exact: true }).fill("5");
  await page.getByRole("button", { name: "Review grant change" }).click();
  await page.getByLabel("I reviewed this scope, version and grant change.").check();
  const saved = page.waitForResponse(entry => entry.request().method() === "PUT"
    && new URL(entry.url()).pathname.includes("/project-benefits/plan/"));
  await page.getByRole("button", { name: "Confirm grant change" }).click();
  expect((await saved).status()).toBe(200);
  await waitForRenderedText(page, "Grant saved at version 1");
  const response = resultSchema(endpoints.adminProjectBenefitsGet.output).parse(await (
    await operator.context.request.get("/api/admin/project-benefits/plan/manual%3Afresh-recovery")).json());
  if ("error" in response) throw new TypeError(response.error.message);
  expect(response.data.benefits?.compileSeconds).toBe(77);
}, 300_000);
