import { z } from "zod";
import { endpoint, noInput } from "./endpoint";
import type { Endpoint } from "./endpoint";
import { InstantSchema } from "./primitives";
import { accountEndpoints } from "./routes-accounts";
import { coreEndpoints } from "./routes-core";
import { compilerEndpoints } from "./routes-compiler";
import { adapterEndpoints } from "./routes-adapters";
import { operationEndpoints } from "./routes-operations";
import { transportEndpoints } from "./routes-transports";
import { samlAdministrationEndpoints } from "./routes-saml-administration";
import { billingUsageEndpoints } from "./routes-billing-usage";
import { mcpEndpoints } from "./mcp";

export const HealthSchema = z.strictObject({
  status: z.literal("ok"), runtime: z.string(), database: z.enum(["sqlite", "postgres"]), at: InstantSchema,
});
export const endpoints = {
  health: endpoint({ method: "GET", path: "/api/health", lane: "F" }, { input: noInput, output: HealthSchema }),
  ...accountEndpoints, ...coreEndpoints, ...compilerEndpoints,
  ...adapterEndpoints, ...operationEndpoints, ...transportEndpoints,
  ...samlAdministrationEndpoints,
  ...billingUsageEndpoints, ...mcpEndpoints,
} as const;
export type EndpointName = keyof typeof endpoints;
export const endpointRegistry: readonly Endpoint[] = Object.freeze(Object.values(endpoints));
