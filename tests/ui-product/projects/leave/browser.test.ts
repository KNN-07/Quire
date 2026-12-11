import { expect, test } from "bun:test";
import { stat } from "node:fs/promises";
import { rejects } from "node:assert/strict";
import { z } from "zod";
import { endpoints, resultSchema } from "@quire/contracts";
import { editorValue } from "../../../../apps/web/src/features/editor/shared";
import { fixtureIds as ids } from "../../../fixtures/foundation";
import { connectionApplication } from "../../../ui-integrations/application";
import { authenticatedContext, openProjects, startEditorBrowser } from "../../../ui-editor/shared/browser";

test("a freshly invited reviewer leaves from Project actions and loses access after reload", async () => {
  let root = "";
  {
    // Given: a real reviewer invitation accepted by its verified recipient.
    await using app = await connectionApplication();
    root = app.dataDir;
    await using browser = await startEditorBrowser();
    await using owner = await authenticatedContext(browser, app);
    const ownerHeaders = { origin: app.url.origin, "x-csrf-token": owner.session.csrfToken };
    const project = editorValue(resultSchema(endpoints.projectGet.output).parse(
      await (await owner.context.request.get(`/api/projects/${ids.project}?branch=main`)).json()));
    const invitation = editorValue(resultSchema(endpoints.invitationCreate.output).parse(await (await owner.context.request.post(
      `/api/projects/${ids.project}/invitations`, {
        headers: { ...ownerHeaders, "idempotency-key": crypto.randomUUID() },
        data: { email: "outsider@quire.local", role: "reviewer", expectedVersion: project.version },
      })).json()));
    const mail = z.object({ body: z.string() }).parse(await app.application.runtime.db.get(
      "SELECT body FROM mail_outbox WHERE dedupe_key=?", [`base-invite:${invitation.id}:0`]));
    await using reviewer = await authenticatedContext(browser, app, { email: "outsider@quire.local" });
    const accepted = await reviewer.context.request.post(`/api/invitations/${invitation.id}/accept`, {
      headers: { origin: app.url.origin, "x-csrf-token": reviewer.session.csrfToken, "idempotency-key": crypto.randomUUID() },
      data: { token: new URL(mail.body).searchParams.get("token"), expectedVersion: invitation.version },
    });
    expect(accepted.status()).toBe(200);
    const page = await reviewer.context.newPage();
    const listed = await openProjects(page);
    const row = listed.items.find(item => item.id === ids.project);
    expect(row?.role).toBe("reviewer");
    // When: the reviewer presses Leave project in the dashboard dialog.
    await page.getByRole("button", { name: `Project actions for ${project.name}`, exact: true }).click();
    const left = page.waitForResponse(response => response.request().method() === "POST"
      && new URL(response.url()).pathname === `/api/projects/${ids.project}/leave`);
    await page.getByRole("button", { name: "Leave project", exact: true }).click();
    const response = await left;
    // Then: the server accepts the membership version, the dialog closes, and reload no longer lists or opens the project.
    expect(response.status()).toBe(200);
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByRole("heading", { name: "No projects yet", exact: true }).waitFor();
    const listAfter = await reviewer.context.request.get(new URL(endpoints.projectList.path, app.apiUrl).href);
    const reloaded = editorValue(resultSchema(endpoints.projectList.output).parse(await listAfter.json()));
    expect(reloaded.items.map(item => item.id)).not.toContain(ids.project);
    expect(await page.getByRole("button", { name: `Project actions for ${project.name}`, exact: true }).count()).toBe(0);
    expect((await reviewer.context.request.get(new URL(`/api/projects/${ids.project}?branch=main`, app.apiUrl).href)).status()).toBe(404);
    expect(await app.application.runtime.db.get("SELECT id FROM project_members WHERE project_id=? AND user_id=?",
      [ids.project, ids.outsider])).toBeNull();
  }
  await rejects(stat(root), { code: "ENOENT" });
}, 240_000);
