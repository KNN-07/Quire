import { constants } from "node:fs";
import { mkdir, open, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { McpTokenSchema } from "@quire/contracts";
import { z } from "zod";

const sessionToken = z.string().regex(/^[A-Za-z0-9_-]{43}$/u);
const connection = z.strictObject({ origin: z.string(), token: z.union([McpTokenSchema, sessionToken]) });
export type Connection = z.infer<typeof connection>;

export function isGrantToken(token: string): boolean {
  return McpTokenSchema.safeParse(token).success;
}

export function connectionOrigin(value: string): string {
  const url = URL.parse(value);
  if (!url || url.username || url.password || url.search || url.hash || url.pathname !== "/" ||
      !(url.protocol === "https:" || (url.protocol === "http:" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)))) {
    throw new Error("Use the Quire HTTPS origin, or a loopback HTTP origin for local development.");
  }
  return url.origin;
}

function connectionPath(): string {
  const path = process.env["QUIRE_MCP_CONNECTION"] ??
    join(process.env["XDG_CONFIG_HOME"] || join(homedir(), ".config"), "quire", "mcp.json");
  if (!isAbsolute(path)) throw new Error("Use an absolute path for the Quire MCP connection file.");
  return path;
}

export async function readConnection(): Promise<Connection> {
  const file = await open(connectionPath(), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > 4096 ||
        (process.platform !== "win32" && ((stat.mode & 0o077) !== 0 || stat.uid !== process.getuid?.()))) {
      throw new Error("Use a private connection file owned by the current user (mode 0600).");
    }
    const contents = await file.readFile("utf8");
    try {
      const { origin, token } = connection.parse(JSON.parse(contents));
      return { origin: connectionOrigin(origin), token };
    } catch { throw new Error("Move the invalid Quire MCP connection file aside, then run mcp:connect or mcp:login."); }
  } finally { await file.close(); }
}

export async function saveConnection(value: Connection): Promise<void> {
  const path = connectionPath();
  const temporary = path + "." + crypto.randomUUID();
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  try {
    await writeFile(temporary, JSON.stringify(value) + "\n", { mode: 0o600, flag: "wx" });
    await rename(temporary, path);
  } finally { await rm(temporary, { force: true }); }
}
