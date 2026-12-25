import { useEffect, useState } from "react";
import { endpoints, IdSchema } from "@quire/contracts";
import type { ResponseOf } from "@quire/contracts";
import { BrandMark, Button, Spinner } from "../../ui";
import { mutationHeaders, Notice, unwrap, useAction } from "./shared";
import type { AccountPageProps } from "./shared";

export function Invitation(props: AccountPageProps & { readonly kind?: "project" | "organization" }) {
  const kind = props.kind ?? "project";
  const url = new URL(props.path, location.origin);
  const rawId = url.pathname.split("/")[2] ?? "";
  const token = url.searchParams.get("token");
  const [preview, setPreview] = useState<{ readonly invitation: ResponseOf<typeof endpoints.invitationGet>["invitation"]; readonly name: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [signIn, setSignIn] = useState(false);
  const [error, setError] = useState("");
  const [accepted, setAccepted] = useState(false);
  const action = useAction();
  const switchAccount = useAction();
  const signInPath = `/sign-in?returnTo=${encodeURIComponent(url.pathname + url.search)}`;
  useEffect(() => {
    const id = IdSchema.safeParse(rawId);
    setPreview(null); setError(""); setSignIn(false); setAccepted(false);
    if (!id.success) { setError("This invitation link is invalid."); setLoading(false); return undefined; }
    const controller = new AbortController();
    setLoading(true);
    const input = { params: { id: id.data }, query: {}, body: undefined };
    const response = kind === "organization"
      ? props.client.call(endpoints.organizationInvitationGet, input, controller.signal)
      : props.client.call(endpoints.invitationGet, input, controller.signal);
    void response.then(result => {
      if (controller.signal.aborted) return;
      if ("error" in result) {
        if (result.error.code === "UNAUTHENTICATED") setSignIn(true);
        else setError(result.error.code === "NOT_FOUND" ? "This invitation link is invalid or no longer available." : result.error.message);
      } else setPreview({ invitation: result.data.invitation, name: "organizationName" in result.data ? result.data.organizationName : result.data.projectName });
      setLoading(false);
    }).catch((failure: unknown) => {
      if (controller.signal.aborted) return;
      if (!(failure instanceof Error)) throw failure;
      setError(failure.message); setLoading(false);
    });
    return () => controller.abort();
  }, [props.client, rawId, token, kind]);
  const invitation = preview?.invitation;
  return <main className="account-reset">
    <a href="/" aria-label="Quire home"><BrandMark /></a>
    <section className="account-reset__card account-stack" aria-labelledby="invitation-title">
      <h1 id="invitation-title">{accepted ? "Invitation accepted" : kind === "organization" ? "Organization invitation" : "Project invitation"}</h1>
      {loading ? <Spinner label="Loading invitation" /> : signIn ? <>
        <p>Sign in with the verified email address that received this invitation.</p>
        <Button variant="primary" onClick={() => props.navigate(signInPath)}>Sign in to continue</Button>
      </> : preview && invitation ? <>
        <h2>{preview.name}</h2>
        <div className="account-facts"><p>Invited email: <strong>{invitation.email}</strong></p><p>Requested access: <strong className="account-role">{invitation.role}</strong></p>
          {!accepted && invitation.status === "pending" && token && <p>Expires <time dateTime={invitation.expiresAt}>{new Date(invitation.expiresAt).toLocaleString()}</time>.</p>}</div>
        {accepted || invitation.status === "accepted" ? <>
          {!accepted && <p role="status">This invitation is accepted.</p>}
          <Button variant="primary" onClick={() => props.navigate(kind === "organization" ? "/settings/organizations" : `/projects/${invitation.projectId}/edit`)}>{kind === "organization" ? "Open organizations" : "Open project"}</Button>
        </>
          : invitation.status !== "pending" ? <p>This invitation {invitation.status === "expired" ? "has expired" : "was revoked"}. Ask the owner for a new invitation if you still need access.</p>
          : !token ? <p>The invitation token is missing. Open the complete link from your invitation email.</p>
          : <>
            <p>Accepting adds this account to the {kind}.{kind === "organization" && " Membership does not include a licensed seat. An administrator can assign one later."}</p>
            <Button variant="primary" busy={action.busy} onClick={() => void action.run(async () => {
              const input = { params: { id: invitation.id }, query: {},
                body: { token, expectedVersion: invitation.version }, headers: mutationHeaders() };
              if (kind === "organization") unwrap(await props.client.call(endpoints.organizationInvitationAccept, input));
              else unwrap(await props.client.call(endpoints.invitationAccept, input));
              await props.onSessionChange();
              setAccepted(true);
            })}>Accept invitation</Button>
          </>}
      </> : error && <><Notice error={error} message="" /><Button busy={switchAccount.busy} onClick={() => void switchAccount.run(async () => {
        // Sign-in skips its form while a session exists, so end this one before choosing another account.
        if (props.signedIn !== false) {
          unwrap(await props.client.call(endpoints.authLogout, { params: {}, query: {}, body: {} }));
          await props.onSessionChange();
        }
        props.navigate(signInPath);
      })}>Sign in with another account</Button></>}
      <Notice {...action} /><Notice {...switchAccount} />
      <a href="/projects">Back to projects</a>
    </section>
  </main>;
}
