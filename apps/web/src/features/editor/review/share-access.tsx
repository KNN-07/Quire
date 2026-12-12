import { useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { endpoints } from "@quire/contracts";
import type { ResponseOf } from "@quire/contracts";
import { Button, Icon } from "../../../ui";
import { editorValue } from "../shared";
import type { ReviewPanelProps } from "../shared";
import { initials, roleName } from "./common";

type Access = ResponseOf<typeof endpoints.accessGet>;
type Member = Access["members"][number];
type MemberRole = "viewer" | "reviewer" | "editor";
type Mutate = (key: string, action: () => Promise<void>, message: string) => Promise<void>;

const memberRoles: readonly { readonly role: MemberRole; readonly hint: string }[] = [
  { role: "viewer", hint: "Can open and read" },
  { role: "reviewer", hint: "Can comment and suggest changes" },
  { role: "editor", hint: "Can edit the project" },
];
const avatarTones = ["blue", "amber", "teal", "rose"] as const;

/** A stable avatar tint per person, so the same collaborator keeps one color everywhere. */
export function avatarTone(key: string): (typeof avatarTones)[number] {
  let hash = 0;
  for (const char of key) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return avatarTones[hash % avatarTones.length] ?? "blue";
}

function RoleMenu({ member, disabled, onRole, onTransfer, onRemove }: {
  readonly member: Member;
  readonly disabled: boolean;
  readonly onRole: (role: MemberRole) => void;
  readonly onTransfer: () => void;
  readonly onRemove: () => void;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);

  // The menu lives in the top layer so it floats above the share dialog instead of being clipped by its scroll area.
  useLayoutEffect(() => {
    const node = menu.current;
    const anchor = trigger.current;
    if (!open || !node || !anchor) return undefined;
    node.showPopover();
    const box = anchor.getBoundingClientRect();
    const size = node.getBoundingClientRect();
    const gap = 4;
    const top = box.bottom + gap + size.height <= innerHeight - gap || box.top - gap - size.height < gap
      ? box.bottom + gap : box.top - gap - size.height;
    node.style.top = `${Math.max(gap, top)}px`;
    node.style.left = `${Math.min(Math.max(gap, box.right - size.width), innerWidth - size.width - gap)}px`;
    node.querySelector<HTMLElement>('[aria-checked="true"],[role^="menuitem"]')?.focus();
    const close = (event: Event) => {
      if (event.type === "pointerdown" && event.target instanceof Node && root.current?.contains(event.target)) return;
      if (event.type === "scroll" && event.target instanceof Node && node.contains(event.target)) return;
      setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("scroll", close, true);
    addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("scroll", close, true);
      removeEventListener("resize", close);
      if (node.matches(":popover-open")) node.hidePopover();
    };
  }, [open]);

  const choose = (action: () => void) => { setOpen(false); trigger.current?.focus(); action(); };
  const navigate = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape" || event.key === "Tab") {
      // Escape closes only this menu, never the surrounding share dialog.
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); trigger.current?.focus(); }
      setOpen(false);
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp" && event.key !== "Home" && event.key !== "End") return;
    event.preventDefault();
    const items = [...event.currentTarget.querySelectorAll<HTMLElement>('[role^="menuitem"]')];
    const index = items.findIndex(item => item === document.activeElement);
    const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1
      : (index + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
    items[next]?.focus();
  };

  return <div className="quire-share__role-menu" ref={root}>
    <Button ref={trigger} size="small" variant="ghost" disabled={disabled}
      aria-haspopup="menu" aria-expanded={open} aria-label={`${member.user.name}'s role: ${roleName(member.role)}`}
      onClick={() => setOpen(value => !value)}>{roleName(member.role)}<Icon name="chevronDown" size={14} className="qe-menu-caret" /></Button>
    {open && <div ref={menu} popover="manual" role="menu" aria-label={`${member.user.name}'s access`}
      className="quire-share__menu" onKeyDown={navigate}>
      {memberRoles.map(({ role, hint }) => <Button key={role} size="small" variant="ghost" role="menuitemradio"
        aria-checked={member.role === role} tabIndex={-1} title={hint}
        onClick={() => choose(() => { if (member.role !== role) onRole(role); })}>
        <span className="quire-share__menu-check">{member.role === role && <Icon name="check" size={14} />}</span>
        {roleName(role)}
      </Button>)}
      <hr />
      <Button size="small" variant="ghost" role="menuitem" tabIndex={-1} onClick={() => choose(onTransfer)}>
        <span className="quire-share__menu-check" />Transfer ownership</Button>
      <Button size="small" variant="ghost" role="menuitem" tabIndex={-1} className="quire-share__menu-danger"
        onClick={() => choose(onRemove)}><span className="quire-share__menu-check" />Remove access</Button>
    </div>}
  </div>;
}

export function ShareAccessLists({ props, access, busy, mutate, onTransfer }: {
  readonly props: ReviewPanelProps;
  readonly access: Access;
  readonly busy: string | null;
  readonly mutate: Mutate;
  readonly onTransfer: (user: Member["user"]) => void;
}) {
  const { client, workspace } = props;
  const actorId = workspace.access.actorId;
  const pendingRequests = access.requests.filter(request => request.status === "pending");
  return <>
    <div className="quire-share__group">
      <h3>People with access</h3>
      <ul className="quire-share__people">
        {access.members.map(member => <li key={member.user.id} className="quire-share__person"
          data-member-id={member.user.id} data-current-role={member.role}>
          <span className="quire-review__avatar" data-tone={avatarTone(member.user.id)} aria-hidden="true">{initials(member.user.name)}</span>
          <span className="quire-share__identity">
            <strong>{member.user.name}{member.user.id === actorId && <span> (you)</span>}</strong>
            <span>{member.user.primaryEmail}</span>
            {member.viaLink && <span>Joined via link</span>}
            {(member.effectiveRole !== member.role || member.capacityLimited) && <span className="quire-share__effective">
              Can only view right now</span>}</span>
          {member.role === "owner" ? <span className="quire-share__owner">Owner</span>
            : <RoleMenu member={member} disabled={busy !== null}
              onRole={role => void mutate(`member-${member.user.id}`, async () => {
                editorValue(await client.call(endpoints.accessMemberPatch, {
                  params: { p: workspace.scope.projectId, id: member.user.id }, query: {},
                  body: { role, expectedVersion: member.version }, headers: workspace.requestHeaders,
                }));
              }, `${member.user.name} is now ${role === "editor" ? "an" : "a"} ${role}.`)}
              onTransfer={() => onTransfer(member.user)}
              onRemove={() => void mutate(`remove-${member.user.id}`, async () => {
                editorValue(await client.call(endpoints.accessMemberDelete, {
                  params: { p: workspace.scope.projectId, id: member.user.id }, query: {},
                  body: { expectedVersion: member.version }, headers: workspace.requestHeaders,
                }));
              }, `${member.user.name} no longer has access.`)} />}
        </li>)}
        {access.invitations.filter(invitation => invitation.status === "pending").map(invitation => <li key={invitation.id} className="quire-share__person" data-invitation>
          <span className="quire-review__avatar" data-tone="pending" aria-hidden="true"><Icon name="mail" size={16} /></span>
          <span className="quire-share__identity"><strong>{invitation.email}</strong>
            <span>Invited as {roleName(invitation.role)} · {invitation.status}</span></span>
          <span className="quire-share__controls">
            <Button size="small" variant="ghost" disabled={busy !== null} busy={busy === `resend-${invitation.id}`}
              onClick={() => void mutate(`resend-${invitation.id}`, async () => {
              editorValue(await client.call(endpoints.invitationResend, {
                params: { p: workspace.scope.projectId, id: invitation.id }, query: {},
                body: { expectedVersion: invitation.version }, headers: workspace.requestHeaders,
              }));
            }, `Invitation resent to ${invitation.email}.`)}>Resend</Button>
            <Button size="small" variant="ghost" disabled={busy !== null} busy={busy === `revoke-${invitation.id}`}
              onClick={() => void mutate(`revoke-${invitation.id}`, async () => {
              editorValue(await client.call(endpoints.invitationDelete, {
                params: { p: workspace.scope.projectId, id: invitation.id }, query: {},
                body: { expectedVersion: invitation.version }, headers: workspace.requestHeaders,
              }));
            }, `Invitation to ${invitation.email} revoked.`)}>Revoke</Button></span>
        </li>)}
      </ul>
    </div>

    {pendingRequests.length > 0 && <div className="quire-share__group">
      <h3>Access requests (<span role="status" aria-label="Pending access requests">{pendingRequests.length}</span>)</h3><ul className="quire-review__list">
        {pendingRequests.map(request =>
          <li key={request.id} className="quire-share__request">
            <div><strong>{request.requester?.name ?? "Unavailable account"} · {roleName(request.role)} requested</strong>
              {request.requester && <p>{request.requester.primaryEmail}</p>}
              <p>{request.message}</p></div>
            <Button size="small" disabled={busy !== null} busy={busy === `decline-${request.id}`}
              onClick={() => void mutate(`decline-${request.id}`, async () => {
              editorValue(await client.call(endpoints.accessDecide, {
                params: { p: workspace.scope.projectId, id: request.id }, query: {},
                body: { accept: false, expectedVersion: request.version },
                headers: { ...workspace.requestHeaders, "idempotency-key": crypto.randomUUID() },
              }));
            }, "Access request declined.")}>Decline</Button>
            <Button size="small" variant="primary" disabled={busy !== null || !request.requester} busy={busy === `accept-${request.id}`}
              onClick={() => void mutate(`accept-${request.id}`, async () => {
              editorValue(await client.call(endpoints.accessDecide, {
                params: { p: workspace.scope.projectId, id: request.id }, query: {},
                body: { accept: true, expectedVersion: request.version },
                headers: { ...workspace.requestHeaders, "idempotency-key": crypto.randomUUID() },
              }));
            }, "Access request accepted.")}>Accept</Button>
          </li>)}
      </ul></div>}
  </>;
}
