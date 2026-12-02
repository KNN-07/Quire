import { createClient, endpoints } from "@quire/contracts";
import type { ResponseOf } from "@quire/contracts";

export type SessionSnapshot = ResponseOf<typeof endpoints.me> | null;

export function createSession(baseUrl = "", onUnauthenticated?: () => void) {
  let snapshot: SessionSnapshot = null;
  let generation = 0;
  let invalidatedToken: string | null = null;
  const csrfToken = () => snapshot?.csrfToken ?? null;
  const expire = (token: string | null) => {
    snapshot = null;
    if (token) {
      invalidatedToken = token;
      onUnauthenticated?.();
    }
  };
  const client = createClient(baseUrl, { csrfToken });
  const callWithMetadata: typeof client.callWithMetadata = async (route, input, signal) => {
    const token = csrfToken();
    const response = await client.callWithMetadata(route, input, signal);
    // A response from an earlier session cannot invalidate a newer sign-in.
    if (!signal?.aborted && token && token === csrfToken()
      && "error" in response.result && response.result.error.code === "UNAUTHENTICATED") {
      // A project policy check can reject another account, such as the project's owner.
      const account = route.path === endpoints.me.path ? response.result
        : await client.call(endpoints.me, { params: {}, query: {}, body: undefined }, signal).catch(() => null);
      if (!signal?.aborted && token === csrfToken() && account && "error" in account
        && account.error.code === "UNAUTHENTICATED") {
        expire(token);
      }
    }
    return response;
  };
  const protectedClient: typeof client = {
    ...client, callWithMetadata,
    async call(route, input, signal) { return (await callWithMetadata(route, input, signal)).result; },
  };
  return {
    client, protectedClient,
    get snapshot() { return snapshot; },
    async refresh(signal?: AbortSignal): Promise<SessionSnapshot> {
      const request = ++generation;
      const token = csrfToken();
      const result = await client.call(endpoints.me, { params: {}, query: {}, body: undefined }, signal);
      if (signal?.aborted || request !== generation) return snapshot;
      if ("error" in result) {
        if (result.error.code !== "UNAUTHENTICATED") throw new Error(`${result.error.code}: ${result.error.message}`);
        if (token === csrfToken()) expire(token);
      } else if (result.data.csrfToken !== invalidatedToken) {
        invalidatedToken = null;
        snapshot = result.data;
      }
      return snapshot;
    },
  };
}
