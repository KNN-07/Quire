import { afterAll, beforeAll, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import { ArtifactSchema, CompileJobSchema, EventSchema, IdSchema, OperationSchema, endpoints, resultSchema } from "@quire/contracts";
import type { Artifact, Event, Id, Operation, Snapshot } from "@quire/contracts";
import { editorValue } from "../../../apps/web/src/features/editor/shared";
import { PdfDifferenceSchema } from "../../../apps/web/src/features/editor/pdf/difference";
import type { PdfDifference } from "../../../apps/web/src/features/editor/pdf/difference";
import { authenticateApi, authenticatedContext, startEditorApplication, startEditorBrowser } from "../shared";
import { fixtureIds } from "../../fixtures/foundation";
import type { EditorApplication, EditorBrowser } from "../shared";
import { startEditorWeb } from "../shared/web-server";
import { CoreProjects } from "../../../services/core/base";
import { pdfScenario } from "./scenario";

// The real application owns sessions, projects, history and workspace authority.
// This bridge owns only the rendered-comparison operation, so its completion is
// held and released by the test instead of a TeX/Poppler sandbox.
const repository = fileURLToPath(new URL("../../../", import.meta.url));
const resources = new AsyncDisposableStack();
let app: EditorApplication;
let browser: EditorBrowser;
let bridge: ReturnType<typeof comparisonBridge>;
let webUrl: URL;
beforeAll(async () => {
  try {
    app = resources.use(await startEditorApplication());
    browser = resources.use(await startEditorBrowser());
    bridge = comparisonBridge(app.apiUrl);
    resources.defer(() => bridge.stop());
    const cache = await mkdtemp(join(tmpdir(), "quire-pdf-comparison-vite-"));
    resources.defer(() => rm(cache, { recursive: true, force: true }));
    const web = await startEditorWeb(join(repository, "apps/web"), cache, bridge.url.origin);
    resources.defer(() => web.close());
    webUrl = web.url;
  } catch (error) { await resources.disposeAsync(); throw error; }
}, 120_000);
afterAll(async () => { await resources.disposeAsync(); }, 30_000);

function png(width: number, height: number): Uint8Array<ArrayBuffer> {
  const chunk = (type: string, data: Uint8Array) => {
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(Bun.hash.crc32(body) >>> 0, body.length + 4);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const rows = Buffer.alloc((width * 3 + 1) * height, 0xff);
  for (let y = 0; y < height; y += 1) rows[y * (width * 3 + 1)] = 0;
  return new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header), chunk("IDAT", deflateSync(rows)), chunk("IEND", new Uint8Array())]));
}
function pdf(): Uint8Array<ArrayBuffer> {
  const content = "BT /F1 18 Tf 40 120 Td (Rendered comparison) Tj ET";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let body = "%PDF-1.4\n";
  const offsets = objects.map((object, index) => {
    const offset = body.length;
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
    + offsets.map(offset => `${String(offset).padStart(10, "0")} 00000 n \n`).join("")
    + `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(body);
}

type Held = { readonly operation: Id; readonly projectId: Id; readonly mode: PdfDifference["mode"];
  readonly respond: () => void; aborted: boolean };
function comparisonBridge(api: URL) {
  const id = () => IdSchema.parse(crypto.randomUUID());
  const now = () => new Date().toISOString();
  const operations = new Map<Id, Operation>();
  const operationReads = new Map<Id, number>();
  const jobs = new Map<Id, unknown>();
  const artifacts = new Map<Id, { readonly artifact: Artifact; readonly bytes: Uint8Array<ArrayBuffer> }>();
  const posts: Held[] = [];
  const log: Event[] = [];
  const streams = new Set<ReadableStreamDefaultController<Uint8Array>>();
  const watchers = new Set<() => void>();
  const changed = () => { for (const watcher of watchers) watcher(); };
  const encoder = new TextEncoder();
  const frame = (event: Event) => encoder.encode(`id: ${event.seq}\ndata: ${JSON.stringify(event)}\n\n`);
  const envelope = (data: unknown, status = 200) => Response.json({ data, requestId: id() }, { status });
  let snapshot: Snapshot | null = null;
  const artifact = (jobId: Id, name: string, mime: string, kind: Artifact["kind"], bytes: Uint8Array<ArrayBuffer>) => {
    const value = ArtifactSchema.parse({ id: id(), jobId, name, mime, bytes: bytes.length,
      sha256: createHash("sha256").update(bytes).digest("hex"), kind });
    artifacts.set(value.id, { artifact: value, bytes });
    return value;
  };
  const result = (mode: PdfDifference["mode"], pages: number): PdfDifference => {
    if (!snapshot) throw new TypeError("Comparison bridge needs a durable snapshot");
    const fromJobId = id(), toJobId = id();
    const image = png(200, 260);
    const diff = artifact(toJobId, "diff.pdf", "application/pdf", "diff", pdf());
    const preview = artifact(toJobId, "diff-preview.png", "image/png", "diff", image);
    const pageArtifacts = Array.from({ length: pages }, (_, index) => (["from", "to"] as const)
      .map(side => artifact(toJobId, `${side}-${index + 1}.png`, "image/png", "diff", image))).flat();
    jobs.set(toJobId, CompileJobSchema.parse({ id: toJobId, snapshot, status: "succeeded", environmentId: id(),
      queuedAt: now(), startedAt: now(), finishedAt: now(), elapsedMs: 1, diagnostics: [],
      artifacts: [diff, preview, ...pageArtifacts], failureCode: null, workerId: null }));
    return PdfDifferenceSchema.parse({ artifactId: diff.id, previewArtifactId: preview.id, pages: pageArtifacts,
      fromJobId, toJobId, mode, regions: Array.from({ length: pages }, (_, index) => ({
        page: index + 1, x: 40, y: 60, width: 80, height: 20, label: "visual difference" })) });
  };
  const server = Bun.serve({
    hostname: "127.0.0.1", port: 0, idleTimeout: 0,
    async fetch(request) {
      const url = new URL(request.url);
      const diff = /^\/api\/projects\/([^/]+)\/pdf-diffs$/.exec(url.pathname);
      const operationPath = /^\/api\/operations\/([^/]+)$/.exec(url.pathname);
      const compilePath = /^\/api\/compiles\/([^/]+)$/.exec(url.pathname);
      const contentPath = /^\/api\/artifacts\/([^/]+)\/content$/.exec(url.pathname);
      if (url.pathname === "/api/events") {
        const after = Number(url.searchParams.get("after") ?? "0");
        let owned: ReadableStreamDefaultController<Uint8Array> | null = null;
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            owned = controller;
            streams.add(controller);
            controller.enqueue(encoder.encode(": open\n\n"));
            for (const event of log) if (event.seq > after) controller.enqueue(frame(event));
            changed();
          },
          cancel() { if (owned) streams.delete(owned); changed(); },
        });
        request.signal.addEventListener("abort", () => { if (owned) streams.delete(owned); changed(); }, { once: true });
        return new Response(body, { headers: { "content-type": "text/event-stream", "cache-control": "no-store" } });
      }
      if (diff?.[1] && request.method === "POST") {
        const body = endpoints.pdfDiff.input.shape.body.parse(await request.json());
        const operation = OperationSchema.parse({ id: id(), kind: "pdf-diff", status: "queued", progress: 0,
          result: null, errorCode: null });
        operations.set(operation.id, operation);
        const released = Promise.withResolvers<void>();
        const held: Held = { operation: operation.id, projectId: IdSchema.parse(diff[1]), mode: body.mode,
          respond: () => released.resolve(), aborted: false };
        request.signal.addEventListener("abort", () => { held.aborted = true; changed(); }, { once: true });
        posts.push(held);
        changed();
        await released.promise;
        return envelope(operation, 202);
      }
      if (operationPath?.[1]) {
        const key = IdSchema.parse(operationPath[1]);
        operationReads.set(key, (operationReads.get(key) ?? 0) + 1);
        changed();
        return envelope(operations.get(key));
      }
      if (compilePath?.[1] && jobs.has(IdSchema.parse(compilePath[1]))) return envelope(jobs.get(IdSchema.parse(compilePath[1])));
      if (contentPath?.[1]) {
        const stored = artifacts.get(IdSchema.parse(contentPath[1]));
        if (stored) return new Response(stored.bytes, { headers: { "content-type": stored.artifact.mime, "x-request-id": id() } });
      }
      const target = new URL(url.pathname + url.search, api);
      return fetch(new Request(target, { method: request.method, headers: request.headers,
        ...request.method === "GET" || request.method === "HEAD" ? {} : { body: await request.arrayBuffer() },
        redirect: "manual" }));
    },
  });
  async function until<T>(read: () => T | undefined, label: string, timeoutMs = 30_000): Promise<T> {
    const done = Promise.withResolvers<T>();
    const check = () => { const value = read(); if (value !== undefined) done.resolve(value); };
    const timer = setTimeout(() => done.reject(new Error(`Comparison bridge timed out waiting for ${label}`)), timeoutMs);
    watchers.add(check);
    try { check(); return await done.promise; }
    finally { watchers.delete(check); clearTimeout(timer); }
  }
  return {
    url: server.url,
    useSnapshot(value: Snapshot) { snapshot = value; },
    get posts() { return posts as readonly Held[]; },
    nextPost(count: number) { return until(() => posts[count], `POST #${count + 1}`); },
    read(operation: Id) { return until(() => (operationReads.get(operation) ?? 0) > 0 ? true : undefined, "operation read"); },
    streams() { return streams.size; },
    noStreams() { return until(() => streams.size === 0 ? true : undefined, "event stream release"); },
    aborted(held: Held) { return until(() => held.aborted ? true : undefined, "POST abort"); },
    complete(held: Held, pages: number) {
      const operation = OperationSchema.parse({ ...operations.get(held.operation), status: "succeeded", progress: 1,
        result: result(held.mode, pages) });
      operations.set(operation.id, operation);
      const event = EventSchema.parse({ seq: log.length + 1, id: id(), aggregateId: held.projectId, at: now(),
        topic: "operation.changed", payload: { resourceId: operation.id, status: "succeeded" } });
      log.push(event);
      for (const stream of streams) stream.enqueue(frame(event));
    },
    async stop() { await server.stop(true); },
  };
}

async function comparisonPage(options: { readonly email?: string; readonly project?: Id } = {}) {
  const actor = await authenticatedContext(browser, app, {
    viewport: { width: 1440, height: 900 }, ...options.email ? { email: options.email } : {},
  });
  const create = async (name: string) => {
    const response = await actor.context.request.post("/api/projects", {
      headers: { origin: app.url.origin, "x-csrf-token": actor.session.csrfToken, "idempotency-key": crypto.randomUUID() },
      data: { name, origin: { kind: "blank" } },
    });
    return editorValue(resultSchema(endpoints.projectCreate.output).parse(await response.json())).id;
  };
  const core = app.application.runtime.services.get("projects");
  if (!(core instanceof CoreProjects)) throw new TypeError("Real core project service required");
  const source = (body: string) => `\\documentclass{article}\n\\begin{document}\n${body}\n\\end{document}\n`;
  const commit = async (projectId: Id, body: string) => {
    const scope = { projectId, branch: "main" };
    const { settings } = await core.getProject(projectId);
    return core.serialized(scope, async lease => core.commitSource({
      lease, actorId: actor.session.user.id, scope, expectedRevision: (await core.getBranch(scope)).revision,
      inputs: (await core.listFiles(scope)).map(file => file.id === settings.mainFileId
        ? { file, bytes: new TextEncoder().encode(source(body)) } : { file }),
    }));
  };
  const project = options.project ?? await create("Comparison lifecycle");
  const other = options.project ?? await create("Comparison lifecycle other scope");
  const from = await commit(project, "Result 42.");
  const to = await commit(project, "Result 43.");
  if (other !== project) {
    await commit(other, "Other scope.");
    await commit(other, "Other scope, revised.");
  }
  bridge.useSnapshot(to);
  const page = await actor.context.newPage();
  const errors: string[] = [];
  const failures: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
  page.on("requestfailed", request => failures.push(`${request.method()} ${new URL(request.url()).pathname}`));
  const url = new URL("/@fs" + fileURLToPath(new URL("./comparison.html", import.meta.url)), webUrl);
  url.searchParams.set("project", project);
  url.searchParams.set("other", other);
  await page.goto(url.href, { waitUntil: "load" });
  await page.evaluate(() => window.comparisonReady);
  await page.getByLabel("From revision", { exact: true }).locator(`option[value="${to.id}"]`).waitFor({ state: "attached" });
  await page.getByLabel("From revision", { exact: true }).selectOption(from.id);
  await page.getByLabel("To revision", { exact: true }).selectOption(to.id);
  // Every changed-pages summary the view ever shows, including any transient stale one.
  await page.evaluate(() => {
    const seen: string[] = [];
    window.comparisonSummaries = seen;
    new MutationObserver(() => {
      for (const node of document.querySelectorAll('[aria-label="Changed PDF pages"] > span')) {
        const text = node.textContent ?? "";
        if (seen.at(-1) !== text) seen.push(text);
      }
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
  });
  return { actor, page, errors, failures, project, from, to, commit: (body: string) => commit(project, body),
    summaries: () => page.evaluate(() => window.comparisonSummaries ?? []),
    async [Symbol.asyncDispose]() { await actor[Symbol.asyncDispose](); } };
}
const button = (page: Awaited<ReturnType<typeof comparisonPage>>["page"], name: string) =>
  page.getByRole("button", { name, exact: true });

test.each(["side-by-side", "overlay"] as const)("a %s comparison survives equivalent workspace refreshes while the operation runs",
  async mode => pdfScenario(async () => {
    await using fixture = await comparisonPage();
    const { page } = fixture;
    await page.getByLabel("Comparison mode", { exact: true }).selectOption(mode);
    const before = bridge.posts.length;
    await button(page, "Compare PDFs").click();
    // Given the comparison request is still in flight on the server,
    const held = await bridge.nextPost(before);
    expect(held.mode).toBe(mode);
    // when the host replaces the workspace with equivalent values, twice and from the server,
    await page.evaluate(() => window.comparison.refreshEquivalent());
    await page.evaluate(() => window.comparison.reloadFromServer());
    held.respond();
    await bridge.read(held.operation);
    await page.evaluate(() => window.comparison.refreshEquivalent());
    expect(bridge.streams()).toBeGreaterThan(0);
    expect(fixture.failures).toEqual([]);
    expect(held.aborted).toBe(false);
    // then the delayed completion still reaches the same view and renders its outputs.
    bridge.complete(held, 2);
    await page.getByText("2 changed pages:", { exact: true }).waitFor();
    await page.locator(".q-pdf-difference-region").first().waitFor();
    expect(await page.locator(`.q-pdf-difference-pages--${mode}`).count()).toBe(1);
    await button(page, "Page 2").click();
    await page.evaluate(() => window.comparison.refreshEquivalent());
    await page.locator(".q-pdf-difference-region").first().waitFor();
    await button(page, "View diff PDF").click();
    await page.locator('canvas[data-rendered="true"]').first().waitFor();
    expect(await button(page, "Compare PDFs").isEnabled()).toBe(true);
    expect(bridge.posts.length).toBe(before + 1);
    expect(fixture.failures.filter(failure => failure.includes("/pdf-diffs") || failure.includes("/api/operations"))).toEqual([]);
    expect(await page.evaluate(() => window.comparison.errors)).toEqual([]);
    expect(fixture.errors).toEqual([]);
  }), 120_000);

test("stop waiting releases the view at once and a late completion does not reach a newer comparison", async () => pdfScenario(async () => {
  await using fixture = await comparisonPage();
  const { page } = fixture;
  const before = bridge.posts.length;
  await button(page, "Compare PDFs").click();
  const first = await bridge.nextPost(before);
  first.respond();
  await bridge.read(first.operation);
  await button(page, "Stop waiting").click();
  await button(page, "Stop waiting").waitFor({ state: "detached" });
  expect(await page.getByRole("status").count()).toBe(0);
  await bridge.noStreams();
  await page.getByLabel("Comparison mode", { exact: true }).selectOption("overlay");
  await button(page, "Compare PDFs").click();
  const second = await bridge.nextPost(before + 1);
  second.respond();
  await bridge.read(second.operation);
  // The superseded comparison's late completion is not observed by the running one.
  bridge.complete(first, 1);
  await button(page, "Stop waiting").waitFor();
  bridge.complete(second, 2);
  await page.getByText("2 changed pages:", { exact: true }).waitFor();
  await page.locator(".q-pdf-difference-pages--overlay .q-pdf-difference-region").first().waitFor();
  expect(await fixture.summaries()).toEqual(["2 changed pages:"]);
  expect(await page.evaluate(() => window.comparison.errors)).toEqual([]);
  expect(fixture.errors).toEqual([]);
}), 120_000);

test("a real scope change ends the pending comparison and loads the new scope's history", async () => pdfScenario(async () => {
  await using fixture = await comparisonPage();
  const { page } = fixture;
  const before = bridge.posts.length;
  await button(page, "Compare PDFs").click();
  const held = await bridge.nextPost(before);
  held.respond();
  await bridge.read(held.operation);
  await page.evaluate(() => window.comparison.switchProject());
  await bridge.noStreams();
  await button(page, "Stop waiting").waitFor({ state: "detached" });
  await page.getByLabel("From revision", { exact: true }).locator(`option[value="${fixture.to.id}"]`)
    .waitFor({ state: "detached" });
  // The new scope's own history completes; its empty state is not the reset in between.
  await page.getByText("Choose two revisions", { exact: true }).waitFor();
  expect(await page.getByLabel("From revision", { exact: true }).locator("option").count()).toBeGreaterThanOrEqual(2);
  bridge.complete(held, 2);
  expect(bridge.streams()).toBe(0);
  expect(await fixture.summaries()).toEqual([]);
  expect(await page.evaluate(() => window.comparison.errors)).toEqual([]);
  expect(fixture.errors).toEqual([]);
}), 120_000);

test("unmounting cancels the request and the event subscription", async () => pdfScenario(async () => {
  await using fixture = await comparisonPage();
  const { page } = fixture;
  const before = bridge.posts.length;
  await button(page, "Compare PDFs").click();
  const held = await bridge.nextPost(before);
  await page.evaluate(() => window.comparison.unmount());
  await bridge.noStreams();
  await page.waitForEvent("requestfailed", { predicate: request => request.url().includes("/pdf-diffs"), timeout: 10_000 })
    .catch(() => undefined);
  expect(fixture.failures.some(failure => failure.includes("/pdf-diffs"))).toBe(true);
  held.respond();
  bridge.complete(held, 1);
  expect(await page.evaluate(() => window.comparison.errors)).toEqual([]);
  expect(fixture.errors).toEqual([]);
}), 120_000);

test("a newly saved revision is discovered without resetting choices or the running comparison", async () => pdfScenario(async () => {
  await using fixture = await comparisonPage();
  const { page } = fixture;
  const before = bridge.posts.length;
  await button(page, "Compare PDFs").click();
  const held = await bridge.nextPost(before);
  held.respond();
  await bridge.read(held.operation);
  // A collaborator saves while the comparison runs; the host reloads the workspace.
  const saved = await fixture.commit("Result 44.");
  await page.evaluate(() => window.comparison.reloadFromServer());
  await page.getByLabel("To revision", { exact: true }).locator(`option[value="${saved.id}"]`).waitFor({ state: "attached" });
  expect(await page.getByLabel("From revision", { exact: true }).inputValue()).toBe(fixture.from.id);
  expect(await page.getByLabel("To revision", { exact: true }).inputValue()).toBe(fixture.to.id);
  await button(page, "Stop waiting").waitFor();
  expect(bridge.streams()).toBeGreaterThan(0);
  bridge.complete(held, 2);
  await page.getByText("2 changed pages:", { exact: true }).waitFor();
  await page.locator(".q-pdf-difference-region").first().waitFor();
  expect(bridge.posts.length).toBe(before + 1);
  expect(await page.evaluate(() => window.comparison.errors)).toEqual([]);
  expect(fixture.errors).toEqual([]);
}), 120_000);

// The remaining tests change deployment benefits on the real server, so they run last and in order.
async function setBenefits(benefits: { readonly writableMembers: number | null; readonly historyDays: number | null }) {
  const operator = await authenticateApi(app, "operator@quire.local");
  const path = "api/admin/project-benefits/deployment/local";
  const current = editorValue(resultSchema(endpoints.adminProjectBenefitsGet.output).parse(await operator.http.get(path).json()));
  const response = await operator.http.put(path, { json: { expectedVersion: current.version,
    benefits: { compileSeconds: 180, trackChanges: true, ...benefits } } });
  expect(response.status).toBe(200);
}

test("a real permission loss ends a busy comparison and clears its state", async () => pdfScenario(async () => {
  // Mai is a seeded editor of the fixture project; zero writable members demotes her to viewer.
  await using fixture = await comparisonPage({ email: "mai@quire.local", project: fixtureIds.project });
  const { page } = fixture;
  const before = bridge.posts.length;
  await button(page, "Compare PDFs").click();
  const held = await bridge.nextPost(before);
  held.respond();
  await bridge.read(held.operation);
  await setBenefits({ writableMembers: 0, historyDays: null });
  await page.evaluate(() => window.comparison.reloadFromServer());
  await button(page, "Stop waiting").waitFor({ state: "detached" });
  await bridge.noStreams();
  expect(await page.getByRole("status").count()).toBe(0);
  expect(await button(page, "Compare PDFs").isDisabled()).toBe(true);
  bridge.complete(held, 2);
  // History stays readable for a viewer, but the ended comparison never reports.
  await page.getByLabel("From revision", { exact: true }).locator(`option[value="${fixture.to.id}"]`).waitFor({ state: "attached" });
  expect(await fixture.summaries()).toEqual([]);
  expect(await page.evaluate(() => window.comparison.errors)).toEqual([]);
  expect(fixture.errors).toEqual([]);
}), 120_000);

test("a revision leaving the history window clears its displayed comparison", async () => pdfScenario(async () => {
  await using fixture = await comparisonPage();
  const { page } = fixture;
  // The older revision was saved 30 days ago; the server's own window check decides its access.
  const old = new Date(Date.now() - 30 * 86_400_000).toISOString();
  await app.application.runtime.db.run("UPDATE history_versions SET created_at=? WHERE snapshot_id=?", [old, fixture.from.id]);
  const before = bridge.posts.length;
  await button(page, "Compare PDFs").click();
  const held = await bridge.nextPost(before);
  held.respond();
  await bridge.read(held.operation);
  bridge.complete(held, 2);
  await page.locator(".q-pdf-difference-region").first().waitFor();
  await setBenefits({ writableMembers: null, historyDays: 7 });
  await page.evaluate(() => window.comparison.reloadFromServer());
  await page.getByLabel("From revision", { exact: true }).locator(`option[value="${fixture.from.id}"]`).waitFor({ state: "detached" });
  await page.getByLabel("Changed PDF pages").waitFor({ state: "detached" });
  expect(await page.locator(".q-pdf-difference-region").count()).toBe(0);
  expect(await page.getByLabel("To revision", { exact: true }).inputValue()).toBe(fixture.to.id);
  expect(await page.evaluate(() => window.comparison.errors)).toEqual([]);
  expect(fixture.errors).toEqual([]);
}), 120_000);
