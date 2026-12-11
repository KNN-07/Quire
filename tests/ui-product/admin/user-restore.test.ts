import { expect, test } from "bun:test";
import { z } from "zod";
import { IdSchema } from "@quire/contracts";
import { fixtureIds as ids } from "../../fixtures/foundation";
import { startEditorApplication } from "../../ui-editor/shared/application";
import { authenticateApi } from "../../ui-editor/shared/api-session";
import { startEditorBrowser, waitForRenderedText } from "../../ui-editor/shared/browser";

const UserRow = z.object({ deleted_at: z.string().nullable(), suspended: z.number(), managed_by: IdSchema.nullable() });

test("account restore is offered only for managed deleted accounts and still enforced by the service", async () => {
  // Given: a self-deleted personal account and a team-managed account in retained soft deletion.
  await using app = await startEditorApplication();
  await using browser = await startEditorBrowser();
  const db = app.application.runtime.db;
  const outsider = await authenticateApi(app, "outsider@quire.local");
  const outsiderVersion = z.object({ version: z.number() }).parse(await db.get("SELECT version FROM users WHERE id=?", [ids.outsider])).version;
  expect((await outsider.http.delete("api/me", {
    json: { confirmation: "outsider@quire.local", password: app.password, expectedVersion: outsiderVersion },
  })).status).toBe(200);
  const admin = await authenticateApi(app, "kien@quire.local");
  const teamVersion = z.object({ version: z.number() }).parse(await db.get("SELECT version FROM organizations WHERE id=?", [ids.team])).version;
  expect((await admin.http.post(`api/organizations/${ids.team}/members`, {
    headers: { "idempotency-key": crypto.randomUUID() },
    json: { userId: ids.mai, role: "member", licensed: false, expectedVersion: teamVersion },
  })).status).toBe(200);
  expect((await admin.http.post(`api/organizations/${ids.team}/managed/invite`, {
    headers: { "idempotency-key": crypto.randomUUID() }, json: { userId: ids.mai, expectedVersion: teamVersion + 1 },
  })).status).toBe(200);
  const acceptance = z.object({ id: IdSchema }).parse(await db.get(
    "SELECT id FROM managed_acceptances WHERE organization_id=? AND user_id=?", [ids.team, ids.mai]));
  const mai = await authenticateApi(app, "mai@quire.local");
  expect((await mai.http.post(`api/managed/${acceptance.id}/accept`, {
    headers: { "idempotency-key": crypto.randomUUID() }, json: { expectedVersion: 0 },
  })).status).toBe(200);
  // The lifecycle schedule's soft-deletion stage, applied without waiting out its lapse days.
  const now = new Date().toISOString();
  await db.run("UPDATE managed_acceptances SET state='soft_deleted',version=version+1 WHERE id=?", [acceptance.id]);
  await db.run("UPDATE users SET suspended=1,deleted_at=?,version=version+1,updated_at=? WHERE id=?", [now, now, ids.mai]);

  const operator = await authenticateApi(app, "operator@quire.local");
  const context = await browser.browser.newContext({ baseURL: app.url.origin, viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const errors: string[] = [];
  const restoreCalls: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("request", request => { if (request.url().endsWith("/restore")) restoreCalls.push(request.url()); });
  try {
    await context.addCookies([operator.cookie]);
    await page.goto("/admin/users", { waitUntil: "domcontentloaded" });
    await page.getByRole("combobox", { name: "Filter by status" }).selectOption("deleted");

    // When: the operator opens the self-deleted personal account.
    await page.getByRole("row").filter({ hasText: `deleted-${ids.outsider}@deleted.invalid` }).getByRole("button", { name: /^Manage / }).click();
    const personal = page.getByRole("dialog", { name: "Manage Deleted account", exact: true });
    // Then: no restore action is offered, the reason is stated, and the dialog closes.
    await waitForRenderedText(page, "This account was permanently deleted and cannot be restored.");
    expect(await personal.getByRole("button", { name: "Restore account" }).count()).toBe(0);
    expect(await personal.getByRole("button", { name: "Save changes" }).count()).toBe(0);
    await personal.getByRole("button", { name: "Close", exact: true }).click();
    await personal.waitFor({ state: "detached" });
    expect(restoreCalls).toEqual([]);

    // The service independently rejects a direct restore of that account.
    const outsiderRow = z.object({ version: z.number() }).parse(await db.get("SELECT version FROM users WHERE id=?", [ids.outsider]));
    const direct = await operator.http.post(`api/admin/users/${ids.outsider}/restore`, { json: { expectedVersion: outsiderRow.version } });
    expect(direct.status).toBe(409);
    expect(JSON.stringify(await direct.json())).toContain("RESTORE_UNAVAILABLE");

    // When: the operator restores the retained managed account.
    await page.getByRole("row").filter({ hasText: "mai@quire.local" }).getByRole("button", { name: /^Manage / }).click();
    const managed = page.getByRole("dialog", { name: "Manage Mai Tran", exact: true });
    await waitForRenderedText(page, "This account is managed by a team.");
    const restored = page.waitForResponse(response => response.url().endsWith(`/api/admin/users/${ids.mai}/restore`));
    await managed.getByRole("button", { name: "Restore account", exact: true }).click();
    // Then: the service accepts it and the account is active again.
    expect((await restored).status()).toBe(200);
    await waitForRenderedText(page, "Mai Tran restored.");
    expect(UserRow.parse(await db.get("SELECT deleted_at,suspended,managed_by FROM users WHERE id=?", [ids.mai])))
      .toEqual({ deleted_at: null, suspended: 0, managed_by: ids.team });
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
}, 180_000);
