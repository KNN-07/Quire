import { expect, spyOn, test } from "bun:test";
import { rejects } from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { endpoints, McpGrantSchema, McpTokenSchema, FileEntrySchema, EnvironmentSchema, CompileJobSchema, parseResourceVersionTag } from "@quire/contracts";
import type { McpPermission } from "@quire/contracts";
import { z } from "zod";
import * as git from "../../services/core/git";
import * as compiler from "../../services/compiler";
import { reviewFixture } from "../core/review/harness";
import { fixtureIds as ids } from "../fixtures/foundation";
import { startMcp } from "./mcp-client";

const scope = { projectId: ids.project, branch: "main" };
const grantResult = z.object({ data: endpoints.mcpGrantCreate.output });
type Fixture = Awaited<ReturnType<typeof reviewFixture>>;
const bearer = (token: string) => ({ authorization: "Bearer " + token });
async function issue(fixture: Fixture, headers: HeadersInit, permissions: McpPermission[], project = scope) {
  const response = await fixture.request(endpoints.mcpGrantCreate.path, { method: "POST", headers,
    body: JSON.stringify({ name: "Test agent", scope: project, permissions, expiresInDays: 1 }) });
  expect(response.ok).toBe(true);
  return grantResult.parse(await response.json()).data;
}
async function connect(fixture: Fixture, token: string) {
  const path = join(fixture.path, crypto.randomUUID() + ".json");
  const child = Bun.spawn([process.execPath, resolve(import.meta.dir, "../../apps/mcp/connect.ts"), fixture.url.origin], {
    env: { ...process.env, QUIRE_MCP_CONNECTION: path }, cwd: fixture.path, stdin: new Blob([token + "\n"]),
    stdout: "pipe", stderr: "pipe",
  });
  const [status, out, err] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
  expect(out + err).not.toContain(token);
  expect(status).toBe(0);
  expect((await stat(path)).mode & 0o777).toBe(0o600);
  expect(McpTokenSchema.parse(JSON.parse(await readFile(path, "utf8")).token)).toBe(token);
  return startMcp(path, fixture.path);
}

test("a read grant lists one project and rejects writes and account access at the HTTP boundary", async () => {
  await using fixture = await reviewFixture({ localOrigin: true });
  const owner = await fixture.login();
  const second = await fixture.create(owner.headers);
  const { token, grant } = await issue(fixture, owner.headers, ["read"]);
  const headers = bearer(token);
  expect((await fixture.request(endpoints.mcpGrantInfo.path, { headers })).status).toBe(200);
  const grants = await fixture.request(endpoints.mcpGrantsList.path, { headers: owner.headers });
  const raw = await grants.text();
  expect(raw).not.toContain(token);
  expect(z.object({ data: z.array(McpGrantSchema) }).parse(JSON.parse(raw)).data).toEqual([grant]);
  await using client = await connect(fixture, token);
  const names = (await client.client.listTools()).tools.map(tool => tool.name);
  expect(names).toContain("read_file");
  for (const denied of ["edit_file", "create_folder", "move_file", "delete_file", "create_thread", "cancel_compile"]) {
    expect(names).not.toContain(denied);
  }
  expect(await client.call("list_projects")).toMatchObject({ items: [{ id: scope.projectId }], nextCursor: null });
  expect(await client.call("read_file", { fileId: ids.mainFile })).toMatchObject({ file: { id: ids.mainFile } });
  const files = "/api/projects/" + scope.projectId + "/files";
  expect((await fixture.request(files + "?branch=main", { headers })).status).toBe(200);
  expect((await fixture.request(files, { method: "POST", headers: { ...headers, "idempotency-key": crypto.randomUUID() },
    body: JSON.stringify({ scope, path: "denied.tex", expectedVersion: 0, kind: "file" }) })).status).toBe(403);
  for (const path of ["/api/me", "/api/projects", "/api/me/mcp-grants", "/api/projects/" + second.id + "/files?branch=main"]) {
    expect([401, 403, 404]).toContain((await fixture.request(path, { headers })).status);
  }
  for (const cookie of [token, token.slice("qmcp_".length)]) {
    expect((await fixture.request("/api/me", { headers: { cookie: "quire_session=" + cookie } })).status).toBe(401);
  }
  expect((await fixture.request(endpoints.mcpGrantCreate.path, { method: "POST", headers,
    body: JSON.stringify({ name: "Second", scope, permissions: ["read","edit"], expiresInDays: 30 }) })).status).toBe(403);
  const revoked = await fixture.request("/api/me/mcp-grants/" + grant.id, {
    method: "DELETE", headers: owner.headers, body: "{}",
  });
  expect(revoked.ok).toBe(true);
  await rejects(client.call("read_file", { fileId: ids.mainFile }));
  expect((await fixture.request("/api/me", { headers: owner.headers })).status).toBe(200);
}, 30_000);

test("a grant loses access after role changes and expires independently of its owner's session", async () => {
  await using fixture = await reviewFixture({ localOrigin: true });
  const editor = await fixture.login("mai@quire.local");
  const owner = await fixture.login();
  const grant = await issue(fixture, editor.headers, ["read", "edit"]);
  const target = "/api/me/mcp-grants/" + grant.grant.id;
  expect([403, 404]).toContain((await fixture.request(target, { method: "DELETE", headers: owner.headers, body: "{}" })).status);
  const create = () => fixture.request("/api/projects/" + ids.project + "/files", {
    method: "POST", headers: { ...bearer(grant.token), "idempotency-key": crypto.randomUUID() },
    body: JSON.stringify({ scope, path: "denied.tex", kind: "file", expectedVersion: 0 }),
  });
  await fixture.runtime.db.run("UPDATE project_members SET role='viewer' WHERE project_id=? AND user_id=?", [ids.project, ids.mai]);
  expect((await create()).status).toBe(403);
  expect((await fixture.request("/api/projects/" + ids.project + "/files?branch=main", { headers: bearer(grant.token) })).status).toBe(200);
  fixture.setTime(grant.grant.expiresAt);
  expect((await fixture.request(endpoints.mcpGrantInfo.path, { headers: bearer(grant.token) })).status).toBe(401);
  expect((await fixture.request("/api/me", { headers: editor.headers })).status).toBe(200);
}, 30_000);

test("revocation during file preparation prevents journal admission", async () => {
  await using fixture = await reviewFixture({ localOrigin: true });
  const owner = await fixture.login();
  const { token, grant } = await issue(fixture, owner.headers, ["read", "edit"]);
  const blobs = fixture.runtime.blobs;
  const put = blobs.put.bind(blobs);
  const preparing = spyOn(blobs, "put").mockImplementationOnce(async bytes => {
    const revoked = await fixture.request("/api/me/mcp-grants/" + grant.id, {
      method: "DELETE", headers: owner.headers, body: "{}",
    });
    expect(revoked.ok).toBe(true);
    return put(bytes);
  });
  try {
    const response = await fixture.request("/api/projects/" + scope.projectId + "/files", {
      method: "POST", headers: { ...bearer(token), "idempotency-key": crypto.randomUUID() },
      body: JSON.stringify({ scope, kind: "file", path: "queued.tex", text: "queued", expectedVersion: 0 }),
    });
    expect(response.status).toBe(401);
    expect((await fixture.service.getBranch(scope)).revision).toBe(0);
    expect((await fixture.service.listFiles(scope)).some(file => file.path === "queued.tex")).toBe(false);
  } finally { preparing.mockRestore(); }
}, 30_000);

test("removing a branch releases its grants from the active list and quota", async () => {
  await using fixture = await reviewFixture({ localOrigin: true, extraModules: [
    { id: "024-k-git", lane: "K", order: 24, register: git.register, migrations: git.migrations },
  ] });
  const owner = await fixture.login();
  const base = "/api/projects/" + scope.projectId;
  const topic = { ...scope, branch: "temporary" };
  const revision = async (branch: string) => parseResourceVersionTag((await fixture.request(
    base + "/git/status?branch=" + branch, { headers: owner.headers })).headers.get("etag"));
  expect((await fixture.request(base + "/git/branches", { method: "POST", headers: { ...owner.headers,
    "idempotency-key": crypto.randomUUID() }, body: JSON.stringify({ name: topic.branch, from: scope.branch,
      expectedVersion: await revision(scope.branch) }) })).ok).toBe(true);
  for (let index = 0; index < 20; index++) await issue(fixture, owner.headers, ["read"], topic);
  expect((await fixture.request(base + "/git/branches/" + topic.branch, { method: "DELETE", headers: owner.headers,
    body: JSON.stringify({ scope: topic, expectedVersion: await revision(topic.branch) }) })).ok).toBe(true);
  const grants = await fixture.request(endpoints.mcpGrantsList.path, { headers: owner.headers });
  expect(await grants.json()).toMatchObject({ data: [] });
  await issue(fixture, owner.headers, ["read"]);
}, 30_000);

test("deleting a project revokes its grants and releases their quota", async () => {
  await using fixture = await reviewFixture({ localOrigin: true });
  const owner = await fixture.login();
  const project = await fixture.create(owner.headers);
  const projectScope = { projectId: project.id, branch: project.defaultBranch };
  for (let index = 0; index < 20; index++) await issue(fixture, owner.headers, ["read"], projectScope);
  const removed = await fixture.request("/api/projects/" + project.id, { method: "DELETE", headers: owner.headers,
    body: JSON.stringify({ confirmation: project.name, expectedVersion: project.version }) });
  expect(removed.ok).toBe(true);
  const grants = await fixture.request(endpoints.mcpGrantsList.path, { headers: owner.headers });
  expect(await grants.json()).toMatchObject({ data: [] });
  expect(await fixture.runtime.db.get("SELECT session_id FROM identity_mcp_grants WHERE project_id=?", [project.id])).toBeNull();
  await issue(fixture, owner.headers, ["read"]);
}, 30_000);

test("a scoped agent manages a folder, file, review and compile while another branch stays private", async () => {
  await using fixture = await reviewFixture({ localOrigin: true, extraModules: [
    { id: "024-k-git", lane: "K", order: 24, register: git.register, migrations: git.migrations },
    { id: "030-c-compiler", lane: "C", order: 30, register: compiler.register, migrations: compiler.migrations },
  ] });
  const owner = await fixture.login();
  const base = "/api/projects/" + scope.projectId;
  const topic = { ...scope, branch: "notes" };
  const status = await fixture.request(base + "/git/status?branch=main", { headers: owner.headers });
  const branch = await fixture.request(base + "/git/branches", { method: "POST",
    headers: { ...owner.headers, "idempotency-key": crypto.randomUUID() },
    body: JSON.stringify({ name: topic.branch, from: scope.branch, expectedVersion: parseResourceVersionTag(status.headers.get("etag")) }) });
  expect(branch.ok).toBe(true);
  const { token } = await issue(fixture, owner.headers, ["read", "edit", "review", "compile", "delete"], topic);
  const headers = bearer(token);
  await using agent = await connect(fixture, token);
  const tree = async () => z.object({ files: z.array(FileEntrySchema), branchRevision: z.number() }).parse(await agent.call("list_files"));
  const version = async () => (await tree()).branchRevision;
  expect((await agent.client.listTools()).tools).toHaveLength(15);
  const folder = FileEntrySchema.parse(await agent.call("create_folder", {
    path: "notes", expectedVersion: await version(), requestId: crypto.randomUUID(),
  }));
  const file = FileEntrySchema.parse(await agent.call("create_file", { path: "notes/first.tex", text: "blue",
    expectedVersion: await version(), requestId: crypto.randomUUID() }));
  expect(await agent.call("move_file", { fileId: file.id, path: "notes/second.tex", expectedVersion: await version() }))
    .toMatchObject({ path: "notes/second.tex" });
  expect(await agent.call("create_thread", { body: "Check the sign.", expectedVersion: await version(), requestId: crypto.randomUUID() }))
    .toMatchObject({ scope: topic, comments: [{ body: "Check the sign.", authorId: owner.user.id }] });
  expect(await agent.call("list_threads")).toMatchObject({ items: [{ scope: topic }] });
  const history = z.object({ items: z.array(z.unknown()).nonempty() }).parse(await agent.call("list_history", { limit: 1 }));
  expect(history.items).toHaveLength(1);
  expect(await agent.call("delete_file", { fileId: folder.id, expectedVersion: await version() })).toMatchObject({ ok: true });
  expect((await tree()).files.find(entry => entry.id === file.id)).toBeUndefined();

  expect((await fixture.request(base + "/files?branch=main", { headers: owner.headers })).status).toBe(200);
  expect((await fixture.request(base + "/files?branch=main", { headers })).status).toBe(403);
  const mainTree = await fixture.service.getBranch(scope);
  const denied = await fixture.request(base + "/files", { method: "POST", headers: { ...headers, "idempotency-key": crypto.randomUUID() },
    body: JSON.stringify({ scope, kind: "file", path: "wrong-branch.tex", expectedVersion: mainTree.revision }) });
  expect(denied.status).toBe(403);
  expect((await fixture.service.getBranch(scope)).revision).toBe(mainTree.revision);
  const env = z.object({ manifest_json: z.string() }).parse(await fixture.runtime.db.get(
    "SELECT manifest_json FROM environments WHERE id=?", [ids.environment]));
  const manifest = EnvironmentSchema.parse(JSON.parse(env.manifest_json));
  compiler.configureCompilerEnvironments(fixture.runtime, {
    resolve: async () => ({ ...manifest, available: true, engines: ["pdflatex"] }), build: () => { throw new Error("No worker in this fixture"); },
  });
  const mainJob = await fixture.request(base + "/compiles", { method: "POST", headers: { ...owner.headers,
    "idempotency-key": crypto.randomUUID() }, body: JSON.stringify({ scope, expectedRevision: mainTree.revision, clean: false }) });
  const other = z.object({ data: CompileJobSchema }).parse(await mainJob.json()).data;
  const otherJob = "/api/compiles/" + other.id;
  expect((await fixture.request(otherJob, { headers })).status).toBe(403);
  expect((await fixture.request(otherJob + "/cancel", { method: "POST", headers, body: JSON.stringify({ expectedVersion: 0 }) })).status).toBe(403);
  const own = CompileJobSchema.parse(await agent.call("compile_project", { expectedRevision: await version(), requestId: crypto.randomUUID() }));
  const service = fixture.runtime.services.get("compiler");
  if (!(service instanceof compiler.CompilerService)) throw new Error("Expected native compiler service");
  const diff = await service.store.artifact({ jobId: own.id, name: "diff-overlay.pdf", kind: "diff",
    mime: "application/pdf", bytes: new TextEncoder().encode("comparison fixture") });
  const browserJob = await fixture.request("/api/compiles/" + own.id, { headers: owner.headers });
  expect(z.object({ data: CompileJobSchema }).parse(await browserJob.json()).data.artifacts).toContainEqual(diff);
  expect(CompileJobSchema.parse(await agent.call("get_compile", { jobId: own.id })).artifacts).toEqual([]);
  const job = z.object({ version: z.number(), status: z.literal("queued") }).parse(
    await agent.call("get_compile", { jobId: own.id, includeVersion: true }));
  const temporary = await issue(fixture, owner.headers, ["read", "compile"], topic);
  const temporaryHeaders = bearer(temporary.token);
  const revoke = async () => {
    expect((await fixture.request("/api/me/mcp-grants/" + temporary.grant.id, {
      method: "DELETE", headers: owner.headers, body: "{}",
    })).ok).toBe(true);
  };
  const snapshot = fixture.service.readSnapshot.bind(fixture.service);
  const read = spyOn(fixture.service, "readSnapshot").mockImplementationOnce(async id => {
    await revoke();
    return snapshot(id);
  });
  const key = crypto.randomUUID();
  try {
    const queue = await fixture.request(base + "/compiles", { method: "POST", headers: {
      ...temporaryHeaders, "idempotency-key": key }, body: JSON.stringify({ scope: topic, expectedRevision: await version(), clean: false }) });
    expect(queue.status).toBe(401);
    expect(await fixture.runtime.db.get("SELECT id FROM compile_jobs WHERE idempotency_key=?", [key])).toBeNull();
  } finally { read.mockRestore(); }

  const cancelGrant = await issue(fixture, owner.headers, ["read", "compile"], topic);
  const get = service.store.get.bind(service.store);
  const lookup = spyOn(service.store, "get").mockImplementationOnce(async id => {
    expect((await fixture.request("/api/me/mcp-grants/" + cancelGrant.grant.id, {
      method: "DELETE", headers: owner.headers, body: "{}",
    })).ok).toBe(true);
    return get(id);
  });
  try {
    expect((await fixture.request("/api/compiles/" + own.id + "/cancel", { method: "POST", headers: bearer(cancelGrant.token),
      body: JSON.stringify({ expectedVersion: job.version }) })).status).toBe(401);
    expect((await service.store.get(own.id)).status).toBe("queued");
  } finally { lookup.mockRestore(); }
  expect(await agent.call("cancel_compile", { jobId: own.id, expectedVersion: job.version })).toMatchObject({ ok: true });
  expect(await agent.call("get_compile", { jobId: own.id })).toMatchObject({ status: "canceled" });
}, 30_000);
