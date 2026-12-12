import { useEffect } from "react";
import { SignIn, SignUp, ResetPassword } from "./auth";
import { Settings } from "./settings";
import { OfflineNotice } from "./shared";
import { Invitation } from "./Invitation";
import type { AccountPageProps } from "./shared";
import "./account.css";

export type { AccountPageProps } from "./shared";
export function AccountPage(props: AccountPageProps) {
  const path = new URL(props.path, location.origin).pathname;
  useEffect(() => {
    // Settings owns its title so each tab can name itself.
    if (path.startsWith("/settings")) return;
    document.title = `${path.startsWith("/organization-invitations/") ? "Organization invitation" : path.startsWith("/invitations/") ? "Project invitation" : path === "/verify-email" ? "Verify your email" : path === "/sign-up" ? "Create account" : path === "/reset-password" ? "Reset password" : "Sign in"} · Quire`;
  }, [path]);
  return <div className="account-page"><OfflineNotice />{path.startsWith("/organization-invitations/") ? <Invitation {...props} kind="organization" /> : path.startsWith("/invitations/") ? <Invitation {...props} /> : path === "/sign-in" ? <SignIn {...props} /> : path === "/sign-up" || path === "/verify-email" ? <SignUp {...props} /> : path === "/reset-password" ? <ResetPassword {...props} /> : <Settings {...props} />}</div>;
}
