import { createClient, endpoints } from "@quire/contracts";
import type { McpGrant, Result } from "@quire/contracts";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { isGrantToken } from "./connection";
import type { Connection } from "./connection";

class QuireError extends Error {}

export function data<T>(result: Result<T>): T {
  if ("error" in result) {
    throw new QuireError(`${result.error.code}: ${result.error.message} (request ${result.requestId})`);
  }
  return result.data;
}

const grantError = "Could not validate the Quire MCP grant. Check the origin and whether the grant has expired or been revoked.";

export async function inspectGrant(connection: Connection): Promise<McpGrant> {
  try {
    if (!isGrantToken(connection.token)) throw new Error("Expected a grant token");
    return data(await quireClient(connection).call(endpoints.mcpGrantInfo,
      { params: {}, query: {} }, AbortSignal.timeout(30_000)));
  } catch { throw new Error(grantError); }
}

function quireClient(connection: Connection, csrfToken?: () => string | null) {
  const scoped = isGrantToken(connection.token);
  return createClient(connection.origin, {
    ...(!scoped && csrfToken ? { csrfToken } : {}),
    async fetch(input, init) {
      const request = new Request(input, init);
      if (new URL(request.url).origin !== connection.origin) throw new Error("Unexpected Quire origin");
      request.headers.set("origin", connection.origin);
      if (scoped) {
        request.headers.set("authorization", `Bearer ${connection.token}`);
        request.headers.set("cache-control", "no-store, no-cache");
      } else {
        request.headers.set("cookie", `quire_session=${connection.token}`);
      }
      const response = await fetch(request, { redirect: "error" });
      if (request.url === connection.origin + endpoints.mcpGrantInfo.path && !response.ok) {
        throw new Error(grantError);
      }
      return response;
    },
  });
}

export async function createQuireTools(connection: Connection) {
  const grant = isGrantToken(connection.token) ? await inspectGrant(connection) : null;
  let csrfToken: string | null = null;
  const client = quireClient(connection, () => csrfToken);
  async function run(
    cancellation: AbortSignal,
    work: (api: typeof client, signal: AbortSignal) => Promise<unknown>,
    retryGuidance?: string,
  ): Promise<CallToolResult> {
    const signal = AbortSignal.any([cancellation, AbortSignal.timeout(30_000)]);
    try {
      if (!grant && !csrfToken) {
        const account = data(await client.call(endpoints.me, { params: {}, query: {} }, signal));
        csrfToken = account.csrfToken;
      }
      const result = await work(client, signal);
      return { content: [{ type: "text", text: JSON.stringify(result) }] };
    } catch (error) {
      let message = "Quire did not return a valid response.";
      if (error instanceof QuireError) {
        message = error.message.replaceAll(connection.token, "[redacted]");
        if (csrfToken) message = message.replaceAll(csrfToken, "[redacted]");
      } else if (retryGuidance) message += " " + retryGuidance;
      return { isError: true, content: [{ type: "text", text: message }] };
    }
  }
  return { grant, run };
}
