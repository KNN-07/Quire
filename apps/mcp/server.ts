import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { ToolAnnotations } from "@modelcontextprotocol/sdk/types.js";
import { AnchorSchema, BranchSchema, CountSchema, endpoints, IdSchema, ProjectPathSchema } from "@quire/contracts";
import type { createClient, McpPermission } from "@quire/contracts";
import { z } from "zod";
import { createQuireTools, data } from "./api";
import { readConnection } from "./connection";

const { grant, run } = await createQuireTools(await readConnection());
const scope = grant
  ? { projectId: z.literal(grant.scope.projectId).default(grant.scope.projectId),
      branch: z.literal(grant.scope.branch).default(grant.scope.branch) }
  : { projectId: IdSchema, branch: BranchSchema };
const document = { ...scope, fileId: IdSchema };
const page = {
  cursor: z.string().optional().describe("The nextCursor returned by the previous page."),
  limit: z.number().int().min(1).max(200).optional(),
};
const requestIdSchema = z.uuid().describe("A new UUID for this write. Reuse it with identical arguments if retrying.");
const branchVersion = CountSchema.describe("The branchRevision from list_files.");
const sourceText = z.string().refine(text => text.isWellFormed() && !text.includes("\0"), "Expected valid Unicode source text without NUL.");
const readOnly = { readOnlyHint: true, openWorldHint: false };
const create = { destructiveHint: false, idempotentHint: true, openWorldHint: false };
const destructive = { destructiveHint: true, idempotentHint: false, openWorldHint: false };
const checkFiles = "Use list_files to check whether the change landed before attempting it again.";
const server = new McpServer({ name: "quire", version: "1.0.0" }, grant ? {
  instructions: `This grant allows ${grant.permissions.join(", ")} for project ${grant.scope.projectId} on branch ${JSON.stringify(grant.scope.branch)}. You can omit projectId and branch on tools that accept them.`,
} : undefined);

function register<Shape extends z.ZodRawShape>(
  name: string,
  permission: McpPermission,
  config: { description: string; inputSchema: Shape; annotations: ToolAnnotations },
  work: (args: z.output<z.ZodObject<Shape>>, api: ReturnType<typeof createClient>, signal: AbortSignal) => Promise<unknown>,
  retryGuidance = config.annotations.idempotentHint
    ? "Retry an uncertain write with its original requestId and identical arguments."
    : undefined,
): void {
  if (grant && !grant.permissions.includes(permission)) return;
  const inputSchema = z.strictObject(config.inputSchema);
  server.registerTool<never, typeof inputSchema>(name, { ...config, inputSchema },
    (args, extra) => run(extra.signal, (api, signal) => work(args, api, signal), retryGuidance));
}

register("list_projects", "read", {
  description: grant
    ? "Read the one project available to this grant."
    : "List active projects available to this Quire account, including each default branch and role.",
  inputSchema: {
    query: z.string().optional().describe(grant ? "Filter by project name." : "Filter by project or owner name."),
    ...page,
  },
  annotations: readOnly,
}, async ({ query, cursor, limit }, api, signal) => {
  if (grant) {
    const project = data(await api.call(endpoints.projectGet, {
      params: { p: grant.scope.projectId }, query: { branch: grant.scope.branch },
    }, signal));
    const matches = !cursor && (!query || project.name.toLowerCase().includes(query.toLowerCase()));
    return { items: matches ? [project] : [], nextCursor: null };
  }
  return data(await api.call(endpoints.projectList, { params: {}, query: { q: query, cursor, limit } }, signal));
});

register("list_files", "read", {
  description: "List the branch file tree and branchRevision. Use a file's id to read it and branchRevision for branch mutations.",
  inputSchema: scope,
  annotations: readOnly,
}, async ({ projectId, branch }, api, signal) => {
  const response = await api.callWithMetadata(endpoints.filesList, { params: { p: projectId }, query: { branch } }, signal);
  const files = data(response.result);
  const branchRevision = response.metadata.expectedVersion;
  if (branchRevision === null) throw new Error("Missing branch revision");
  return { files, branchRevision };
});

register("read_file", "read", {
  description: "Read the editable text and file metadata. Use file.version.revision and file.version.epoch for edit_file.",
  inputSchema: document,
  annotations: readOnly,
}, async ({ projectId, branch, fileId }, api, signal) => {
  const { file, text } = data(await api.call(endpoints.fileDocument, {
    params: { p: projectId, f: fileId }, query: { branch },
  }, signal));
  return { file, text };
});

register("search_files", "read", {
  description: "Find literal text in editable files on a branch. Results include file IDs and one-based line and column numbers.",
  inputSchema: { ...scope, query: z.string().min(1).max(1000) },
  annotations: readOnly,
}, async ({ projectId, branch, query }, api, signal) =>
  data(await api.call(endpoints.projectSearch, { params: { p: projectId }, query: { branch, q: query } }, signal)));

register("create_file", "edit", {
  description: "Create a project text file at a new path on this branch.",
  inputSchema: { ...scope, path: ProjectPathSchema, text: sourceText, expectedVersion: branchVersion, requestId: requestIdSchema },
  annotations: create,
}, async ({ projectId, branch, path, text, expectedVersion, requestId }, api, signal) =>
  data(await api.call(endpoints.fileCreate, {
    params: { p: projectId }, query: {}, headers: { "idempotency-key": requestId },
    body: { scope: { projectId, branch }, kind: "file", path, text, expectedVersion },
  }, signal)));

register("create_folder", "edit", {
  description: "Create a folder at a new project-relative path.",
  inputSchema: { ...scope, path: ProjectPathSchema, expectedVersion: branchVersion, requestId: requestIdSchema },
  annotations: create,
}, async ({ projectId, branch, path, expectedVersion, requestId }, api, signal) =>
  data(await api.call(endpoints.fileCreate, {
    params: { p: projectId }, query: {}, headers: { "idempotency-key": requestId },
    body: { scope: { projectId, branch }, kind: "folder", path, expectedVersion },
  }, signal)));

register("edit_file", "edit", {
  description: "Replace the half-open range [start, end) in a file. Equal offsets insert text. Read the file again if its version has changed.",
  inputSchema: {
    ...document,
    expectedRevision: CountSchema.describe("file.version.revision from read_file."),
    expectedEpoch: CountSchema.describe("file.version.epoch from read_file."),
    start: CountSchema.describe("Zero-based UTF-16 code unit offset of the first character to replace."),
    end: CountSchema.describe("Zero-based UTF-16 code unit offset immediately after the range."),
    text: sourceText, requestId: requestIdSchema,
  },
  annotations: { ...destructive, idempotentHint: true },
}, async ({ projectId, branch, fileId, expectedRevision, expectedEpoch, start, end, text, requestId }, api, signal) =>
  data(await api.call(endpoints.fileEdit, {
    params: { p: projectId, f: fileId }, query: {}, headers: { "idempotency-key": requestId },
    body: { scope: { projectId, branch }, expectedRevision, expectedEpoch, start, end, text },
  }, signal)));

register("move_file", "edit", {
  description: "Move or rename a file or folder to a new path. Moving a folder also moves its contents. " + checkFiles,
  inputSchema: { ...document, path: ProjectPathSchema, expectedVersion: branchVersion },
  annotations: destructive,
}, async ({ projectId, branch, fileId, path, expectedVersion }, api, signal) =>
  data(await api.call(endpoints.filePatch, {
    params: { p: projectId, f: fileId }, query: {},
    body: { scope: { projectId, branch }, path, expectedVersion },
  }, signal)), checkFiles);

register("delete_file", "delete", {
  description: "Delete a file or a folder and all its contents from this branch. " + checkFiles,
  inputSchema: { ...document, expectedVersion: branchVersion },
  annotations: destructive,
}, async ({ projectId, branch, fileId, expectedVersion }, api, signal) =>
  data(await api.call(endpoints.fileDelete, {
    params: { p: projectId, f: fileId }, query: {},
    body: { scope: { projectId, branch }, expectedVersion },
  }, signal)), checkFiles);

register("list_history", "read", {
  description: "List a page of branch history snapshots and their labels.",
  inputSchema: { ...scope, ...page, labelsOnly: z.boolean().optional() },
  annotations: readOnly,
}, async ({ projectId, branch, cursor, limit, labelsOnly }, api, signal) =>
  data(await api.call(endpoints.historyList, {
    params: { p: projectId }, query: { branch, cursor, limit, labelsOnly: labelsOnly ? "true" : undefined },
  }, signal)));

register("list_threads", "read", {
  description: "List a page of review threads and their comments. Filter by file ID or resolution status.",
  inputSchema: { ...scope, ...page, fileId: IdSchema.optional(), status: z.enum(["open", "resolved", "all"]).optional() },
  annotations: readOnly,
}, async ({ projectId, branch, cursor, limit, fileId, status }, api, signal) =>
  data(await api.call(endpoints.threadsList, {
    params: { p: projectId }, query: { branch, cursor, limit, fileId, status },
  }, signal)));

register("create_thread", "review", {
  description: "Start a review thread with a project-level comment or an existing source anchor from list_threads.",
  inputSchema: {
    ...scope, body: z.string().refine(body => body.trim().length > 0, "Enter a comment."),
    anchor: AnchorSchema.optional().describe("A current source anchor from list_threads. Omit for a project-level comment."),
    expectedVersion: branchVersion, requestId: requestIdSchema,
  },
  annotations: create,
}, async ({ projectId, branch, body, anchor, expectedVersion, requestId }, api, signal) =>
  data(await api.call(endpoints.threadCreate, {
    params: { p: projectId }, query: {}, headers: { "idempotency-key": requestId },
    body: { scope: { projectId, branch }, body, expectedVersion, ...(anchor ? { anchor } : {}) },
  }, signal)));

register("compile_project", "compile", {
  description: "Queue compilation of a branch revision using the project's compiler settings. Use get_compile with the returned job id to follow its status.",
  inputSchema: { ...scope, expectedRevision: branchVersion, requestId: requestIdSchema },
  annotations: create,
}, async ({ projectId, branch, expectedRevision, requestId }, api, signal) =>
  data(await api.call(endpoints.compileCreate, {
    params: { p: projectId }, query: {}, headers: { "idempotency-key": requestId },
    body: { scope: { projectId, branch }, expectedRevision, clean: false },
  }, signal)));

register("get_compile", "compile", {
  description: "Read a compile job's status, diagnostics and artifact metadata.",
  inputSchema: {
    jobId: IdSchema,
    includeVersion: z.boolean().optional().describe("Include the job version needed for cancel_compile."),
  },
  annotations: readOnly,
}, async ({ jobId, includeVersion }, api, signal) => {
  const response = await api.callWithMetadata(endpoints.compileGet, { params: { id: jobId }, query: {} }, signal);
  const job = data(response.result);
  if (grant && (job.snapshot.scope.projectId !== grant.scope.projectId || job.snapshot.scope.branch !== grant.scope.branch)) {
    throw new Error("Compile job outside the grant scope");
  }
  if (!includeVersion) return job;
  const version = response.metadata.expectedVersion;
  if (version === null) throw new Error("Missing compile job version");
  return { ...job, version };
});

const checkCompile = "Use get_compile with includeVersion to check the current job status and version before attempting cancellation again.";
register("cancel_compile", "compile", {
  description: "Cancel a queued or running compile job. " + checkCompile,
  inputSchema: {
    jobId: IdSchema, expectedVersion: CountSchema.describe("The version from get_compile with includeVersion set to true."),
  },
  annotations: destructive,
}, async ({ jobId, expectedVersion }, api, signal) =>
  data(await api.call(endpoints.compileCancel, {
    params: { id: jobId }, query: {}, body: { expectedVersion },
  }, signal)), checkCompile);

await server.connect(new StdioServerTransport());
