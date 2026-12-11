import { endpoints, IdSchema, InstantSchema } from "@quire/contracts";
import type { Id } from "@quire/contracts";
import { ServiceError } from "@quire/runtime";
import type { ModuleContext, Transaction } from "@quire/runtime";
import type { Authentication } from "./authentication";
import { authorizeMcpScope, grantColumns, readMcpGrant } from "./mcp-authentication";
import { hash, newId, secret } from "./store";

const maxActiveGrants = 20;

export function registerMcpGrants(context: ModuleContext, auth: Authentication): void {
  const { clock, routes, uow } = context;

  async function manage<T>(request: Request, work: (tx: Transaction, ownerId: Id) => Promise<T>): Promise<T> {
    return uow.run(async tx => {
      await tx.lock("quire:accounts");
      const principal = await auth.requireGrantManager(request, tx);
      return work(tx, principal.user.id);
    });
  }

  routes.register(endpoints.mcpGrantCreate, async ({ body }, { request }) => manage(request, async (tx, ownerId) => {
    const { name, scope, permissions } = body;
    await authorizeMcpScope({ ...context, db: tx }, ownerId, scope, permissions);
    const branch = await tx.get<{ id: string }>("SELECT id FROM branch_workspaces WHERE project_id=? AND branch=?",
      [scope.projectId, scope.branch]);
    if (!branch) throw new ServiceError("NOT_FOUND", 404, "Branch not found");

    const now = clock.now();
    await tx.run(`DELETE FROM sessions WHERE user_id=? AND id IN (
      SELECT g.session_id FROM identity_mcp_grants g LEFT JOIN branch_workspaces b ON b.id=g.branch_id
      WHERE sessions.expires_at<=? OR b.id IS NULL)`, [ownerId, now]);
    const grants = await tx.all(`SELECT s.id FROM sessions s JOIN identity_mcp_grants g ON g.session_id=s.id
      WHERE s.user_id=? AND s.expires_at>? LIMIT ?`, [ownerId, now, maxActiveGrants]);
    if (grants.length >= maxActiveGrants) {
      throw new ServiceError("MCP_GRANT_LIMIT", 409, `Revoke a grant before creating more than ${maxActiveGrants} active MCP grants`);
    }

    const id = newId();
    const token = `qmcp_${secret()}`;
    const expiresAt = InstantSchema.parse(new Date(Date.parse(now) + body.expiresInDays * 86_400_000).toISOString());
    await tx.run(`INSERT INTO sessions(id,user_id,token_hash,csrf_hash,created_at,expires_at,last_seen_at,user_agent)
      VALUES(?,?,?,'',?,?,?,'Quire MCP')`, [id, ownerId, hash(token), now, expiresAt, now]);
    await tx.run(`INSERT INTO identity_mcp_grants(session_id,name,project_id,branch,branch_id,permissions_json)
      VALUES(?,?,?,?,?,?)`, [id, name, scope.projectId, scope.branch, IdSchema.parse(branch.id), JSON.stringify(permissions)]);
    return { grant: { id, name, scope, permissions, expiresAt }, token };
  }));

  routes.register(endpoints.mcpGrantsList, async (_input, { request }) => manage(request, async (tx, ownerId) => {
    const rows = await tx.all(`SELECT ${grantColumns} FROM identity_mcp_grants g JOIN sessions s ON s.id=g.session_id
      JOIN branch_workspaces b ON b.id=g.branch_id
      WHERE s.user_id=? AND s.expires_at>? ORDER BY s.created_at DESC,s.id`, [ownerId, clock.now()]);
    return rows.map(row => readMcpGrant(row).grant);
  }));

  routes.register(endpoints.mcpGrantRevoke, async ({ params }, { request }) => {
    await manage(request, async (tx, ownerId) => {
      const removed = await tx.run(`DELETE FROM sessions WHERE id=? AND user_id=?
        AND id IN (SELECT session_id FROM identity_mcp_grants)`, [params.id, ownerId]);
      if (removed.changes !== 1) throw new ServiceError("NOT_FOUND", 404, "MCP grant not found");
      await context.events.record(tx, { topic: "session.revoked", aggregateId: ownerId,
        payload: { userId: ownerId, sessionId: params.id } });
    });
    await context.events.dispatch();
    return { ok: true as const };
  });

  routes.register(endpoints.mcpGrantInfo, (_input, { request }) => auth.mcpGrantInfo(request));
}
