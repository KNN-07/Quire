import { z } from "zod";
import { CountSchema, IdSchema, InstantSchema, ScopeSchema } from "./primitives";
import { IdParamsSchema } from "./endpoint";
import { routesFor, none, noBody } from "./route-builders";

export const McpPermissionSchema = z.enum(["read", "edit", "delete", "review", "compile"]);
export type McpPermission = z.infer<typeof McpPermissionSchema>;
const permissions = z.array(McpPermissionSchema).min(1).max(McpPermissionSchema.options.length)
  .refine(items => items.includes("read") && new Set(items).size === items.length,
    { message: "Include read and select each permission once" });
const fields = {
  name: z.string().trim().min(1).max(80), scope: ScopeSchema, permissions,
};
export const McpGrantSchema = z.strictObject({ ...fields, id: IdSchema, expiresAt: InstantSchema });
export type McpGrant = z.infer<typeof McpGrantSchema>;
export const McpTokenSchema = z.string().regex(/^qmcp_[A-Za-z0-9_-]{43}$/u);
const account = routesFor("A");
export const mcpEndpoints = {
  mcpGrantCreate: account("POST", "/api/me/mcp-grants", { params: none, query: none,
    body: z.strictObject({ ...fields, expiresInDays: CountSchema.min(1).max(30) }),
    output: z.strictObject({ grant: McpGrantSchema, token: McpTokenSchema }) }),
  mcpGrantsList: account("GET", "/api/me/mcp-grants", { params: none, query: none, body: noBody,
    output: z.array(McpGrantSchema) }),
  mcpGrantRevoke: account("DELETE", "/api/me/mcp-grants/:id", { params: IdParamsSchema, query: none,
    body: none, output: z.strictObject({ ok: z.literal(true) }) }),
  mcpGrantInfo: account("GET", "/api/mcp/grant", { params: none, query: none, body: noBody, output: McpGrantSchema }),
};
