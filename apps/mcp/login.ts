import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import { endpoints } from "@quire/contracts";
import { connectionOrigin, readConnection, saveConnection } from "./connection";

async function readPassword(): Promise<string> {
  const terminal = process.stdin.isTTY;
  if (terminal) process.stderr.write("Quire password: ");
  const lines = createInterface({ input: process.stdin, terminal, historySize: 0,
    output: new Writable({ write(_chunk, _encoding, done) { done(); } }) });
  lines.once("SIGINT", () => lines.close());
  try {
    for await (const line of lines) {
      if (line.length) return line;
      break;
    }
    throw new Error("A password is required.");
  } finally {
    lines.close();
    if (terminal) process.stderr.write("\n");
  }
}

async function login(): Promise<void> {
  const [url, email, ...extra] = process.argv.slice(2);
  if (!url || !email || extra.length) throw new Error("Usage: bun run mcp:login <quire-origin> <email>");
  const origin = connectionOrigin(url);
  const previous = await readConnection().catch((error: unknown) => {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
    throw error;
  });
  const password = await readPassword();
  const response = await fetch(origin + endpoints.authLogin.path, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(30_000),
    headers: { origin, "content-type": "application/json", "user-agent": "Quire local MCP",
      ...(previous?.origin === origin ? { cookie: "quire_session=" + previous.token } : {}) },
    body: JSON.stringify({ email, password }),
  }).catch(() => { throw new Error("Could not reach the Quire sign-in endpoint."); });
  if (!response.ok) throw new Error(`Quire sign-in failed (HTTP ${response.status}). Check the account and its password sign-in policy.`);
  const token = response.headers.getSetCookie().flatMap(cookie =>
    /^quire_session=([A-Za-z0-9_-]{43});/u.exec(cookie)?.slice(1) ?? [])[0];
  if (!token) throw new Error("Quire did not issue a session.");
  await saveConnection({ origin, token });
  process.stderr.write(`Signed in to ${origin}. Your MCP client can now start Quire.\n`);
}

if (import.meta.main) {
  try { await login(); }
  catch (error) {
    process.stderr.write((error instanceof Error ? error.message : "Quire sign-in failed.") + "\n");
    process.exitCode = 1;
  }
}
