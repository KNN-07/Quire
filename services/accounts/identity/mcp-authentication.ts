import { z } from "zod";
import { BranchSchema, endpoints, IdParamsSchema, IdSchema, McpGrantSchema, McpTokenSchema, ScopeSchema } from "@quire/contracts";
import type { Endpoint, Id, McpPermission, Scope } from "@quire/contracts";
import { ServiceError } from "@quire/runtime";
import type { AuthorizeRequest, ModuleContext, Principal, Transaction } from "@quire/runtime";
import { AccessStore } from "../../core/base/access";
import { requireOrigin } from "./origin";
import { hash } from "./store";
import type { IdentityStore } from "./store";

const permissionActions = {
  read: "read", edit: "files.write", delete: "files.write", review: "thread.create", compile: "compile",
} as const satisfies Record<McpPermission, string>;
type RoutePermission = { readonly permission: McpPermission; readonly source: "grant" | "query" | "body" | "job" };
const routes = new Map<Endpoint, RoutePermission>([
  [endpoints.mcpGrantInfo, { permission: "read", source: "grant" }],
  [endpoints.projectGet, { permission: "read", source: "query" }],
  [endpoints.filesList, { permission: "read", source: "query" }],
  [endpoints.fileDocument, { permission: "read", source: "query" }],
  [endpoints.projectSearch, { permission: "read", source: "query" }],
  [endpoints.threadsList, { permission: "read", source: "query" }],
  [endpoints.historyList, { permission: "read", source: "query" }],
  [endpoints.fileEdit, { permission: "edit", source: "body" }],
  [endpoints.fileCreate, { permission: "edit", source: "body" }],
  [endpoints.filePatch, { permission: "edit", source: "body" }],
  [endpoints.fileDelete, { permission: "delete", source: "body" }],
  [endpoints.threadCreate, { permission: "review", source: "body" }],
  [endpoints.compileCreate, { permission: "compile", source: "body" }],
  [endpoints.compileGet, { permission: "compile", source: "job" }],
  [endpoints.compileCancel, { permission: "compile", source: "job" }],
]);

const projectParams = z.object({ p: IdSchema });
const projectQuery = z.object({ params: projectParams, query: z.object({ branch: BranchSchema }) });
const projectBody = z.object({ params: projectParams, body: z.object({ scope: ScopeSchema }) });
const jobParams = z.object({ params: IdParamsSchema });
const grantRow = z.object({ id: IdSchema, user_id: IdSchema, name: z.string(), project_id: IdSchema,
  branch: BranchSchema, permissions_json: z.string(), expires_at: z.string() });
export const grantColumns = "s.id,s.user_id,g.name,g.project_id,g.branch,g.permissions_json,s.expires_at";

export function readMcpGrant(value: unknown) {
  const row = grantRow.parse(value);
  const grant = McpGrantSchema.parse({ id: row.id, name: row.name, expiresAt: row.expires_at,
    scope: { projectId: row.project_id, branch: row.branch }, permissions: JSON.parse(row.permissions_json) });
  return { grant, userId: row.user_id };
}

function denied(): never {
  throw new ServiceError("MCP_SCOPE_DENIED", 403, "MCP grant does not authorize this request");
}
function sameScope(left: Scope, right: Scope): boolean {
  return left.projectId === right.projectId && left.branch === right.branch;
}

export function hasMcpBearer(request: Request): boolean {
  return /(?:^|,)\s*Bearer[ \t]+qmcp_/i.test(request.headers.get("authorization") ?? "");
}

export async function authorizeMcpScope(context: ModuleContext, userId: Id, scope: Scope,
  permissions: readonly McpPermission[]): Promise<void> {
  const access = new AccessStore(context);
  for (const action of new Set(permissions.map(permission => permissionActions[permission]))) {
    await access.authorize(userId, scope, action);
  }
}

async function assertRouteScope(rule: RoutePermission, input: unknown, scope: Scope, tx: Transaction): Promise<void> {
  switch (rule.source) {
    case "grant": return;
    case "query": {
      const { params, query } = projectQuery.parse(input);
      if (!sameScope({ projectId: params.p, branch: query.branch }, scope)) denied();
      return;
    }
    case "body": {
      const { params, body } = projectBody.parse(input);
      if (params.p !== scope.projectId || !sameScope(body.scope, scope)) denied();
      return;
    }
    case "job": {
      const { params } = jobParams.parse(input);
      if (!await tx.get(`SELECT 1 FROM compile_jobs j JOIN snapshots s ON s.id=j.snapshot_id
        WHERE j.id=? AND s.project_id=? AND s.branch=?`, [params.id, scope.projectId, scope.branch])) denied();
      return;
    }
  }
}

export function mcpAuthentication(context: ModuleContext, repository: IdentityStore) {
  const requests = new WeakMap<Request, { rule: RoutePermission; input: unknown }>();
  async function authenticate(request: Request, tx: Transaction) {
    const route = requests.get(request);
    if (!route) denied();
    const { rule, input } = route;

    if (request.headers.has("cookie") || request.headers.has("x-project-token") ||
        new URL(request.url).searchParams.has("share")) {
      throw new ServiceError("MIXED_CREDENTIALS", 400, "Use a single credential");
    }
    requireOrigin(context, request);
    const token = McpTokenSchema.safeParse(/^Bearer[ \t]+(\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1]);
    if (!token.success) throw new ServiceError("UNAUTHENTICATED", 401, "Invalid MCP credential");

    const now = context.clock.now();
    const value = await tx.get(`SELECT ${grantColumns} FROM identity_mcp_grants g
      JOIN sessions s ON s.id=g.session_id JOIN users u ON u.id=s.user_id
      WHERE s.token_hash=? AND s.expires_at>? AND u.suspended=0 AND u.deleted_at IS NULL`, [hash(token.data), now]);
    if (!value) throw new ServiceError("UNAUTHENTICATED", 401, "MCP grant is invalid or expired");
    const result = readMcpGrant(value);
    const { grant, userId } = result;
    if (!grant.permissions.includes(rule.permission)) denied();
    await assertRouteScope(rule, input, grant.scope, tx);
    if (!await tx.get(`SELECT 1 FROM identity_mcp_grants g JOIN branch_workspaces b
      ON b.id=g.branch_id AND b.project_id=g.project_id AND b.branch=g.branch WHERE g.session_id=?`, [grant.id])) denied();
    await new AccessStore({ ...context, db: tx }).authorize(userId, grant.scope, permissionActions[rule.permission]);
    return result;
  }

  async function inAccountTransaction<T>(work: (tx: Transaction) => Promise<T>): Promise<T> {
    return context.uow.run(async tx => {
      await tx.lock("quire:accounts");
      return work(tx);
    });
  }

  const withAuthorization: AuthorizeRequest = async (request, endpoint, input, handle) => {
    if (!hasMcpBearer(request)) return handle();
    const rule = routes.get(endpoint);
    if (!rule || endpoint.transport !== "json" || input === undefined || requests.has(request)) denied();
    requests.set(request, { rule, input });
    try {
      await inAccountTransaction(tx => authenticate(request, tx));
      const result = await handle();
      if (request.method === "GET") await inAccountTransaction(tx => authenticate(request, tx));
      return result;
    } finally { requests.delete(request); }
  };
  return {
    withAuthorization,
    async principal(request: Request): Promise<Principal> {
      return inAccountTransaction(async tx => {
        const { grant, userId } = await authenticate(request, tx);
        await tx.run("UPDATE sessions SET last_seen_at=? WHERE id=?", [context.clock.now(), grant.id]);
        return { user: await repository.user(userId, tx), sessionId: grant.id, csrfToken: "", operator: false };
      });
    },
    assertScopedMutation: async (request: Request, actorId: Id, scope: Scope, tx: Transaction): Promise<boolean> => {
      if (!hasMcpBearer(request)) return false;
      if (request.method === "GET") denied();
      const { grant, userId } = await authenticate(request, tx);
      if (userId !== actorId || !sameScope(grant.scope, scope)) denied();
      return true;
    },
    info: async (request: Request) => {
      if (!hasMcpBearer(request)) throw new ServiceError("UNAUTHENTICATED", 401, "MCP credential required");
      return inAccountTransaction(async tx => {
        const { grant } = await authenticate(request, tx);
        return grant;
      });
    },
  };
}
