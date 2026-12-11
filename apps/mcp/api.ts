import { createClient, endpoints } from "@quire/contracts";
import type { Result } from "@quire/contracts";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

class QuireError extends Error {}

export function data<T>(result: Result<T>): T {
  if ("error" in result) {
    throw new QuireError(`${result.error.code}: ${result.error.message} (request ${result.requestId})`);
  }
  return result.data;
}

export function createQuireTools(connection: { origin: string; token: string }) {
  let csrfToken: string | null = null;
  const client = createClient(connection.origin, {
    csrfToken: () => csrfToken,
    fetch(input, init) {
      const request = new Request(input, init);
      if (new URL(request.url).origin !== connection.origin) throw new Error("Unexpected Quire origin");
      request.headers.set("cookie", `quire_session=${connection.token}`);
      request.headers.set("origin", connection.origin);
      return fetch(request, { redirect: "error" });
    },
  });

  return async function run(
    cancellation: AbortSignal,
    work: (api: typeof client, signal: AbortSignal) => Promise<unknown>,
  ): Promise<CallToolResult> {
    const signal = AbortSignal.any([cancellation, AbortSignal.timeout(30_000)]);
    try {
      if (!csrfToken) {
        const account = data(await client.call(endpoints.me, { params: {}, query: {} }, signal));
        csrfToken = account.csrfToken;
      }
      const result = await work(client, signal);
      return { content: [{ type: "text", text: JSON.stringify(result) }] };
    } catch (error) {
      let message = "Quire did not return a valid response. Retry an uncertain write with its original requestId and arguments.";
      if (error instanceof QuireError) {
        message = error.message.replaceAll(connection.token, "[redacted]");
        if (csrfToken) message = message.replaceAll(csrfToken, "[redacted]");
      }
      return { isError: true, content: [{ type: "text", text: message }] };
    }
  };
}
