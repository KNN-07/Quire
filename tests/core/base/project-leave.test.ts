import { expect, test } from "bun:test";
import { z } from "zod";
import { InvitationSchema } from "@quire/contracts";
import { baseFixture, errorEnvelope, okEnvelope } from "./harness";
import { fixtureIds as ids } from "../../fixtures/foundation";

const membershipEnvelope = z.object({ data: z.object({ role: z.string(), version: z.number() }) });
type Fixture = Awaited<ReturnType<typeof baseFixture>>;
type Session = Awaited<ReturnType<Fixture["login"]>>;

async function inviteReviewer(fixture: Fixture, owner: Session, email: string) {
  const project = await fixture.service.getProject(ids.project);
  const created = await fixture.request(`/api/projects/${project.id}/invitations`, {
    method: "POST",
    headers: { ...owner.headers, "idempotency-key": crypto.randomUUID() },
    body: JSON.stringify({ email, role: "reviewer", expectedVersion: project.version }),
  });
  const invitation = z.object({ data: InvitationSchema }).parse(await created.json()).data;
  const mail = z.object({ body: z.string() }).parse(await fixture.runtime.db.get(
    "SELECT body FROM mail_outbox WHERE recipient=? ORDER BY created_at DESC LIMIT 1", [email]));
  return { invitation, token: new URL(mail.body).searchParams.get("token") };
}

async function membership(fixture: Fixture, session: Session) {
  return fixture.request(`/api/projects/${ids.project}/membership`, { headers: session.headers });
}

async function leave(fixture: Fixture, session: Session, expectedVersion: number) {
  return fixture.request(`/api/projects/${ids.project}/leave`, {
    method: "POST", headers: session.headers, body: JSON.stringify({ expectedVersion }),
  });
}

test("lets a freshly invited reviewer leave with their own membership version and removes access", async () => {
  // Given: an outsider who accepted a real reviewer invitation.
  await using fixture = await baseFixture();
  const owner = await fixture.login();
  const reviewer = await fixture.login("outsider@quire.local");
  const { invitation, token } = await inviteReviewer(fixture, owner, reviewer.user.primaryEmail);
  const accepted = await fixture.request(`/api/invitations/${invitation.id}/accept`, {
    method: "POST",
    headers: { ...reviewer.headers, "idempotency-key": crypto.randomUUID() },
    body: JSON.stringify({ token, expectedVersion: 0 }),
  });
  expect(accepted.status).toBe(200);
  const project = await fixture.service.getProject(ids.project);
  const read = await membership(fixture, reviewer);
  expect(read.status).toBe(200);
  const own = membershipEnvelope.parse(await read.json()).data;
  expect(own.role).toBe("reviewer");
  expect(own.version).not.toBe(project.version);
  // When: the stale project row version is offered, then the authoritative membership version.
  const stale = await leave(fixture, reviewer, project.version);
  const left = await leave(fixture, reviewer, own.version);
  // Then: only the membership version is accepted, and every later read is denied.
  expect(stale.status).toBe(409);
  expect(errorEnvelope.parse(await stale.json()).error.code).toBe("STALE_VERSION");
  expect(left.status).toBe(200);
  expect(okEnvelope.parse(await left.json()).data.version).toBe(own.version + 1);
  expect((await fixture.request(`/api/projects/${ids.project}/files?branch=main`, { headers: reviewer.headers })).status).toBe(404);
  expect((await membership(fixture, reviewer)).status).toBe(404);
  const list = z.object({ data: z.object({ items: z.array(z.object({ id: z.string() })) }) })
    .parse(await (await fixture.request("/api/projects", { headers: reviewer.headers })).json());
  expect(list.data.items.map(item => item.id)).not.toContain(ids.project);
});

test("rejects leaving with a membership version changed by the owner and keeps access", async () => {
  // Given: a reviewer who read their membership before the owner changed its role.
  await using fixture = await baseFixture();
  const owner = await fixture.login();
  const reviewer = await fixture.login("sam@quire.local");
  const before = membershipEnvelope.parse(await (await membership(fixture, reviewer)).json()).data;
  const changed = await fixture.request(`/api/projects/${ids.project}/members/${reviewer.user.id}`, {
    method: "PATCH", headers: owner.headers,
    body: JSON.stringify({ role: "viewer", expectedVersion: before.version }),
  });
  expect(changed.status).toBe(200);
  // When: the reviewer leaves with the version read before that change.
  const result = await leave(fixture, reviewer, before.version);
  // Then: the conflict is reported and the changed membership remains in force.
  expect(result.status).toBe(409);
  expect(errorEnvelope.parse(await result.json()).error.code).toBe("STALE_VERSION");
  expect(await fixture.service.role(reviewer.user.id, ids.project)).toBe("viewer");
});

test("reports a revoked membership as not found and refuses owner membership reads", async () => {
  // Given: a viewer the owner already removed, and the owner session.
  await using fixture = await baseFixture();
  const owner = await fixture.login();
  const viewer = await fixture.login("alex@quire.local");
  const own = membershipEnvelope.parse(await (await membership(fixture, viewer)).json()).data;
  const removed = await fixture.request(`/api/projects/${ids.project}/members/${viewer.user.id}`, {
    method: "DELETE", headers: owner.headers, body: JSON.stringify({ expectedVersion: own.version }),
  });
  expect(removed.status).toBe(200);
  // When: the removed viewer leaves and the owner reads a membership.
  const revoked = await leave(fixture, viewer, own.version);
  const ownerRead = await membership(fixture, owner);
  // Then: the viewer gains nothing back and the owner is told to transfer first.
  expect(revoked.status).toBe(404);
  expect(ownerRead.status).toBe(403);
  expect(errorEnvelope.parse(await ownerRead.json()).error.code).toBe("OWNER_CANNOT_LEAVE");
});
