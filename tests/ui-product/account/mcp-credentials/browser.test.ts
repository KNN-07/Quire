import { expect, test } from "bun:test";
import { endpoints, McpTokenSchema, resultSchema } from "@quire/contracts";
import { unwrap } from "../../../../apps/web/src/features/account/shared";
import { fixtureIds } from "../../../fixtures/foundation";
import { authenticatedContext, startEditorBrowser } from "../../../ui-editor/shared/browser";
import { connectionApplication } from "../../../ui-integrations/application";

test("account settings issue and revoke scoped MCP credentials without retaining the secret", async () => {
  await using app = await connectionApplication();
  await using browser = await startEditorBrowser();
  await using owner = await authenticatedContext(browser, app, { viewport: { width: 390, height: 844 } });
  const { context, session } = owner;
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const anotherProject = await context.request.post(endpoints.projectCreate.path, {
    headers: { origin: app.url.origin, "x-csrf-token": session.csrfToken, "idempotency-key": crypto.randomUUID() },
    data: { name: "A first-page project", origin: { kind: "blank" } },
  });
  expect(anotherProject.ok()).toBe(true);

  const page = await context.newPage();
  const cursors: string[] = [];
  await page.route(url => url.pathname === endpoints.projectList.path, async route => {
    const url = new URL(route.request().url());
    url.searchParams.set("limit", "1");
    cursors.push(url.searchParams.get("cursor") ?? "");
    await route.continue({ url: url.href });
  });
  await page.goto("/settings/profile", { waitUntil: "domcontentloaded" });
  await page.getByRole("link", { name: "MCP credentials", exact: true }).click();
  await page.waitForURL("**/settings/mcp");
  const project = page.getByLabel("Project", { exact: true });
  await project.locator("option").filter({ hasText: /^Latent Dynamics Note/ }).waitFor({ state: "attached" });
  expect(cursors[0]).toBe("");
  expect(cursors.some(Boolean)).toBe(true);
  await project.selectOption(fixtureIds.project);
  const branch = page.getByLabel("Branch", { exact: true });
  const name = page.getByLabel("Credential name", { exact: true });
  const issue = page.getByRole("button", { name: "Issue credential", exact: true });
  const secret = page.getByRole("group", { name: "New MCP credential", exact: true });
  const active = page.getByRole("list").filter({ has: page.getByRole("button", { name: /^Revoke / }) });

  expect(await branch.inputValue()).toBe("main");
  expect(await page.getByLabel("Expires in days", { exact: true }).inputValue()).toBe("7");
  await name.fill("Read notes");
  await branch.fill("absent-branch");
  const denied = page.waitForResponse(response => new URL(response.url()).pathname === endpoints.mcpGrantCreate.path
    && response.request().method() === "POST");
  await issue.click();
  expect((await denied).status()).toBe(404);
  await page.getByRole("alert").waitFor();
  expect(await secret.count()).toBe(0);

  await branch.fill("main");
  await issue.click();
  await secret.waitFor();
  const token = await secret.locator("code").innerText();
  expect(McpTokenSchema.safeParse(token).success).toBe(true);
  await secret.getByRole("button", { name: "Copy credential", exact: true }).click();
  await secret.getByText("Credential copied.", { exact: true }).waitFor();
  expect((await page.evaluate(() => navigator.clipboard.readText())) === token).toBe(true);
  expect(await page.evaluate(value =>
    [location.href, JSON.stringify(localStorage), JSON.stringify(sessionStorage)].some(text => text.includes(value)), token)).toBe(false);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await secret.getByRole("button", { name: "Hide credential", exact: true }).click();
  await secret.waitFor({ state: "detached" });
  const readGrant = active.getByRole("listitem").filter({ hasText: "Read notes" });
  expect(await readGrant.getByText("Read", { exact: true }).innerText()).toBe("Read");
  await readGrant.getByText("Latent Dynamics Note · main", { exact: true }).waitFor();

  await name.fill("Compile notes");
  const compile = page.getByRole("checkbox", { name: "Compile", exact: true });
  await compile.check();
  await issue.click();
  await secret.waitFor();
  expect(await compile.isChecked()).toBe(false);
  await page.reload({ waitUntil: "domcontentloaded" });
  const compileGrant = active.getByRole("listitem").filter({ hasText: "Compile notes" });
  await compileGrant.getByText("Read, Compile", { exact: true }).waitFor();
  expect(await secret.count()).toBe(0);

  await project.selectOption(fixtureIds.project);
  await name.fill("Temporary notes");
  await issue.click();
  await secret.waitFor();
  const visible = await secret.locator("code").innerText();
  await active.getByRole("button", { name: "Revoke Read notes", exact: true }).click();
  await readGrant.waitFor({ state: "detached" });
  expect(await secret.locator("code").innerText()).toBe(visible);
  await active.getByRole("button", { name: "Revoke Temporary notes", exact: true }).click();
  await page.getByText("Credential revoked.", { exact: true }).waitFor();
  expect(await secret.count()).toBe(0);
  await compileGrant.waitFor();
  await active.getByRole("button", { name: "Revoke Temporary notes", exact: true }).waitFor({ state: "detached" });
  const response = await context.request.get(endpoints.mcpGrantsList.path, {
    headers: { "x-csrf-token": session.csrfToken },
  });
  const grants = unwrap(resultSchema(endpoints.mcpGrantsList.output).parse(await response.json()));
  expect(grants.map(grant => grant.name).sort()).toEqual(["Compile notes"]);
  expect(grants.every(grant => grant.scope.projectId === fixtureIds.project && grant.scope.branch === "main")).toBe(true);
}, 120_000);
