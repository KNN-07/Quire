import { ServiceError } from "@quire/runtime";
import type { ModuleContext } from "@quire/runtime";

export function requireOrigin(context: ModuleContext, request: Request): void {
  if (request.headers.get("origin") !== new URL(context.config.publicUrl).origin ||
      request.headers.get("sec-fetch-site") === "cross-site") {
    throw new ServiceError("ORIGIN_DENIED", 403, "Same-origin request required");
  }
}
