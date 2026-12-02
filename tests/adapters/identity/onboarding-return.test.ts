import { expect, test } from "bun:test";
import { ServiceError } from "@quire/runtime";
import { returnPath } from "../../../services/adapters/identity/state";

test("OAuth return validation retains protected destinations and admits only canonical onboarding start", () => {
  const origin = "https://quire.example.test";
  for (const path of ["/sign-up?step=start", "/projects", "/projects/project/edit?branch=main#source",
    "/settings/identities", "/settings/billing?plan=price_year&period=year#invoice", "/admin", "/admin/anything?filter=active#detail"]) {
    expect(returnPath(path, origin)).toBe(path);
  }
  for (const path of [
    "https://outside.invalid/sign-up?step=start", "https://quire.example.test/sign-up?step=start",
    "//outside.invalid/sign-up?step=start", "//quire.example.test/sign-up?step=start",
    "sign-up?step=start", "/\\outside.invalid/sign-up?step=start", "/sign-up?step=start\n",
    "/sign-up", "/sign-up?step=create", "/sign-up?step=verify", "/sign-up?step=START",
    "/sign-up?step=start#fragment", "/sign-up?step=start#",
    "/sign-up?step=start&plan=x", "/sign-up?step=start&returnTo=%2Fsettings%2Fbilling",
    "/sign-up?step=start&step=start", "/sign-up?step=start&step=create", "/sign-up?step=start&",
    "/sign-up?%73tep=start", "/sign-up?step=%73tart", "/projects/../sign-up?step=start",
    "/projects/..//outside.invalid/a", "/administrator", "/other",
    "https://quire.example.test/admin", "javascript:alert(1)", "/ad\tmin", "/admin?filter=one\rtwo",
    "/admin#\u007f", "/admin?filter=%00", "/admin?filter=%0A", "/admin#%1f", "/admin%7F",
    "/admin\\section", "/admin?filter=%5c", "/projects/project/edit?share=private",
    "/projects/project/edit?branch=main&%73hare=private", "/projects/project/edit?SHARE=private",
    "/projects/project/edit#share=private", "/projects/project/edit#details?%2573hare=private",
    "/admin?filter=%250A", "/projects/project/edit?%2573hare=private",
  ]) {
    let failure: unknown;
    try { returnPath(path, origin); }
    catch (error) { failure = error; }
    expect(failure).toBeInstanceOf(ServiceError);
    if (failure instanceof ServiceError) expect(failure.code).toBe("OAUTH_RETURN_DENIED");
  }
});
