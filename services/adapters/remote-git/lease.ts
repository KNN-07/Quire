import type { BranchCoordinator, BranchLease, Scope } from "@quire/contracts";

/**
 * Editor reads hold the branch lease for milliseconds at a time, so a remote
 * action waits for release notifications up to a short deadline instead of
 * failing on the first overlap.
 */
export async function acquireBranchLease(
  branches: BranchCoordinator,
  scope: Scope,
  ttlMs: number,
  waitMs = 10_000,
): Promise<BranchLease | null> {
  const deadline = Date.now() + waitMs;
  for (;;) {
    const lease = await branches.acquire(scope, crypto.randomUUID(), ttlMs);
    if (lease || Date.now() >= deadline) return lease;
    await new Promise<void>((resolve) => {
      let settled = false;
      const settle = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        unsubscribe();
        resolve();
      };
      const unsubscribe = branches.subscribe((changed) => {
        if (changed.projectId === scope.projectId && changed.branch === scope.branch) settle();
      });
      const timer = setTimeout(settle, Math.min(250, Math.max(0, deadline - Date.now())));
    });
  }
}
