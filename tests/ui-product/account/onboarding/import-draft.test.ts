import { expect, test } from "bun:test";
import { endpoints, OnboardingSchema } from "@quire/contracts";
import type { BrowserContext, Page } from "@playwright/test";
import { startEditorApplication } from "../../../ui-editor/shared/application";
import { authenticateApi } from "../../../ui-editor/shared/api-session";
import { startEditorBrowser } from "../../../ui-editor/shared/browser";
import { responseData } from "../../../ui-integrations/helpers";

type Opened = { readonly context: BrowserContext; readonly page: Page };

async function openImportDraft(resources: AsyncDisposableStack): Promise<Opened> {
  const app = await startEditorApplication();
  resources.use(app);
  const identity = await authenticateApi(app);
  const browser = resources.use(await startEditorBrowser());
  const context = await browser.browser.newContext({ baseURL: app.url.origin });
  resources.defer(() => context.close());
  await context.addCookies([identity.cookie]);
  const headers = { origin: app.url.origin, "x-csrf-token": identity.session.csrfToken };
  let progress = await responseData(await context.request.get(endpoints.onboardingGet.path), OnboardingSchema);
  progress = await responseData(await context.request.patch(endpoints.onboardingSave.path, {
    headers: { ...headers, "idempotency-key": crypto.randomUUID() },
    data: { actorId: progress.actorId, expectedVersion: progress.version,
      choices: { ...progress.choices, name: "Draft setup", origin: { kind: "import" } } },
  }), OnboardingSchema);
  progress = await responseData(await context.request.post(endpoints.onboardingStart.path, {
    headers: { ...headers, "idempotency-key": crypto.randomUUID() },
    data: { actorId: progress.actorId, expectedVersion: progress.version },
  }), OnboardingSchema);
  if (!progress.importState) throw new Error("Import draft missing");
  // Present every real environment as not selectable so the draft has no available TeX choice on any host.
  await context.route(`**${endpoints.environmentsAdmission.path}`, async route => {
    const response = await route.fetch();
    const items = await responseData(response, endpoints.environmentsAdmission.output);
    await route.fulfill({ response, json: { data: items.map(item => ({ ...item, selectable: false, isDefault: false })) } });
  });
  const page = await context.newPage();
  await page.goto("/projects?new=import&onboarding=1", { waitUntil: "domcontentloaded" });
  await page.getByRole("dialog", { name: "New project", exact: true }).getByLabel("Project name", { exact: true }).waitFor();
  return { context, page };
}

function savedDraft(page: Page) {
  return page.waitForResponse(entry => new URL(entry.url()).pathname === endpoints.onboardingImportSave.path
    && entry.request().method() === "PATCH");
}

test("import draft without an available TeX choice saves edits, resumes them and still blocks creation", async () => {
  await using resources = new AsyncDisposableStack();
  const { context, page } = await openImportDraft(resources);
  const dialog = page.getByRole("dialog", { name: "New project", exact: true });
  const status = dialog.getByRole("status").filter({ hasText: /^Import / });
  const [saved] = await Promise.all([savedDraft(page),
    dialog.getByLabel("Project name", { exact: true }).fill("Deferred toolchain import")]);
  expect(saved.status()).toBe(200);
  await status.filter({ hasText: "Import choices saved." }).waitFor();
  const persisted = await responseData(await context.request.get(endpoints.onboardingGet.path), OnboardingSchema);
  expect(persisted.importState?.draft.name).toBe("Deferred toolchain import");
  expect(persisted.importState?.draft.environmentId).toBeUndefined();
  expect(await dialog.getByRole("button", { name: "Upload and create", exact: true }).isDisabled()).toBe(true);
  await page.reload({ waitUntil: "domcontentloaded" });
  const name = page.getByRole("dialog", { name: "New project", exact: true }).getByLabel("Project name", { exact: true });
  await name.waitFor();
  expect(await name.inputValue()).toBe("Deferred toolchain import");
  await page.getByRole("dialog", { name: "New project", exact: true }).getByRole("status").filter({ hasText: "Import choices saved." }).waitFor();
}, 120_000);

test("a failed import draft save never reports the edit as saved", async () => {
  await using resources = new AsyncDisposableStack();
  const { context, page } = await openImportDraft(resources);
  const dialog = page.getByRole("dialog", { name: "New project", exact: true });
  const status = dialog.getByRole("status").filter({ hasText: /^Import / });
  const field = dialog.getByLabel("Project name", { exact: true });
  const [first] = await Promise.all([savedDraft(page), field.fill("Saved first name")]);
  expect(first.status()).toBe(200);
  await status.filter({ hasText: "Import choices saved." }).waitFor();
  const conflict = "Onboarding changed in another session";
  await context.route(`**${endpoints.onboardingImportSave.path}`, route => route.fulfill({ status: 409,
    json: { error: { code: "VERSION_CONFLICT", message: conflict }, requestId: crypto.randomUUID() } }));
  const [denied] = await Promise.all([savedDraft(page), field.fill("Unsaved second name")]);
  expect(denied.status()).toBe(409);
  await dialog.getByRole("alert").filter({ hasText: conflict }).waitFor();
  await status.filter({ hasText: "Import choices not saved." }).waitFor();
  const persisted = await responseData(await context.request.get(endpoints.onboardingGet.path), OnboardingSchema);
  expect(persisted.importState?.draft.name).toBe("Saved first name");
}, 120_000);
