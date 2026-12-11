import { expect, test } from "bun:test";
import { stat } from "node:fs/promises";
import { rejects } from "node:assert/strict";
import { endpoints } from "@quire/contracts";
import { fixtureIds } from "../../../fixtures/foundation";
import { connectionApplication } from "../../../ui-integrations/application";
import { authenticatedContext, startEditorBrowser } from "../../../ui-editor/shared/browser";

const poolId = "08000000-0000-4000-8000-000000000001";

test("operator drains and removes managed workers with each row's own version", async () => {
  let root = "";
  {
    await using app = await connectionApplication();
    root = app.dataDir;
    const db = app.application.runtime.db;
    const now = app.application.runtime.clock.now();
    const running = crypto.randomUUID();
    const exited = crypto.randomUUID();
    const unmanaged = crypto.randomUUID();
    const owner = `controller-${crypto.randomUUID()}`;
    const expires = new Date(Date.parse(now) + 3_600_000).toISOString();
    await app.application.runtime.uow.run(async tx => {
      await tx.run("INSERT INTO o_worker_controller(id,owner,expires_at) VALUES(1,?,?)", [owner, expires]);
      for (const id of [running, exited, unmanaged]) {
        await tx.run(`INSERT INTO workers(id,pool_id,state,environment_ids_json,job_id,last_heartbeat,builds_today)
          VALUES(?,?,'idle',?,NULL,?,0)`, [id, poolId, JSON.stringify([fixtureIds.environment]), now]);
      }
      // Distinct versions prove each action uses its own row version, not a collection version.
      await tx.run(`INSERT INTO o_worker_processes(id,pool_id,owner,desired,pid,started_at,exited_at,exit_code,version)
        VALUES(?,?,?,'running',?,?,NULL,NULL,3)`, [running, poolId, owner, 424242, now]);
      await tx.run(`INSERT INTO o_worker_processes(id,pool_id,owner,desired,pid,started_at,exited_at,exit_code,version)
        VALUES(?,?,?,'stopped',NULL,?,?,0,7)`, [exited, poolId, owner, now, now]);
    });
    await using browser = await startEditorBrowser();
    await using operator = await authenticatedContext(browser, app, { email: "operator@quire.local" });
    const page = await operator.context.newPage();
    const listPath = endpoints.workersList.path;
    const listed = page.waitForResponse(response => new URL(response.url()).pathname === listPath);
    await page.goto("/admin/workers", { waitUntil: "domcontentloaded" });
    expect(JSON.parse((await listed).headers()["x-worker-versions"] ?? "null")).toEqual({ [running]: 3, [exited]: 7 });
    const row = (id: string) => page.locator("tbody tr").filter({ has: page.locator(`code[title="${id}"]`) });
    await row(running).waitFor();
    expect(await page.locator("tbody tr").count()).toBe(3);
    expect(await page.getByText("The server did not return worker versions", { exact: false }).count()).toBe(0);

    // A worker without a process record has no version, so it offers no actions.
    expect(await row(unmanaged).getByRole("button").count()).toBe(0);
    await row(unmanaged).getByText("Not managed by Quire", { exact: true }).waitFor();
    expect(await row(running).getByRole("button", { name: "Drain", exact: true }).isEnabled()).toBe(true);
    expect(await row(exited).getByRole("button", { name: "Remove", exact: true }).isEnabled()).toBe(true);

    // A change after loading is rejected rather than overwritten.
    await db.run("UPDATE o_worker_processes SET version=4 WHERE id=?", [running]);
    await row(running).getByRole("button", { name: "Drain", exact: true }).click();
    const dialog = page.getByRole("dialog");
    const stale = page.waitForResponse(response => response.request().method() === "POST" && new URL(response.url()).pathname.endsWith(`/${running}/drain`));
    await dialog.getByRole("button", { name: "Confirm", exact: true }).click();
    expect((await stale).status()).toBe(409);
    await dialog.getByText("Worker state changed; refresh and retry", { exact: true }).waitFor();
    expect(await db.get("SELECT desired,version FROM o_worker_processes WHERE id=?", [running])).toEqual({ desired: "running", version: 4 });
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();

    // After refresh the current row version drains the worker.
    const refreshed = page.waitForResponse(response => new URL(response.url()).pathname === listPath);
    await page.getByRole("button", { name: "Refresh", exact: true }).click();
    expect(JSON.parse((await refreshed).headers()["x-worker-versions"] ?? "null")).toEqual({ [running]: 4, [exited]: 7 });
    await row(running).getByRole("button", { name: "Drain", exact: true }).click();
    const drain = page.waitForResponse(response => response.request().method() === "POST" && new URL(response.url()).pathname.endsWith(`/${running}/drain`));
    await dialog.getByRole("button", { name: "Confirm", exact: true }).click();
    expect((await drain).status()).toBe(202);
    await page.getByRole("status").filter({ hasText: "Drain request: queued." }).waitFor();
    expect(await db.get("SELECT desired,version FROM o_worker_processes WHERE id=?", [running])).toEqual({ desired: "draining", version: 5 });
    await row(running).getByRole("button", { name: "Drain", exact: true }).and(page.locator(":disabled")).waitFor();

    // Removal sends the exited worker's own version.
    await row(exited).getByRole("button", { name: "Remove", exact: true }).click();
    const remove = page.waitForResponse(response => response.request().method() === "DELETE" && new URL(response.url()).pathname.endsWith(`/${exited}`));
    await dialog.getByRole("button", { name: "Confirm", exact: true }).click();
    expect((await remove).status()).toBe(200);
    await page.getByRole("status").filter({ hasText: "Worker removed." }).waitFor();
    await row(unmanaged).getByText("Not managed by Quire", { exact: true }).waitFor();
    await row(exited).waitFor({ state: "detached" });
    await row(running).waitFor();
    expect(await db.get("SELECT desired,version FROM o_worker_processes WHERE id=?", [exited])).toEqual({ desired: "deleted", version: 8 });
    expect(await page.locator("tbody tr").count()).toBe(2);
    await page.close();
  }
  await rejects(stat(root), { code: "ENOENT" });
}, 180_000);
