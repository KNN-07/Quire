import { z } from "zod";
import { accountReturnPath, authPath } from "./onboarding-return";

const key = "quire.auth.share-return";
const attemptParam = "quireShareAttempt";
// Match the identity flow's maximum lifetime.
const lifetime = 10 * 60_000;
const recordSchema = z.strictObject({
  original: z.string(), destination: z.string(), attempt: z.string(), expiresAt: z.number(),
  oauthReturn: z.string().nullable(),
});
type ShareReturn = z.infer<typeof recordSchema>;
let leavingForOAuth: string | null = null;

function withAttempt(path: string, attempt: string): string {
  const url = new URL(path, location.origin);
  url.searchParams.set(attemptParam, attempt);
  return url.pathname + url.search + url.hash;
}

function signInPath(record: ShareReturn): string {
  return withAttempt(authPath("/sign-in", record.destination), record.attempt);
}

function clearShareReturn(): boolean {
  leavingForOAuth = null;
  try { sessionStorage.removeItem(key); return true; }
  catch (cause) {
    if (!(cause instanceof DOMException)) throw cause;
    return false;
  }
}

function readShareReturn(): ShareReturn | null {
  try {
    const raw = sessionStorage.getItem(key);
    if (raw === null) return null;
    const record = recordSchema.safeParse(JSON.parse(raw));
    if (record.success && record.data.expiresAt > Date.now()) return record.data;
  } catch (cause) {
    if (!(cause instanceof DOMException || cause instanceof SyntaxError)) throw cause;
  }
  clearShareReturn();
  return null;
}

export function retainShareReturn(path: string): string | null {
  const url = new URL(path, location.origin);
  for (const name of [...url.searchParams.keys()]) {
    if (name.toLowerCase() === "share") url.searchParams.delete(name);
  }
  const destination = accountReturnPath(url.pathname + url.search + url.hash, location.origin);
  if (!destination) return null;
  const record = { original: path, destination, attempt: crypto.randomUUID(), expiresAt: Date.now() + lifetime, oauthReturn: null };
  sessionStorage.setItem(key, JSON.stringify(record));
  return signInPath(record);
}

export function keepShareReturnOn(path: string): void {
  const record = readShareReturn();
  if (record && signInPath(record) !== path) clearShareReturn();
}

export function leaveShareSignIn(path: string, restored = false): void {
  if (!restored && leavingForOAuth === path) return;
  const record = readShareReturn();
  if (record && signInPath(record) === path) clearShareReturn();
}

export function beginShareOAuth(path: string, destination: string): string {
  const record = readShareReturn();
  if (!record || signInPath(record) !== path || destination !== record.destination) return destination;
  const oauthReturn = withAttempt(destination, record.attempt);
  sessionStorage.setItem(key, JSON.stringify({ ...record, oauthReturn }));
  leavingForOAuth = path;
  return oauthReturn;
}

export function finishShareSignIn(path: string, destination: string): string {
  const record = readShareReturn();
  if (!record || signInPath(record) !== path || destination !== record.destination) return destination;
  return clearShareReturn() ? record.original : destination;
}

export function finishShareOAuth(path: string, authenticated: boolean): string | null {
  const record = readShareReturn();
  const cleared = clearShareReturn();
  if (cleared && authenticated && record?.oauthReturn === path) return record.original;
  const url = new URL(path, location.origin);
  if (url.pathname === "/sign-in" || !url.searchParams.has(attemptParam)) return null;
  url.searchParams.delete(attemptParam);
  return url.pathname + url.search + url.hash;
}
