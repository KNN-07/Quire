import { isGrantToken, connectionOrigin, saveConnection } from "./connection";
import { inspectGrant } from "./api";
import { readSecret } from "./secret";

async function connect(): Promise<void> {
  const [url, ...extra] = process.argv.slice(2);
  if (!url || extra.length) throw new Error("Usage: bun run mcp:connect <quire-origin>");
  const origin = connectionOrigin(url);
  const token = (await readSecret("Quire MCP token: ", "An MCP grant token is required.")).trim();
  if (!isGrantToken(token)) throw new Error("Use the qmcp_ token issued by Quire.");
  const connection = { origin, token };
  await inspectGrant(connection);
  await saveConnection(connection);
  process.stderr.write(`Connected to ${origin} with a restricted MCP grant. Your MCP client can now start Quire.\n`);
}

if (import.meta.main) {
  try { await connect(); }
  catch (error) {
    process.stderr.write((error instanceof Error ? error.message : "Quire MCP connection failed.") + "\n");
    process.exitCode = 1;
  }
}
