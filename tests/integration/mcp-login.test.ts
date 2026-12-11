import { expect, test } from "bun:test";
import { chmod, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { password, reviewFixture } from "../core/review/harness";

test("a separate MCP login rotates its session and keeps the credential out of command output", async () => {
  await using fixture = await reviewFixture({ localOrigin: true });
  const path = join(fixture.path, "client", "account.json");
  async function login(value: string) {
    const child = Bun.spawn([process.execPath, join(import.meta.dir, "../../apps/mcp/login.ts"),
      fixture.url.origin, "kien@quire.local"], { cwd: fixture.path,
      env: { ...process.env, QUIRE_MCP_CONNECTION: path }, stdin: new Blob([value + "\n"]),
      stdout: "pipe", stderr: "pipe" });
    const [status, out, err] = await Promise.all([child.exited,
      new Response(child.stdout).text(), new Response(child.stderr).text()]);
    expect(out).toBe("");
    expect(err).not.toContain(value);
    return { status, err };
  }
  const session = async () => z.strictObject({ origin: z.literal(fixture.url.origin), token: z.string() })
    .parse(JSON.parse(await readFile(path, "utf8"))).token;
  const profile = (token: string) => fixture.request("/api/me", { headers: { cookie: "quire_session=" + token } });
  const first = await login(password);
  expect(first.status).toBe(0);
  const token = await session();
  expect(first.err).not.toContain(token);
  expect((await stat(path)).mode & 0o777).toBe(0o600);
  expect((await profile(token)).status).toBe(200);
  expect((await login("incorrect password")).status).toBe(1);
  expect(await session()).toBe(token);
  expect((await login(password)).status).toBe(0);
  expect((await profile(token)).status).toBe(401);
  expect((await profile(await session())).status).toBe(200);

  await chmod(path, 0o644);
  expect((await login(password)).status).toBe(1);
  await chmod(path, 0o600);
  await writeFile(path, "invalid-json-" + token);
  const invalid = await login(password);
  expect(invalid.status).toBe(1);
  expect(invalid.err).not.toContain(token);
  expect(invalid.err).toContain("Move the invalid Quire MCP connection file aside");
}, 30_000);
