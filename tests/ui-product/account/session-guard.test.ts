import { expect, test } from "bun:test";
import { endpoints, resourceVersionTag, resultSchema } from "@quire/contracts";
import type { Page } from "@playwright/test";
import { accountReturnPath } from "../../../apps/web/src/features/account/onboarding-return";
import { SafeHttpClient } from "../../../services/adapters/shared";
import { CoreProjects } from "../../../services/core/base";
import { defaultPolicy, fixtureIds } from "../../fixtures/foundation";
import { providerFixture } from "../../adapters/identity/provider-fixture";
import { startEditorApplication } from "../../ui-editor/shared/application";
import { authenticatedContext, openProjects, startEditorBrowser } from "../../ui-editor/shared/browser";
import { connectionApplication } from "../../ui-integrations/application";
import { configure, responseData } from "../../ui-integrations/helpers";

async function expectSignIn(page: Page, returnTo: string) {
  await page.waitForURL(url => url.pathname === "/sign-in" && url.searchParams.get("returnTo") === returnTo);
  await page.getByRole("heading", { name: "Sign in", exact: true }).waitFor();
  expect(await page.locator(".p-projects, .admin-shell, .account-shell, .qe-workspace").count()).toBe(0);
  expect(await page.getByText(/UNAUTHENTICATED|Retry (account|workspaces|projects|tags)/u).count()).toBe(0);
}

test("return paths stay relative after URL normalization", () => {
  const origin = "https://quire.example.test";
  expect(accountReturnPath("/settings/billing?plan=team&period=year&ref=pricing#invoice", origin))
    .toBe("/settings/billing?plan=team&period=year&ref=pricing#invoice");
  expect(accountReturnPath("/projects?branch=feature%2Fnotes#share-settings", origin))
    .toBe("/projects?branch=feature%2Fnotes#share-settings");
  expect(accountReturnPath("/／notes", origin)).toBe("/%EF%BC%8Fnotes");
  for (const target of [
    "//outside.invalid/a", `${origin}/admin`, "/a/..//outside.invalid/a", "javascript:alert(1)", "projects",
    "/\\outside.invalid/a", "/projects#back\\slash", "/admin?filter=%5C", "/admin?filter=%0A", "/admin#%1f", "/admin%7f",
    "/ad\tmin", "/admin?filter=line\nbreak", "/admin#\u007f", "/admin?%73hare=private",
    "/%2F/invalid", "/%252F/invalid", "/%255C", "/admin?filter=%2509", "/admin#share=private",
  ]) {
    expect(accountReturnPath(target, origin)).toBeNull();
  }
});

test("signed-out users skip protected shells, can go Back, and return to the full path after signing in", async () => {
  await using app = await startEditorApplication();
  await using browser = await startEditorBrowser();
  const context = await browser.browser.newContext({ baseURL: app.url.origin });
  try {
    const page = await context.newPage();
    const protectedRequests: string[] = [];
    page.on("request", request => {
      const pathname = new URL(request.url()).pathname;
      if (/^\/api\/(?:projects|project-workspaces|tags|admin|events)(?:\/|$)/u.test(pathname)) protectedRequests.push(pathname);
    });
    const projects = "/projects?workspace=personal#recent";
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await page.goto(projects, { waitUntil: "domcontentloaded" });
    await expectSignIn(page, projects);
    await page.goBack({ waitUntil: "domcontentloaded" });
    await page.waitForURL(url => url.pathname === "/");
    await page.goto("/projects/missing", { waitUntil: "domcontentloaded" });
    await page.getByRole("heading", { name: "Page not found", exact: true }).waitFor();

    const editor = ["edit", "git", "agent", "history", "review", "logs", "pdf-diff"];
    for (const path of ["/admin", "/admin/anything?filter=active#detail", "/settings", "/settings/profile",
      ...editor.map(view => `/projects/${fixtureIds.project}/${view}?branch=main#source`), projects]) {
      await page.goto(path, { waitUntil: "domcontentloaded" });
      await expectSignIn(page, path);
    }
    expect(protectedRequests).toEqual([]);

    await page.getByLabel("Email", { exact: true }).fill("kien@quire.local");
    await page.getByLabel("Password", { exact: true }).fill(app.password);
    await Promise.all([
      page.waitForURL(url => url.pathname + url.search + url.hash === projects),
      page.getByRole("button", { name: "Sign in", exact: true }).click(),
    ]);
    await page.locator(".p-projects").waitFor();
    const denied = page.waitForResponse(response => new URL(response.url()).pathname === endpoints.adminOverview.path);
    await page.goto("/admin/anything", { waitUntil: "domcontentloaded" });
    expect((await denied).status()).toBe(403);
    await page.getByRole("heading", { name: "Operator access denied", exact: true }).waitFor();
    expect(new URL(page.url()).pathname).toBe("/admin/anything");
  } finally { await context.close(); }
}, 120_000);

test("a protected request after session expiry redirects from the mounted dashboard", async () => {
  await using app = await startEditorApplication();
  await using browser = await startEditorBrowser();
  await using member = await authenticatedContext(browser, app);
  const page = await member.context.newPage();
  await openProjects(page);
  await page.locator(".p-projects").waitFor();
  await member.context.clearCookies();
  const expired = page.waitForResponse(response => new URL(response.url()).pathname === endpoints.projectList.path && response.status() === 401);
  await page.getByRole("button", { name: "Your projects", exact: true }).click();
  expect((await expired).status()).toBe(401);
  await expectSignIn(page, "/projects");
}, 90_000);

test("recovers unacknowledged source in the original actor's tab after session expiry", async () => {
  await using app = await startEditorApplication();
  await using browser = await startEditorBrowser();
  await using owner = await authenticatedContext(browser, app);
  const page = await owner.context.newPage();
  const scope = { projectId: fixtureIds.project, branch: "main" };
  const path = `/projects/${scope.projectId}/edit?branch=main#source`;
  const projects = app.application.runtime.services.get("projects");
  if (!(projects instanceof CoreProjects)) throw new TypeError("Actual core projects required");
  const before = await projects.loadDocument(scope, fixtureIds.mainFile);
  const marker = `\n% unsaved actor-scoped source ${crypto.randomUUID()}\n`;
  const source = page.getByRole("textbox", { name: "Source: main.tex", exact: true });
  await page.goto(path, { waitUntil: "domcontentloaded" });
  await page.locator('.qe-main .cm-content[contenteditable="true"]').waitFor();
  const copy = page.getByRole("textbox", { name: "Retained source: main.tex", exact: true });
  const localText = before.text + marker;
  const textareaText = localText.replace(/\r\n?/gu, "\n");

  // Hold the real publication lease so the submitted edit cannot be acknowledged.
  await projects.serialized(scope, async () => {
    await source.press("ControlOrMeta+End");
    await page.keyboard.insertText(marker);
    await page.locator('.qe-status [data-save-state="saving"]').waitFor();
    await page.evaluate(() => {
      const original = Object.getOwnPropertyDescriptor(window, "sessionStorage");
      if (!original) throw new Error("Expected native tab storage");
      const storage = sessionStorage;
      Object.defineProperty(window, "sessionStorage", { configurable: true, value: {
        getItem: storage.getItem.bind(storage),
        setItem(key: string, value: string) {
          if (key.startsWith("quire.source-recovery.")) throw new DOMException("Fixture quota exhausted", "QuotaExceededError");
          storage.setItem(key, value);
        },
      } });
      window.addEventListener("restore-recovery-storage", () => { Object.defineProperty(window, "sessionStorage", original); }, { once: true });
    });
    const signedOut = await owner.context.request.post(endpoints.authLogout.path, {
      headers: { origin: app.url.origin, "x-csrf-token": owner.session.csrfToken }, data: {},
    });
    expect(signedOut.status()).toBe(200);
    await page.getByRole("heading", { name: "Session expired", exact: true }).waitFor();
    expect(page.url()).toBe(app.url.origin + path);
    await page.getByText("Unsaved local source retained: main.tex", { exact: true }).click();
    expect(await copy.inputValue()).toBe(textareaText);
    await page.evaluate(() => window.dispatchEvent(new Event("restore-recovery-storage")));
    await page.getByRole("button", { name: "Retry saving recovery copies", exact: true }).click();
    await expectSignIn(page, path);
  });
  expect((await projects.loadDocument(scope, fixtureIds.mainFile)).text).toBe(before.text);

  const signIn = async (email: string) => {
    await page.getByLabel("Email", { exact: true }).fill(email);
    await page.getByLabel("Password", { exact: true }).fill(app.password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.locator(".qe-workspace").waitFor();
  };
  await signIn("mai@quire.local");
  expect(await copy.count()).toBe(0);
  expect(await source.textContent()).not.toContain(marker.trim());
  await owner.context.clearCookies();
  await page.reload({ waitUntil: "domcontentloaded" });
  await expectSignIn(page, path);
  await signIn("kien@quire.local");
  await page.getByText("Unsaved local source retained: main.tex", { exact: true }).click();
  expect(await copy.inputValue()).toBe(textareaText);
  expect(await page.evaluate(() => Object.entries(sessionStorage).find(([key]) => key.startsWith("quire.source-recovery."))?.[1]))
    .toContain(JSON.stringify(localText));
  expect(await source.textContent()).not.toContain(marker.trim());
  await page.getByRole("button", { name: "Discard recovery copy…", exact: true }).click();
  await page.getByRole("button", { name: "Discard copy", exact: true }).click();
  await copy.waitFor({ state: "detached" });
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.locator(".qe-workspace").waitFor();
  expect(await copy.count()).toBe(0);
  expect((await projects.loadDocument(scope, fixtureIds.mainFile)).text).toBe(before.text);
}, 120_000);

test("generated share links work for guests and survive OAuth without storing the credential in identity state", async () => {
  await using provider = await providerFixture();
  provider.state.now = Date.now();
  await using app = await connectionApplication({
    http: new SafeHttpClient({ fixtureOrigins: [provider.origin], timeoutMs: 5000 }),
    identityProfiles: [{ id: "google", label: "Google fixture", issuer: provider.origin, protocol: "oidc",
      pkce: true, scopes: ["openid", "email", "profile"] }],
  });
  await using browser = await startEditorBrowser();
  const operator = await app.login("operator@quire.local");
  await configure(app, operator, { kind: "identity-google", baseUrl: provider.origin,
    secret: JSON.stringify({ clientId: "google-client", clientSecret: "fixture-client-secret" }) });
  const { db } = app.application.runtime;
  const policy = (anonymousRead: boolean) => JSON.stringify({ ...defaultPolicy, sharing: "anyone", anonymousRead });
  await db.run("UPDATE organizations SET policy_json=? WHERE id=?", [policy(true), fixtureIds.team]);
  const owner = await app.login();
  const headers = { ...owner.headers, origin: app.url.origin, "content-type": "application/json" };
  const created = await fetch(new URL(endpoints.projectCreate.path, app.url), {
    method: "POST", headers: { ...headers, "idempotency-key": crypto.randomUUID() },
    body: JSON.stringify({ name: "Share return fixture", workspaceId: fixtureIds.team, origin: { kind: "blank" } }),
  });
  expect(created.status).toBe(200);
  const { id, version } = await responseData(created, endpoints.projectCreate.output);
  const enabled = await fetch(new URL(`/api/projects/${id}/link`, app.url), {
    method: "PUT", headers: { ...headers,
      "if-match": resourceVersionTag(version), "idempotency-key": crypto.randomUUID() },
    body: JSON.stringify({ role: "viewer", expectedVersion: version }),
  });
  expect(enabled.status).toBe(200);
  const link = await responseData(enabled, endpoints.accessLinkPut.output);
  if (!link.urlOnce) throw new Error("Expected a generated share link");
  const shared = new URL(link.urlOnce);
  shared.searchParams.set("branch", "main");
  shared.hash = "source";
  const token = shared.searchParams.get("share");
  if (!token) throw new Error("Expected a share credential");
  const destination = new URL(shared);
  destination.searchParams.delete("share");
  const returnTo = destination.pathname + destination.search + destination.hash;
  const context = await browser.browser.newContext({ baseURL: app.url.origin });
  try {
    const page = await context.newPage();
    await page.goto(shared.href, { waitUntil: "domcontentloaded" });
    await page.locator(".qe-workspace").waitFor();
    expect((await context.request.get(endpoints.me.path)).status()).toBe(401);

    await db.run("UPDATE organizations SET policy_json=? WHERE id=?", [policy(false), fixtureIds.team]);
    await page.reload({ waitUntil: "domcontentloaded" });
    await expectSignIn(page, returnTo);
    expect(page.url()).not.toContain(token);
    const abandoned = page.url();
    await page.getByRole("link", { name: "Quire home", exact: true }).click();
    await page.waitForURL(url => url.pathname === "/");
    expect(await page.evaluate(() => sessionStorage.getItem("quire.auth.share-return"))).toBeNull();
    await page.goto(abandoned, { waitUntil: "domcontentloaded" });
    await expectSignIn(page, returnTo);
    await page.getByLabel("Email", { exact: true }).fill("outsider@quire.local");
    await page.getByLabel("Password", { exact: true }).fill(app.password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.waitForURL(url => url.pathname + url.search + url.hash === returnTo);
    await page.getByRole("button", { name: "Retry editor", exact: true }).waitFor();
    await context.clearCookies();
    await page.goto(shared.href, { waitUntil: "domcontentloaded" });
    await expectSignIn(page, returnTo);

    const unsafe = await context.request.get("/api/auth/google/start", {
      params: { returnTo: shared.pathname + shared.search }, maxRedirects: 0,
    });
    expect(unsafe.status()).toBe(400);
    const denied = resultSchema(endpoints.identityStart.output).parse(await unsafe.json());
    expect("error" in denied && denied.error.code).toBe("OAUTH_RETURN_DENIED");
    expect(await db.all("SELECT return_to FROM identity_oauth_states")).toEqual([]);

    const started = page.waitForRequest(request => new URL(request.url()).pathname === "/api/auth/google/start");
    const returned = page.waitForResponse(response => new URL(response.url()).pathname === "/api/auth/google/callback");
    const editorRequest = page.waitForRequest(request => new URL(request.url()).pathname === `/api/projects/${id}`);
    const attempt = new URL(page.url()).searchParams.get("quireShareAttempt");
    const callback = new URL(returnTo, app.url.origin);
    if (!attempt) throw new Error("Expected sign-in attempt");
    callback.searchParams.set("quireShareAttempt", attempt);
    const callbackPath = callback.pathname + callback.search + callback.hash;
    await page.getByRole("button", { name: "Continue with Google fixture", exact: true }).click();
    const oauthStart = await started;
    expect(new URL(oauthStart.url()).searchParams.get("returnTo")).toBe(callbackPath);
    expect(await oauthStart.headerValue("referer")).toBeNull();
    expect(await (await returned).headerValue("location")).toBe(callbackPath);
    await page.locator(".qe-workspace").waitFor();
    expect(await (await editorRequest).headerValue("referer")).toBeNull();
    expect((await context.request.get(endpoints.me.path)).status()).toBe(200);
    expect(await db.all("SELECT return_to FROM identity_oauth_states")).toEqual([{ return_to: callbackPath }]);
    expect(await page.evaluate(() => sessionStorage.getItem("quire.auth.share-return"))).toBeNull();
    expect(await db.all("SELECT token_hash FROM share_tokens WHERE project_id=?", [id])).toEqual([
      { token_hash: new Bun.CryptoHasher("sha256").update(token).digest("hex") },
    ]);
  } finally { await context.close(); }
}, 120_000);

test("revoking an active editor session redirects from the open project", async () => {
  await using app = await startEditorApplication();
  await using browser = await startEditorBrowser();
  await using member = await authenticatedContext(browser, app);
  const page = await member.context.newPage();
  const path = `/projects/${fixtureIds.project}/edit?branch=main#source`;
  const stream = page.waitForResponse(response => new URL(response.url()).pathname === endpoints.events.path);
  await page.goto(path, { waitUntil: "domcontentloaded" });
  await page.locator(".qe-workspace").waitFor();
  expect((await stream).status()).toBe(200);
  const signedOut = await member.context.request.post(endpoints.authLogout.path, {
    headers: { origin: app.url.origin, "x-csrf-token": member.session.csrfToken }, data: {},
  });
  expect(signedOut.status()).toBe(200);
  await expectSignIn(page, path);
}, 90_000);

test("a share-link owner's suspension does not sign out the visitor", async () => {
  await using app = await startEditorApplication();
  await using browser = await startEditorBrowser();
  await using visitor = await authenticatedContext(browser, app, { email: "outsider@quire.local" });
  const token = crypto.randomUUID();
  const { db, clock } = app.application.runtime;
  await db.run("INSERT INTO share_tokens(id,project_id,token_hash,role,created_at) VALUES(?,?,?,'viewer',?)",
    [crypto.randomUUID(), fixtureIds.project, new Bun.CryptoHasher("sha256").update(token).digest("hex"), clock.now()]);
  await db.run("UPDATE users SET suspended=1 WHERE id=?", [fixtureIds.kien]);
  const page = await visitor.context.newPage();
  const path = `/projects/${fixtureIds.project}/edit?share=${token}`;
  await page.goto(path, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "Retry editor", exact: true }).waitFor();
  expect(await page.getByRole("alert").innerText()).toContain("Authentication required");
  expect(page.url()).toBe(app.url.origin + path);
}, 90_000);
