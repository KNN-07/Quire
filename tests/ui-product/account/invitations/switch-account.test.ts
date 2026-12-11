import { expect, test } from "bun:test";
import { stat } from "node:fs/promises";
import { rejects } from "node:assert/strict";
import { z } from "zod";
import { endpoints, resultSchema } from "@quire/contracts";
import type { Page } from "@playwright/test";
import { editorValue } from "../../../../apps/web/src/features/editor/shared";
import { connectionApplication } from "../../../ui-integrations/application";
import { authenticatedContext, startEditorBrowser } from "../../../ui-editor/shared/browser";
import { fixtureIds as ids } from "../../../fixtures/foundation";

const meSchema = resultSchema(endpoints.me.output);

/** Wrong account on the invitation, then switch through the real sign-in form and return to the same link. */
async function switchToRecipient(page: Page, invitationUrl: URL, password: string) {
  await page.goto(invitationUrl.href, { waitUntil: "domcontentloaded" });
  await page.getByRole("alert").waitFor();
  const loggedOut = page.waitForResponse(response => response.request().method() === "POST"
    && new URL(response.url()).pathname === endpoints.authLogout.path);
  const signInForm = page.waitForURL(url => url.pathname === "/sign-in");
  await page.getByRole("button", { name: "Sign in with another account", exact: true }).click();
  expect((await loggedOut).status()).toBe(200);
  await signInForm;
  // The form stays on screen instead of bouncing back to the invitation with the old session.
  expect(new URL(page.url()).searchParams.get("returnTo")).toBe(invitationUrl.pathname + invitationUrl.search);
  await page.getByLabel("Email", { exact: true }).fill("outsider@quire.local");
  await page.getByLabel("Password", { exact: true }).fill(password);
  const returned = page.waitForURL(url => url.pathname === invitationUrl.pathname);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await returned;
  expect(new URL(page.url()).searchParams.get("token")).toBe(invitationUrl.searchParams.get("token"));
  await page.getByRole("button", { name: "Accept invitation", exact: true }).waitFor();
}

test("a wrong account on a project or organization invitation can switch to the recipient and accept", async () => {
  let root = "";
  {
    await using app = await connectionApplication();
    root = app.dataDir;
    await using browser = await startEditorBrowser();
    await using owner = await authenticatedContext(browser, app);
    const headers = { origin: app.url.origin, "x-csrf-token": owner.session.csrfToken };
    const project = editorValue(resultSchema(endpoints.projectGet.output).parse(
      await (await owner.context.request.get(`/api/projects/${ids.project}?branch=main`)).json()));
    const projectInvitation = editorValue(resultSchema(endpoints.invitationCreate.output).parse(await (await owner.context.request.post(
      `/api/projects/${ids.project}/invitations`, {
        headers: { ...headers, "idempotency-key": crypto.randomUUID() },
        data: { email: "outsider@quire.local", role: "reviewer", expectedVersion: project.version },
      })).json()));
    const organization = editorValue(resultSchema(endpoints.organizationGet.output).parse(
      await (await owner.context.request.get(`/api/organizations/${ids.team}`)).json()));
    const organizationInvitation = editorValue(resultSchema(endpoints.organizationInvitationCreate.output).parse(
      await (await owner.context.request.post(`/api/organizations/${ids.team}/invitations`, {
        headers: { ...headers, "idempotency-key": crypto.randomUUID() },
        data: { email: "outsider@quire.local", role: "manager", expectedVersion: organization.version },
      })).json()));
    const mailUrl = async (key: string) => new URL(z.object({ body: z.string() }).parse(
      await app.application.runtime.db.get("SELECT body FROM mail_outbox WHERE dedupe_key=?", [key])).body);
    const cases = [
      { url: await mailUrl(`base-invite:${projectInvitation.id}:0`), accept: `/api/invitations/${projectInvitation.id}/accept`, done: "Open project" },
      { url: await mailUrl(`organization-invite:${organizationInvitation.id}:0`), accept: `/api/organization-invitations/${organizationInvitation.id}/accept`, done: "Open organizations" },
    ];
    for (const item of cases) {
      await using wrong = await authenticatedContext(browser, app, { email: "alex@quire.local" });
      const previous = await wrong.context.cookies();
      const page = await wrong.context.newPage();
      await switchToRecipient(page, item.url, app.password);
      const me = editorValue(meSchema.parse(await (await wrong.context.request.get(endpoints.me.path)).json()));
      expect(me.user.id).toBe(ids.outsider);
      // The wrong account's session was ended, not only hidden by the client.
      const stale = await browser.browser.newContext({ baseURL: app.url.origin });
      try {
        await stale.addCookies(previous);
        expect((await stale.request.get(endpoints.me.path)).status()).toBe(401);
      } finally { await stale.close(); }
      const accepted = page.waitForResponse(response => response.request().method() === "POST" && new URL(response.url()).pathname === item.accept);
      await page.getByRole("button", { name: "Accept invitation", exact: true }).click();
      expect((await accepted).status()).toBe(200);
      await page.getByRole("button", { name: item.done, exact: true }).waitFor();
    }
    expect(await app.application.runtime.db.get("SELECT role FROM project_members WHERE project_id=? AND user_id=?",
      [ids.project, ids.outsider])).toEqual({ role: "reviewer" });
    expect(await app.application.runtime.db.get("SELECT role,licensed FROM members WHERE organization_id=? AND user_id=?",
      [ids.team, ids.outsider])).toMatchObject({ role: "manager", licensed: 0 });
  }
  await rejects(stat(root), { code: "ENOENT" });
}, 180_000);
