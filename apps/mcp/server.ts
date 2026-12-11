import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { BranchSchema, CountSchema, endpoints, IdSchema, ProjectPathSchema } from "@quire/contracts";
import { z } from "zod";
import { createQuireTools, data } from "./api";
import { readConnection } from "./connection";

const scope = { projectId: IdSchema, branch: BranchSchema };
const document = { ...scope, fileId: IdSchema };
const requestIdSchema = z.uuid().describe("A new UUID for this write. Reuse it with identical arguments if retrying.");
const sourceText = z.string().refine(text => text.isWellFormed() && !text.includes("\0"), "Expected valid Unicode source text without NUL.");
const readOnly = { readOnlyHint: true, openWorldHint: false };
const server = new McpServer({ name: "quire", version: "1.0.0" });
const run = createQuireTools(await readConnection());

server.registerTool("list_projects", {
  description: "List active projects available to this Quire account, including each default branch and role.",
  inputSchema: {
    query: z.string().optional().describe("Filter by project or owner name."),
    cursor: z.string().optional().describe("The nextCursor returned by the previous page."),
    limit: z.number().int().min(1).max(200).optional(),
  },
  annotations: readOnly,
}, ({ query, cursor, limit }, extra) => run(extra.signal, async (api, signal) =>
  data(await api.call(endpoints.projectList, { params: {}, query: { q: query, cursor, limit } }, signal))));

server.registerTool("list_files", {
  description: "List the branch file tree and branchRevision. Use a file's id to read it and branchRevision to create a file.",
  inputSchema: scope,
  annotations: readOnly,
}, ({ projectId, branch }, extra) => run(extra.signal, async (api, signal) => {
  const response = await api.callWithMetadata(endpoints.filesList, { params: { p: projectId }, query: { branch } }, signal);
  const files = data(response.result);
  const branchRevision = response.metadata.expectedVersion;
  if (branchRevision === null) throw new Error("Missing branch revision");
  return { files, branchRevision };
}));

server.registerTool("read_file", {
  description: "Read the editable text and file metadata. Use file.version.revision and file.version.epoch for edit_file.",
  inputSchema: document,
  annotations: readOnly,
}, ({ projectId, branch, fileId }, extra) => run(extra.signal, async (api, signal) => {
  const { file, text } = data(await api.call(endpoints.fileDocument, {
    params: { p: projectId, f: fileId }, query: { branch },
  }, signal));
  return { file, text };
}));

server.registerTool("search_files", {
  description: "Find literal text in editable files on a branch. Results include file IDs and one-based line and column numbers.",
  inputSchema: { ...scope, query: z.string().min(1).max(1000) },
  annotations: readOnly,
}, ({ projectId, branch, query }, extra) => run(extra.signal, async (api, signal) =>
  data(await api.call(endpoints.projectSearch, { params: { p: projectId }, query: { branch, q: query } }, signal))));

server.registerTool("create_file", {
  description: "Create a project text file at a new path on this branch.",
  inputSchema: {
    ...scope, path: ProjectPathSchema, text: sourceText,
    expectedVersion: CountSchema.describe("The branchRevision from list_files."), requestId: requestIdSchema,
  },
  annotations: { destructiveHint: false, idempotentHint: true, openWorldHint: false },
}, ({ projectId, branch, path, text, expectedVersion, requestId }, extra) => run(extra.signal, async (api, signal) =>
  data(await api.call(endpoints.fileCreate, {
    params: { p: projectId }, query: {}, headers: { "idempotency-key": requestId },
    body: { scope: { projectId, branch }, kind: "file", path, text, expectedVersion },
  }, signal))));

server.registerTool("edit_file", {
  description: "Replace the half-open range [start, end) in a file. Equal offsets insert text. Read the file again if its version has changed.",
  inputSchema: {
    ...document,
    expectedRevision: CountSchema.describe("file.version.revision from read_file."),
    expectedEpoch: CountSchema.describe("file.version.epoch from read_file."),
    start: CountSchema.describe("Zero-based UTF-16 code unit offset of the first character to replace."),
    end: CountSchema.describe("Zero-based UTF-16 code unit offset immediately after the range."),
    text: sourceText, requestId: requestIdSchema,
  },
  annotations: { destructiveHint: true, idempotentHint: true, openWorldHint: false },
}, ({ projectId, branch, fileId, expectedRevision, expectedEpoch, start, end, text, requestId }, extra) =>
  run(extra.signal, async (api, signal) => data(await api.call(endpoints.fileEdit, {
    params: { p: projectId, f: fileId }, query: {}, headers: { "idempotency-key": requestId },
    body: { scope: { projectId, branch }, expectedRevision, expectedEpoch, start, end, text },
  }, signal))));

server.registerTool("compile_project", {
  description: "Queue compilation of a branch revision using the project's compiler settings. Use get_compile with the returned job id to follow its status.",
  inputSchema: {
    ...scope, expectedRevision: CountSchema.describe("The branchRevision from list_files."), requestId: requestIdSchema,
  },
  annotations: { destructiveHint: false, idempotentHint: true, openWorldHint: false },
}, ({ projectId, branch, expectedRevision, requestId }, extra) => run(extra.signal, async (api, signal) =>
  data(await api.call(endpoints.compileCreate, {
    params: { p: projectId }, query: {}, headers: { "idempotency-key": requestId },
    body: { scope: { projectId, branch }, expectedRevision, clean: false },
  }, signal))));

server.registerTool("get_compile", {
  description: "Read a compile job's status, diagnostics and artifact metadata.",
  inputSchema: { jobId: IdSchema },
  annotations: readOnly,
}, ({ jobId }, extra) => run(extra.signal, async (api, signal) =>
  data(await api.call(endpoints.compileGet, { params: { id: jobId }, query: {} }, signal))));

await server.connect(new StdioServerTransport());
