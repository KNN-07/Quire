import { expect, test } from "bun:test";
import type { Page, Request } from "@playwright/test";
import { defaultPolicy, fixtureIds as ids } from "../../fixtures/foundation";
import { authenticatedContext, nextApplicationEvent, projectDocument, startEditorApplication, startEditorBrowser, waitForRenderedText } from "../shared";
import { waitForAttribute } from "./browser-harness";

const project = `/api/projects/${ids.project}`;
const path = `/projects/${ids.project}/edit`;
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

async function openShare(page: Page) {
  await page.goto(path, { waitUntil: "domcontentloaded" });
  await button(page, "Share").click();
  await page.getByRole("region", { name: "share panel" }).waitFor();
}

test("a live share dialog identifies requesters and follows ownership across two open editors", async () => {
  await using app = await startEditorApplication();
  await using browser = await startEditorBrowser();
  await using owner = await authenticatedContext(browser, app, { viewport: { width: 1280, height: 720 } });
  await using viewer = await authenticatedContext(browser, app, { email: "alex@quire.local", viewport: { width: 390, height: 844 } });
  const page = await owner.context.newPage();
  const other = await viewer.context.newPage();
  await Promise.all([openShare(page), openShare(other)]);
  await waitForAttribute(page, { selector: ".quire-share", name: "data-review-live", value: "true" });
  expect(await page.getByLabel("General access").isDisabled()).toBe(true);
  await other.getByLabel("Message", { exact: true }).fill("I can review this section.");
  const requested = other.waitForResponse(r => new URL(r.url()).pathname === `${project}/access-requests` && r.request().method() === "POST");
  await button(other, "Send request").click();
  expect((await requested).status()).toBe(200);
  const row = page.locator(".quire-share__request");
  expect(await row.innerText()).toContain("alex@quire.local");
  expect(await row.innerText()).toContain("Alex");
  const dialog = page.getByRole("dialog", { name: /^Share / });
  expect(await dialog.evaluate(node => node.getBoundingClientRect().bottom <= innerHeight)).toBe(true);
  const accepted = page.waitForResponse(r => new URL(r.url()).pathname.endsWith("/decide"));
  await row.getByRole("button", { name: "Accept" }).click();
  expect((await accepted).status()).toBe(200);
  await waitForRenderedText(other, "Your current role is reviewer");
  await button(page, "Alex's role: Reviewer").click();
  await page.getByRole("menuitem", { name: "Transfer ownership" }).click();
  const transfer = page.getByRole("dialog", { name: "Transfer project ownership" });
  await transfer.getByRole("button", { name: "Cancel" }).click();
  await button(page, "Alex's role: Reviewer").click();
  await page.getByRole("menuitem", { name: "Transfer ownership" }).click();
  const received = other.waitForResponse(r => new URL(r.url()).pathname === `${project}/access`);
  await transfer.getByRole("button", { name: "Transfer ownership" }).click();
  expect((await received).status()).toBe(200);
  await waitForRenderedText(page, "Only the owner can manage project sharing.");
  await other.getByLabel("Email to invite").waitFor();
  expect(await other.getByRole("dialog", { name: /^Share / }).evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  expect(await page.getByLabel("Email to invite").count()).toBe(0);
  await other.getByLabel("Email to invite").fill("ALEX@quire.local");
  await button(other, "Invite").click();
  await waitForRenderedText(other, "The project owner already has access");
  expect(await other.locator("[data-invitation]").count()).toBe(0);
  // Only a pending invitation may be resent or revoked, even after the panel reopens.
  await other.getByLabel("Email to invite").fill("outsider@quire.local");
  await other.getByLabel("Role", { exact: true }).selectOption("viewer");
  await button(other, "Invite").click();
  await button(other, "Resend").click();
  await waitForRenderedText(other, "Invitation resent");
  await button(other, "Revoke").click();
  await waitForRenderedText(other, "Invitation to outsider@quire.local revoked.");
  await button(other, "Done").click();
  await button(other, "Share").click();
  await other.getByLabel("Email to invite").waitFor();
  expect(await other.locator("[data-invitation]").count()).toBe(0);
}, 120_000);

test("a link visitor can sign in, ask for access and join to edit before the owner revokes the link", async () => {
  await using app = await startEditorApplication();
  await using browser = await startEditorBrowser();
  const policy = JSON.stringify({ ...defaultPolicy, sharing: "anyone", anonymousRead: true });
  await app.application.runtime.db.run("UPDATE organizations SET policy_json=?", [policy]);
  await app.application.runtime.db.run(`INSERT INTO policy_sets(id,scope_kind,scope_id,policy_json,updated_at)
    VALUES(?,'project',?,?,?)`, [crypto.randomUUID(), ids.project, policy, app.application.runtime.clock.now()]);
  await using owner = await authenticatedContext(browser, app);
  const page = await owner.context.newPage();
  await openShare(page);
  await waitForAttribute(page, { selector: ".quire-share", name: "data-review-live", value: "true" });
  await page.getByLabel("General access").selectOption("viewer");
  const link = page.getByLabel("One-time share link");
  const guest = await browser.browser.newContext({ baseURL: app.url.origin, viewport: { width: 1440, height: 900 } });
  try {
    const visitor = await guest.newPage();
    const forbidden: string[] = [];
    const recordMemberRequest = (request: Request) => {
      const pathname = new URL(request.url()).pathname;
      if (pathname === `${project}/git/status` || pathname === `${project}/ai/security`) forbidden.push(pathname);
    };
    visitor.on("request", recordMemberRequest);
    await visitor.goto(await link.inputValue(), { waitUntil: "domcontentloaded" });
    await visitor.locator(".cm-content").waitFor();
    expect(await button(visitor, "Git").isDisabled()).toBe(true);
    expect(await button(visitor, "Assistant").isDisabled()).toBe(true);
    await button(visitor, "Share").click();
    expect(await visitor.getByRole("link", { name: "Share via Git" }).count()).toBe(0);
    await button(visitor, "Sign in").click();
    await visitor.getByLabel("Email", { exact: true }).fill("outsider@quire.local");
    expect(new URL(visitor.url()).searchParams.has("share")).toBe(false);
    await visitor.getByLabel("Password", { exact: true }).fill(app.password);
    await button(visitor, "Sign in").click();
    await visitor.locator(".cm-content").waitFor();
    await button(visitor, "Share").click();
    await visitor.getByLabel("Message", { exact: true }).fill("Can I review it?");
    await button(visitor, "Send request").click();
    await waitForRenderedText(visitor, "Access request sent.");
    const row = page.locator(".quire-share__request");
    expect(await row.innerText()).toContain("outsider@quire.local");
    await row.getByRole("button", { name: "Decline" }).click();
    await waitForRenderedText(page, "Access request declined.");
    await page.getByLabel("General access").selectOption("editor");
    await waitForRenderedText(page, "A new one-time share link was created.");
    await visitor.goto(await link.inputValue(), { waitUntil: "domcontentloaded" });
    await button(visitor, "Join project to edit").waitFor();
    expect(await visitor.locator(".qe-status [role=alert]").count()).toBe(0);
    visitor.off("request", recordMemberRequest);
    expect(forbidden).toEqual([]);
    const joined = visitor.waitForResponse(r => new URL(r.url()).pathname === `${project}/join`);
    await button(visitor, "Join project to edit").click();
    expect((await joined).status()).toBe(200);
    await waitForRenderedText(page, "Joined via link");
    await visitor.locator(".qe-rail [aria-label=Git]:enabled").waitFor();
    await visitor.locator(".q-source-panel[data-tracking-permission=allowed]").waitFor();
    expect(await button(visitor, "Assistant").isEnabled()).toBe(true);
    // An ordinary document save increments project.version while Share remains open.
    const version = Number(await page.locator("[data-writable-version]").getAttribute("data-writable-version"));
    using saved = nextApplicationEvent(app, event => event.topic === "document.saved"
      && event.aggregateId === ids.project && event.payload.resourceId === ids.mainFile);
    await visitor.getByRole("textbox", { name: "Source: main.tex", exact: true }).press("ControlOrMeta+End");
    await visitor.keyboard.insertText("% Link collaborator edit");
    await saved.promise;
    expect((await projectDocument(owner.context, { projectId: ids.project, branch: "main", fileId: ids.mainFile })).text)
      .toContain("% Link collaborator edit");
    await waitForAttribute(page, { selector: ".quire-benefits", name: "data-writable-version", value: String(version + 1) });
    await page.getByLabel("General access").selectOption("off");
    await waitForRenderedText(page, "Share link revoked.");
    expect(await page.locator(`[data-member-id="${ids.outsider}"]`).count()).toBe(0);
    expect((await guest.request.get(`${project}/effective-access?branch=main`)).status()).toBe(404);
  } finally { await guest.close(); }
}, 120_000);
