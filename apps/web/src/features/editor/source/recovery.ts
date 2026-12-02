import { z } from "zod";
import { FileEntrySchema } from "@quire/contracts";
import type { Id, Scope } from "@quire/contracts";

const copiesSchema = z.array(z.strictObject({
  key: z.string(), file: FileEntrySchema.unwrap().pick({ id: true, path: true }), text: z.string(),
}));
export type RetainedSource = z.infer<typeof copiesSchema>[number];
export type RecoveryRecord = RetainedSource | { readonly key: string; readonly raw: string };

// Keep copies available to a remounted editor if closing the transport hit a storage error.
const memory = new Map<string, readonly RetainedSource[]>();

export function retainedSourceKey(actorId: Id, scope: Scope): string {
  return `quire.source-recovery.${JSON.stringify([actorId, scope.projectId, scope.branch])}`;
}

function storedRecords(key: string): Map<string, readonly RecoveryRecord[]> {
  const storage = globalThis.sessionStorage;
  const records = new Map<string, readonly RecoveryRecord[]>();
  if (!storage) return records;
  const keys = [key];
  for (let index = 0; index < storage.length; index++) {
    const candidate = storage.key(index);
    if (candidate?.startsWith(`${key}/`)) keys.push(candidate);
  }
  for (const storageKey of keys) {
    const raw = storage.getItem(storageKey);
    if (raw === null) continue;
    try {
      const copies = copiesSchema.safeParse(JSON.parse(raw));
      if (copies.success) {
        records.set(storageKey, copies.data);
        continue;
      }
    } catch (cause) {
      if (!(cause instanceof SyntaxError)) throw cause;
    }
    records.set(storageKey, [{ key: storageKey, raw }]);
  }
  return records;
}

export function readRetainedSource(key: string): readonly RecoveryRecord[] {
  const copies = memory.get(key) ?? [];
  try {
    const stored = [...storedRecords(key).values()].flat();
    return [...new Map([...stored, ...copies].map(entry => [entry.key, entry])).values()];
  } catch (cause) {
    if (!(cause instanceof DOMException)) throw cause;
    return copies;
  }
}

export function saveRetainedSource(key: string, copies: readonly RetainedSource[]): void {
  if (!copies.length) return;
  const stored = storedRecords(key);
  const previous = stored.get(key) ?? [];
  const storedKeys = new Set([...stored.values()].flat().map(entry => entry.key));
  const additions = copies.filter(entry => !storedKeys.has(entry.key));
  if (additions.length) {
    // Keep the original bytes in place if an older record cannot be decoded.
    if (previous.some(entry => "raw" in entry)) {
      sessionStorage.setItem(`${key}/${crypto.randomUUID()}`, JSON.stringify(additions));
    } else sessionStorage.setItem(key, JSON.stringify([...previous, ...additions]));
  }
  memory.delete(key);
}

export function retainClosingSource(key: string, copies: readonly RetainedSource[]): void {
  try { saveRetainedSource(key, copies); }
  catch (cause) {
    if (!(cause instanceof DOMException)) throw cause;
    memory.set(key, copies);
  }
}

export function discardRetainedSource(key: string, copyKey: string): void {
  for (const [storageKey, entries] of storedRecords(key)) {
    const remaining = entries.filter(entry => entry.key !== copyKey);
    if (remaining.length === entries.length) continue;
    if (remaining.length) sessionStorage.setItem(storageKey, JSON.stringify(remaining));
    else sessionStorage.removeItem(storageKey);
  }
  const remaining = memory.get(key)?.filter(entry => entry.key !== copyKey);
  if (remaining?.length) memory.set(key, remaining);
  else memory.delete(key);
}
