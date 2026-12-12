import { expect, test } from "bun:test";
import { authenticatedContext, startEditorApplication, startEditorBrowser, waitForRenderedText } from "../../ui-editor/shared";

test("account settings keep profile drafts through other saves and clear cancelled deletion inputs", async () => {
  await using app = await startEditorApplication();
  await using browser = await startEditorBrowser();
  await using actor = await authenticatedContext(browser, app, { viewport: { width: 390, height: 844 } });
  const page = await actor.context.newPage();
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const field = (name: string) => page.getByLabel(name, { exact: true });
  const tab = (name: string) => page.getByRole("link", { name, exact: true }).click();
  await page.goto("/settings/profile", { waitUntil: "domcontentloaded" });
  await field("Full name").fill("Draft name");
  await field("Affiliation").fill("Research lab");
  await field("Profile photo").setInputFiles({
    name: "profile.png", mimeType: "image/png",
    buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64"),
  });
  await button("Upload photo").click();
  await waitForRenderedText(page, "Profile photo uploaded.");
  expect(await field("Full name").inputValue()).toBe("Draft name");
  await button("Remove photo").click();
  await waitForRenderedText(page, "Profile photo removed.");
  expect(await field("Affiliation").inputValue()).toBe("Research lab");
  await field("Additional email").fill("profile-test@example.test");
  await button("Add email").click();
  await waitForRenderedText(page, "Email verification requested.");
  expect(await field("Full name").inputValue()).toBe("Draft name");
  await field("ORCID iD").fill("bad text");
  await button("Save changes").click();
  expect(await page.locator('input[name=orcid]:invalid').count()).toBe(1);
  await field("ORCID iD").fill("0000-0002-1825-0097");
  await button("Save changes").click();
  await waitForRenderedText(page, "Profile saved.");
  await field("Full name").fill("Abandoned change");
  await button("Cancel").click();
  expect(await field("Full name").inputValue()).toBe("Draft name");

  await tab("Editor");
  await field("Font size").fill("16");
  await page.getByRole("combobox", { name: "Keybindings" }).selectOption("vim");
  await button("Save changes").click();
  await waitForRenderedText(page, "Preferences saved.");
  await tab("AI assistant");
  await field("Inline completions").check();
  await button("Save changes").click();
  await waitForRenderedText(page, "Preferences saved.");
  await tab("Notifications");
  await field("Email").uncheck();
  await button("Save changes").click();
  await waitForRenderedText(page, "Notification preferences saved.");
  await page.reload({ waitUntil: "domcontentloaded" });
  expect(await field("Email").isChecked()).toBe(false);
  await tab("AI assistant");
  expect(await field("Inline completions").isChecked()).toBe(true);
  await tab("Editor");
  expect(await field("Font size").inputValue()).toBe("16");
  expect(await page.getByRole("combobox", { name: "Keybindings" }).inputValue()).toBe("vim");

  await tab("Sign-in & SSO");
  await button("Delete account…").click();
  await field("Confirmation email").fill("different@example.test");
  await field("Current password").fill(app.password);
  await button("Permanently delete account").click();
  await page.getByRole("dialog").getByRole("alert").waitFor();
  await button("Cancel").click();
  expect(await page.getByRole("alert").count()).toBe(0);
  await button("Delete account…").click();
  expect(await field("Confirmation email").inputValue()).toBe("");
  expect((await field("Current password").inputValue()).length).toBe(0);
  await button("Close dialog").click();
}, 120_000);
