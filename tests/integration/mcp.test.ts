import { expect, test } from "bun:test";
import { rejects } from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { CallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { FileEntrySchema, CompileJobSchema, EnvironmentSchema } from "@quire/contracts";
import { z } from "zod";
import { configureCompilerEnvironments, migrations, register } from "../../services/compiler";
import { peer, reviewFixture, sourceDoc } from "../core/review/harness";
import { fixtureIds as ids } from "../fixtures/foundation";

const scope = { projectId: ids.project, branch: "main" };
const document = z.object({ file: FileEntrySchema, text: z.string() });

async function agent(fixture: Awaited<ReturnType<typeof reviewFixture>>, email: string) {
  const session = await fixture.login(email);
  const path = join(fixture.path, session.user.id + ".json");
  const token = session.headers.cookie.replace(/^quire_session=/, "");
  await writeFile(path, JSON.stringify({ origin: fixture.url.origin, token }), { mode: 0o600 });
  const client = new Client({ name: "quire-acceptance", version: "1" });
  const transport = new StdioClientTransport({
    command: process.execPath, args: [resolve(import.meta.dir, "../../apps/mcp/server.ts")],
    env: { QUIRE_MCP_CONNECTION: path }, cwd: fixture.path,
  });
  try {
    await client.connect(transport);
  } catch (error) {
    await transport.close();
    throw error;
  }
  return {
    session, client,
    async call(name: string, args: Record<string, unknown> = {}): Promise<unknown> {
      const result = CallToolResultSchema.parse(await client.callTool({ name, arguments: args }));
      const block = result.content[0];
      if (block?.type !== "text") throw new Error("Expected an MCP text result");
      if (result.isError) throw new Error(block.text);
      return JSON.parse(block.text);
    },
    [Symbol.asyncDispose]: () => client.close(),
  };
}

test("an MCP editor discovers a shared project and publishes a versioned edit to a subscribed editor", async () => {
  await using fixture = await reviewFixture({ localOrigin: true });
  await using editor = await agent(fixture, "mai@quire.local");
  const tools = await editor.client.listTools();
  expect(tools.tools.map(tool => tool.name).sort()).toEqual([
    "compile_project", "create_file", "edit_file", "get_compile", "list_files", "list_projects", "read_file", "search_files",
  ]);
  expect(await editor.call("list_projects", { limit: 1 })).toMatchObject({
    items: [{ id: ids.project, role: "editor" }],
  });
  const { files, branchRevision } = z.object({
    files: z.array(FileEntrySchema), branchRevision: z.number(),
  }).parse(await editor.call("list_files", scope));
  expect(files.map(file => file.id)).toContain(ids.mainFile);
  const create = { ...scope, path: "sections/agent.tex", text: "a😀b", expectedVersion: branchRevision,
    requestId: crypto.randomUUID() };
  const file = FileEntrySchema.parse(await editor.call("create_file", create));
  expect(await editor.call("create_file", create)).toEqual(file);
  const target = { ...scope, fileId: file.id };
  const before = document.parse(await editor.call("read_file", target));
  expect(before.text).toBe(create.text);

  const owner = await fixture.login();
  await using browser = await peer(fixture.url, scope, owner.headers, fixture.url.origin);
  const sync = browser.next(message => message.type === "update" && message.fileId === file.id);
  browser.send({ type: "sync", fileId: file.id, epoch: before.file.version.epoch, stateVectorBase64: "AA==" });
  await sync;
  const edit = { ...target, expectedRevision: before.file.version.revision, expectedEpoch: before.file.version.epoch,
    start: 1, end: 3, text: "parabola漢", requestId: crypto.randomUUID() };
  await rejects(editor.call("edit_file", { ...edit, start: 2, requestId: crypto.randomUUID() }), /INVALID_RANGE/);
  await rejects(editor.call("edit_file", {
    ...edit, expectedEpoch: before.file.version.epoch + 1, requestId: crypto.randomUUID(),
  }), /EPOCH_CHANGED/);
  const update = browser.next(message => message.type === "update"
    && message.fileId === file.id && message.revision > before.file.version.revision);
  const [edited, broadcast] = await Promise.all([editor.call("edit_file", edit), update]);
  if (broadcast.type !== "update") throw new Error("Expected the subscribed editor's document update");
  const browserDoc = sourceDoc(broadcast.updateBase64);
  try { expect(browserDoc.getText("source").toJSON()).toBe("aparabola漢b"); }
  finally { browserDoc.destroy(); }

  expect(await editor.call("edit_file", edit)).toEqual(edited);
  await rejects(editor.call("edit_file", { ...edit, text: "different" }), /IDEMPOTENCY_CONFLICT/);
  await rejects(editor.call("edit_file", { ...edit, requestId: crypto.randomUUID() }), /STALE_VERSION/);
  expect(await editor.call("search_files", { ...scope, query: "parabola" })).toMatchObject({
    matches: [{ fileId: file.id }],
  });
  const saved = await fixture.service.readDocument(scope, file.id);
  expect(saved.text).toBe("aparabola漢b");
  expect(saved.file.version.revision).toBe(branchRevision + 2);
  expect(await fixture.runtime.db.get("SELECT author_id FROM snapshots WHERE project_id=? AND branch=? AND revision=?",
    [scope.projectId, scope.branch, saved.file.version.revision])).toMatchObject({ author_id: ids.mai });
}, 30_000);

test("MCP tools enforce project membership, viewer permissions and session revocation", async () => {
  await using fixture = await reviewFixture({ localOrigin: true });
  await using viewer = await agent(fixture, "alex@quire.local");
  const target = { ...scope, fileId: ids.mainFile };
  const before = document.parse(await viewer.call("read_file", target));
  const edit = { ...target, expectedRevision: before.file.version.revision, expectedEpoch: before.file.version.epoch,
    start: 0, end: 0, text: "restricted", requestId: crypto.randomUUID() };
  await rejects(viewer.call("edit_file", edit), /FORBIDDEN/);

  await using outsider = await agent(fixture, "outsider@quire.local");
  expect(await outsider.call("list_projects")).toMatchObject({ items: [] });
  await rejects(outsider.call("read_file", target), /NOT_FOUND|FORBIDDEN/);

  const logout = await fixture.request("/api/auth/logout", {
    method: "POST", headers: viewer.session.headers, body: "{}",
  });
  expect(logout.status).toBe(200);
  await rejects(viewer.call("read_file", target), /UNAUTHENTICATED/);
  expect((await fixture.service.readDocument(scope, ids.mainFile)).text).toBe(before.text);
}, 30_000);

test("an MCP compile queues the requested revision and reports the same durable job", async () => {
  await using fixture = await reviewFixture({ localOrigin: true, extraModules: [
    { id: "030-c-compiler", lane: "C", order: 30, register, migrations },
  ] });
  await using owner = await agent(fixture, "kien@quire.local");
  const row = z.object({ manifest_json: z.string() }).parse(await fixture.runtime.db.get(
    "SELECT manifest_json FROM environments WHERE id=?", [ids.environment]));
  const manifest = EnvironmentSchema.parse(JSON.parse(row.manifest_json));
  let available = false;
  configureCompilerEnvironments(fixture.runtime, {
    resolve: async () => ({ ...manifest, available, engines: ["pdflatex"] }),
    build: () => { throw new Error("Queue test must never run a worker"); },
  });
  const { branchRevision } = z.object({ branchRevision: z.number() }).parse(await owner.call("list_files", scope));
  const request = { ...scope, expectedRevision: branchRevision, requestId: crypto.randomUUID() };
  await rejects(owner.call("compile_project", request), /ENVIRONMENT_UNAVAILABLE/);
  available = true;
  const job = CompileJobSchema.parse(await owner.call("compile_project", request));
  expect(job).toMatchObject({ status: "queued", snapshot: { scope, revision: branchRevision, authorId: ids.kien } });
  expect(await owner.call("get_compile", { jobId: job.id })).toEqual(job);
  expect(await owner.call("compile_project", request)).toEqual(job);
  expect(await fixture.runtime.db.get("SELECT actor_id,status FROM compile_jobs WHERE id=?", [job.id]))
    .toEqual({ actor_id: ids.kien, status: "queued" });
}, 30_000);

test("cancelling a file edit before source publication leaves the file unchanged", async () => {
  await using fixture = await reviewFixture({ localOrigin: true });
  const owner = await fixture.login();
  const before = await fixture.service.readDocument(scope, ids.mainFile);
  const acquired = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const lease = fixture.service.serialized(scope, async () => {
    acquired.resolve();
    await release.promise;
  });
  await acquired.promise;
  const controller = new AbortController();
  const request = new Request(new URL(`/api/projects/${scope.projectId}/files/${ids.mainFile}/edits`, fixture.url), {
    method: "POST", signal: controller.signal,
    headers: { ...owner.headers, origin: fixture.url.origin, "content-type": "application/json",
      "idempotency-key": crypto.randomUUID() },
    body: JSON.stringify({ scope, expectedRevision: before.file.version.revision, expectedEpoch: before.file.version.epoch,
      start: 0, end: 0, text: "cancelled edit" }),
  });
  const edit = fixture.runtime.routes.fetch(request);
  controller.abort();
  release.resolve();
  await lease;
  expect((await edit).status).toBe(499);
  expect(await fixture.service.readDocument(scope, ids.mainFile)).toEqual(before);
}, 30_000);
