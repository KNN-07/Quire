import { z } from "zod";
import { routesFor, none, noBody, list, version, key } from "./route-builders";
import { IdSchema as id, CountSchema, InstantSchema, ScopeSchema as scope, RoleSchema, GitOidSchema,
  DigestSchema, ProjectPathSchema as path, OkSchema as ok, pageSchema } from "./primitives";
import { ProjectParamsSchema as p, ProjectIdParamsSchema as pi, FileParamsSchema as pf,
  IdParamsSchema as ids, BranchQuerySchema as branch, BytesSchema } from "./endpoint";
import { EngineSchema, ProjectSchema, ProjectSummarySchema, CompileSettingsSchema, FileEntrySchema, TextDocumentSchema, AnchorSchema,
  ProposedEditSchema, SuggestionSchema, ThreadSchema, CommentSchema, HistoryVersionSchema, HistoryChangesSchema,
  GitHunkSchema, GitStatusSchema, GitBranchSchema, GitConflictSchema, GitComparisonSchema,
  TemplateVersionSchema, TagSchema } from "./projects";
import { InvitationSchema, AccessRequestSchema, UserSchema, ProjectBenefitsSchema } from "./accounts";
import { OperationSchema, LibraryEntrySchema, PublicationSchema } from "./work";
import { FilesUploadSchema, LibraryUploadSchema } from "./multipart";
const r = routesFor("K");
const existing = z.strictObject(version);
const scoped = z.strictObject({ scope, ...version });
const edits = z.array(ProposedEditSchema.unwrap().omit({ id: true, status: true }));
const templateFields = { name: z.string(), category: z.string(), description: z.string(), license: z.string(), visibility: z.enum(["public", "organization", "private"]), sourceProjectId: id } as const;
const libraryFields = { bibtex: z.string(), origin: z.enum(["manual", "doi", "provider"]), providerId: z.string().optional() } as const;
const threadParams = p.extend({ t: id });
const gitMergeResult = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("merged"), operation: OperationSchema }),
  z.strictObject({ kind: z.literal("conflict"), conflict: GitConflictSchema }),
]);
const bulkProjects = z.array(z.strictObject({ id, expectedVersion: CountSchema })).min(1)
  .refine(items => new Set(items.map(item => item.id)).size === items.length,
    { message: "Each project may appear only once" });
const effectiveAccess = z.strictObject({
  actorId: id.nullable(), role: RoleSchema, source: z.enum(["owner", "member", "link"]), admitted: z.boolean(),
  effectiveRole: RoleSchema, benefits: ProjectBenefitsSchema, capacityLimited: z.boolean(),
  branchRevision: CountSchema,
  capabilities: z.strictObject({
    read: z.boolean(), edit: z.boolean(), compile: z.boolean(), review: z.boolean(),
    chat: z.boolean(), manageAccess: z.boolean(), join: z.boolean(),
  }),
});
export const coreEndpoints = {
  projectWorkspaces: r("GET", "/api/project-workspaces", { params: none, query: list, body: noBody, output: pageSchema(z.strictObject({ id, name: z.string(), kind: z.enum(["team", "institution"]) })) }),
  projectList: r("GET", "/api/projects", { params: none, query: list.extend({ workspace: z.union([z.enum(["all", "personal"]), id]).default("all"), q: z.string().optional(), owner: z.enum(["me", "shared", "all"]).default("all"), state: z.enum(["active", "archived", "trash"]).default("active"), tag: id.optional(), sort: z.enum(["updated", "title", "owner"]).default("updated"), direction: z.enum(["asc", "desc"]).default("desc") }), body: noBody, output: pageSchema(ProjectSummarySchema) }),
  projectCreate: r("POST", "/api/projects", { params: none, query: none, body: z.strictObject({ name: z.string().min(1), workspaceId: id.optional(), mainPath: path.optional(), engine: EngineSchema.optional(), environmentId: id.optional(), origin: z.discriminatedUnion("kind", [z.strictObject({ kind: z.literal("blank") }), z.strictObject({ kind: z.literal("example") }), z.strictObject({ kind: z.literal("template"), templateVersionId: id })]) }), output: ProjectSchema, ...key }),
  projectGet: r("GET", "/api/projects/:p", { params: p, query: branch, body: noBody, output: ProjectSchema }),
  projectAccess: r("GET", "/api/projects/:p/effective-access", { params: p, query: branch, body: noBody, output: effectiveAccess }),
  projectJoin: r("POST", "/api/projects/:p/join", { params: p, query: none, body: z.strictObject({ scope }), output: effectiveAccess }),
  projectPatch: r("PATCH", "/api/projects/:p", { params: p, query: none, body: z.strictObject({ name: z.string().optional(), settings: CompileSettingsSchema.optional(), ...version }), output: ProjectSchema }),
  projectCopy: r("POST", "/api/projects/:p/copy", { params: p, query: none, body: z.strictObject({ name: z.string(), ...version }), output: ProjectSchema, ...key }),
  projectBulk: r("POST", "/api/projects/bulk", { params: none, query: none, body: z.strictObject({ items: bulkProjects, action: z.enum(["archive", "trash", "restore", "download"]) }), output: OperationSchema, ...key, successStatus: 202 }),
  projectMembership: r("GET", "/api/projects/:p/membership", { params: p, query: none, body: noBody, output: z.strictObject({ role: RoleSchema.exclude(["owner"]), version: CountSchema }) }),
  projectLeave: r("POST", "/api/projects/:p/leave", { params: p, query: none, body: existing, output: ok }),
  projectTransfer: r("POST", "/api/projects/:p/transfer", { params: p, query: none, body: z.strictObject({ newOwnerId: id, ...version }), output: ok, ...key }),
  projectDelete: r("DELETE", "/api/projects/:p", { params: p, query: none, body: z.strictObject({ confirmation: z.string(), ...version }), output: ok }),
  tagsList: r("GET", "/api/tags", { params: none, query: list, body: noBody, output: pageSchema(TagSchema) }),
  tagGet: r("GET", "/api/tags/:id", { params: ids, query: none, body: noBody, output: TagSchema }),
  tagCreate: r("POST", "/api/tags", { params: none, query: none, body: TagSchema.unwrap().pick({ name: true, colorHex: true }), output: TagSchema, ...key }),
  tagPatch: r("PATCH", "/api/tags/:id", { params: ids, query: none, body: TagSchema.unwrap().pick({ name: true, colorHex: true }).partial().extend(version), output: TagSchema }),
  tagDelete: r("DELETE", "/api/tags/:id", { params: ids, query: none, body: existing, output: ok }),
  projectTags: r("PUT", "/api/projects/:p/tags", { params: p, query: none, body: z.strictObject({ tagIds: z.array(id), ...version }), output: ok, ifMatch: true }),
  filesList: r("GET", "/api/projects/:p/files", { params: p, query: branch, body: noBody, output: z.array(FileEntrySchema) }),
  fileCreate: r("POST", "/api/projects/:p/files", { params: p, query: none, body: z.strictObject({ scope, path, kind: z.enum(["file", "folder"]), text: z.string().optional(), ...version }), output: FileEntrySchema, ...key }),
  fileContent: r("GET", "/api/projects/:p/files/:f/content", { params: pf, query: branch, body: noBody, output: BytesSchema, transport: "bytes" }),
  fileDocument: r("GET", "/api/projects/:p/files/:f/document", { params: pf, query: branch, body: noBody, output: TextDocumentSchema }),
  fileEdit: r("POST", "/api/projects/:p/files/:f/edits", { params: pf, query: none, body: z.strictObject({
    scope, expectedRevision: CountSchema, expectedEpoch: CountSchema, start: CountSchema, end: CountSchema, text: z.string(),
  }), output: FileEntrySchema, ...key }),
  filePatch: r("PATCH", "/api/projects/:p/files/:f", { params: pf, query: none, body: z.strictObject({ scope, path, ...version }), output: FileEntrySchema }),
  fileDelete: r("DELETE", "/api/projects/:p/files/:f", { params: pf, query: none, body: scoped, output: ok }),
  filesUpload: r("POST", "/api/projects/:p/uploads", { params: p, query: none, body: FilesUploadSchema, output: z.array(FileEntrySchema), transport: "multipart", ...key }),
  linkCreate: r("POST", "/api/projects/:p/links", { params: p, query: none, body: z.strictObject({ scope, path, kind: z.enum(["project", "url", "bibliography"]), sourceProjectId: id.optional(), sourceFileId: id.optional(), url: z.url().optional(), grantId: id.optional(), ...version }), output: FileEntrySchema, ...key }),
  linkRefresh: r("POST", "/api/projects/:p/links/:id/refresh", { params: pi, query: none, body: z.strictObject({ expectedDigest: DigestSchema, ...version }), output: FileEntrySchema, ...key }),
  projectExport: r("POST", "/api/projects/:p/exports", { params: p, query: none, body: z.strictObject({ snapshotId: id.optional(), kind: z.enum(["source", "submission", "docx", "markdown", "html"]) }), output: OperationSchema, ...key, successStatus: 202 }),
  operationDownload: r("GET", "/api/operations/:id/download", { params: ids, query: none, body: noBody, output: BytesSchema, transport: "bytes" }),
  projectSearch: r("GET", "/api/projects/:p/search", { params: p, query: branch.extend({ q: z.string(), case: z.enum(["true", "false"]).default("false"), regex: z.enum(["true", "false"]).default("false"), word: z.enum(["true", "false"]).default("false") }), body: noBody, output: z.strictObject({ matches: z.array(z.strictObject({ fileId: id, line: CountSchema, column: CountSchema, preview: z.string() })), excluded: z.array(z.strictObject({ fileId: id, reason: z.string() })) }) }),
  templatesList: r("GET", "/api/templates", { params: none, query: list, body: noBody, output: pageSchema(TemplateVersionSchema) }),
  institutionTemplates: r("GET", "/api/organizations/:o/templates", { params: z.strictObject({ o: id }), query: list, body: noBody, output: pageSchema(TemplateVersionSchema) }),
  institutionTemplateSelect: r("PUT", "/api/organizations/:o/templates/:id", { params: z.strictObject({ o: id, id }), query: none, body: z.strictObject({ versionId: id, ...version }), output: TemplateVersionSchema }),
  institutionTemplateRemove: r("DELETE", "/api/organizations/:o/templates/:id", { params: z.strictObject({ o: id, id }), query: none, body: existing, output: ok }),
  adminTemplatesList: r("GET", "/api/admin/templates", { params: none, query: list, body: noBody, output: pageSchema(TemplateVersionSchema) }),
  templateGet: r("GET", "/api/templates/:id", { params: ids, query: none, body: noBody, output: TemplateVersionSchema }),
  templateCreate: r("POST", "/api/templates", { params: none, query: none, body: z.strictObject(templateFields), output: TemplateVersionSchema, ...key }),
  templatePatch: r("PATCH", "/api/templates/:id", { params: ids, query: none, body: z.strictObject(templateFields).partial().extend(version), output: TemplateVersionSchema }),
  templateDelete: r("DELETE", "/api/templates/:id", { params: ids, query: none, body: existing, output: ok }),
  templateVersion: r("POST", "/api/templates/:id/versions", { params: ids, query: none, body: z.strictObject({ snapshotId: id, ...version }), output: TemplateVersionSchema, ...key }),
  templateSubmit: r("POST", "/api/templates/:id/submit", { params: ids, query: none, body: existing, output: TemplateVersionSchema }),
  templateApprove: r("POST", "/api/templates/:id/approve", { params: ids, query: none, body: z.strictObject({ versionId: id, ...version }), output: TemplateVersionSchema }),
  templatePublish: r("POST", "/api/templates/:id/publish", { params: ids, query: none, body: z.strictObject({ versionId: id, workspaceId: id.optional(), ...version }), output: TemplateVersionSchema }),
  templateUnpublish: r("POST", "/api/templates/:id/unpublish", { params: ids, query: none, body: existing, output: TemplateVersionSchema }),
  accessGet: r("GET", "/api/projects/:p/access", { params: p, query: branch, body: noBody, output: z.strictObject({
    members: z.array(z.strictObject({ user: UserSchema, role: RoleSchema, version: CountSchema, memberId: id.nullable(),
      effectiveRole: RoleSchema, capacityLimited: z.boolean(), viaLink: z.boolean() })),
    writableSelection: z.strictObject({ memberIds: z.array(id).nullable(), capacity: CountSchema.nullable(), effectiveCount: CountSchema, selectionRequired: z.boolean() }),
    invitations: z.array(InvitationSchema),
    requests: z.array(AccessRequestSchema.unwrap().extend({ requester: UserSchema.unwrap().pick({ name: true, primaryEmail: true }).nullable() })),
    link: z.strictObject({ role: z.enum(["off", "viewer", "editor"]), version: CountSchema, allowed: z.boolean(), anonymousRead: z.boolean() }),
  }) }),
  accessWritableMembersPut: r("PUT", "/api/projects/:p/writable-members", { params: p, query: none, body: z.strictObject({ memberIds: z.array(id).nullable(), ...version }), output: ok }),
  invitationCreate: r("POST", "/api/projects/:p/invitations", { params: p, query: none, body: z.strictObject({ email: z.email(), role: RoleSchema.exclude(["owner"]), ...version }), output: InvitationSchema, ...key }),
  invitationGet: r("GET", "/api/invitations/:id", { params: ids, query: none, body: noBody, output: z.strictObject({ invitation: InvitationSchema, projectName: z.string() }) }),
  invitationAccept: r("POST", "/api/invitations/:id/accept", { params: ids, query: none, body: z.strictObject({ token: z.string(), ...version }), output: ok, ...key }),
  invitationResend: r("POST", "/api/projects/:p/invitations/:id/resend", { params: pi, query: none, body: existing, output: InvitationSchema }),
  invitationDelete: r("DELETE", "/api/projects/:p/invitations/:id", { params: pi, query: none, body: existing, output: ok }),
  accessMemberPatch: r("PATCH", "/api/projects/:p/members/:id", { params: pi, query: none, body: z.strictObject({ role: RoleSchema.exclude(["owner"]), ...version }), output: ok }),
  accessMemberDelete: r("DELETE", "/api/projects/:p/members/:id", { params: pi, query: none, body: existing, output: ok }),
  accessLinkPut: r("PUT", "/api/projects/:p/link", { params: p, query: none, body: z.strictObject({ role: z.enum(["off", "viewer", "editor"]), ...version }), output: z.strictObject({ urlOnce: z.url().optional() }), ...key, ifMatch: true }),
  accessRequest: r("POST", "/api/projects/:p/access-requests", { params: p, query: none, body: z.strictObject({ role: z.enum(["reviewer", "editor"]), message: z.string(), ...version }), output: AccessRequestSchema, ...key }),
  accessDecide: r("POST", "/api/projects/:p/access-requests/:id/decide", { params: pi, query: none, body: z.strictObject({ accept: z.boolean(), ...version }), output: AccessRequestSchema, ...key }),
  threadsList: r("GET", "/api/projects/:p/threads", { params: p, query: branch.extend({ fileId: id.optional(), status: z.enum(["open", "resolved", "all"]).optional() }), body: noBody, output: pageSchema(ThreadSchema) }),
  threadGet: r("GET", "/api/projects/:p/threads/:t", { params: threadParams, query: branch, body: noBody, output: ThreadSchema }),
  threadCreate: r("POST", "/api/projects/:p/threads", { params: p, query: none, body: z.strictObject({ scope, anchor: AnchorSchema.optional(), body: z.string(), ...version }), output: ThreadSchema, ...key }),
  threadPatch: r("PATCH", "/api/projects/:p/threads/:t", { params: threadParams, query: none, body: z.strictObject({ scope, anchor: AnchorSchema.optional(), ...version }), output: ThreadSchema }),
  threadDelete: r("DELETE", "/api/projects/:p/threads/:t", { params: threadParams, query: none, body: scoped, output: ok }),
  threadReply: r("POST", "/api/projects/:p/threads/:t/replies", { params: threadParams, query: none, body: z.strictObject({ body: z.string(), ...version }), output: CommentSchema, ...key }),
  commentPatch: r("PATCH", "/api/projects/:p/comments/:id", { params: pi, query: none, body: z.strictObject({ body: z.string(), ...version }), output: CommentSchema }),
  commentDelete: r("DELETE", "/api/projects/:p/comments/:id", { params: pi, query: none, body: existing, output: ok }),
  threadState: r("POST", "/api/projects/:p/threads/:t/state", { params: threadParams, query: none, body: z.strictObject({ resolved: z.boolean(), ...version }), output: ThreadSchema }),
  suggestionCreate: r("POST", "/api/projects/:p/suggestions", { params: p, query: none, body: z.strictObject({ scope, edits, ...version }), output: SuggestionSchema, ...key }),
  suggestionsList: r("GET", "/api/projects/:p/suggestions", { params: p, query: branch.extend({ fileId: id.optional(), status: z.enum(["all", "pending", "accepted", "rejected", "conflict"]).optional() }), body: noBody, output: pageSchema(SuggestionSchema) }),
  suggestionDecide: r("POST", "/api/projects/:p/suggestions/decide", { params: p, query: none, body: z.strictObject({ ids: z.array(id), editIds: z.array(id).optional(), decision: z.enum(["accept", "reject"]), ...version }), output: z.array(SuggestionSchema), ...key }),
  chatList: r("GET", "/api/projects/:p/chat", { params: p, query: branch, body: noBody, output: pageSchema(CommentSchema) }),
  chatCreate: r("POST", "/api/projects/:p/chat", { params: p, query: none, body: z.strictObject({ scope, body: z.string(), ...version }), output: CommentSchema, ...key }),
  historyList: r("GET", "/api/projects/:p/history", { params: p, query: branch.extend({ labelsOnly: z.enum(["true", "false"]).optional() }), body: noBody, output: pageSchema(HistoryVersionSchema) }),
  historyLabel: r("POST", "/api/projects/:p/history/:id/labels", { params: pi, query: none, body: z.strictObject({ name: z.string(), ...version }), output: HistoryVersionSchema, ...key }),
  historyLabelDelete: r("DELETE", "/api/projects/:p/history/:id/labels/:labelId", { params: pi.extend({ labelId: id }), query: none, body: existing, output: ok }),
  historyCompare: r("GET", "/api/projects/:p/history/compare", { params: p, query: branch.extend({ from: id, to: id, fileId: id.optional() }), body: noBody, output: z.strictObject({ files: z.array(FileEntrySchema), hunks: z.array(GitHunkSchema), authors: z.array(id) }) }),
  historyChanges: r("GET", "/api/projects/:p/history/changes", { params: p, query: branch.extend({ from: id, to: id, fileId: id.optional() }), body: noBody, output: HistoryChangesSchema }),
  historyRestore: r("POST", "/api/projects/:p/history/:id/restore", { params: pi, query: none, body: z.strictObject({ scope, fileIds: z.array(id).optional(), ...version }), output: HistoryVersionSchema, ...key }),
  historySource: r("GET", "/api/projects/:p/history/:id/source.zip", { params: pi, query: branch, body: noBody, output: BytesSchema, transport: "bytes" }),
  gitStatus: r("GET", "/api/projects/:p/git/status", { params: p, query: branch, body: noBody, output: GitStatusSchema }),
  gitLog: r("GET", "/api/projects/:p/git/log", { params: p, query: branch, body: noBody, output: pageSchema(z.strictObject({ oid: GitOidSchema, parents: z.array(GitOidSchema), authorId: id.nullable(), author: z.string(), message: z.string(), at: InstantSchema })) }),
  gitBranches: r("GET", "/api/projects/:p/git/branches", { params: p, query: branch, body: noBody, output: z.array(GitBranchSchema) }),
  gitBranchCreate: r("POST", "/api/projects/:p/git/branches", { params: p, query: none, body: z.strictObject({ name: z.string(), from: z.string(), ...version }), output: GitStatusSchema, ...key }),
  gitBranchDelete: r("DELETE", "/api/projects/:p/git/branches/:name", { params: p.extend({ name: z.string() }), query: none, body: scoped, output: ok }),
  gitStage: r("PUT", "/api/projects/:p/git/stage", { params: p, query: none, body: z.strictObject({ scope, head: GitOidSchema, hunkIds: z.array(id), staged: z.boolean(), ...version }), output: GitStatusSchema, ifMatch: true }),
  gitDiscard: r("POST", "/api/projects/:p/git/discard", { params: p, query: none, body: z.strictObject({ scope, head: GitOidSchema, hunkIds: z.array(id), ...version }), output: GitStatusSchema }),
  gitCommit: r("POST", "/api/projects/:p/git/commit", { params: p, query: none, body: z.strictObject({ scope, head: GitOidSchema, message: z.string(), compileFirst: z.boolean(), ...version }), output: OperationSchema, ...key, successStatus: 202 }),
  gitMerge: r("POST", "/api/projects/:p/git/merge", { params: p, query: none, body: z.strictObject({ scope, from: z.string(), head: GitOidSchema, ...version }), output: gitMergeResult, ...key, successStatus: 202 }),
  gitConflictResolve: r("POST", "/api/projects/:p/git/conflicts/:id/resolve", {
    params: pi, query: none, body: z.strictObject({
      scope, from: z.string(), head: GitOidSchema, fromHead: GitOidSchema,
      resolutions: z.array(z.discriminatedUnion("choice", [
        z.strictObject({ path, choice: z.literal("ours") }),
        z.strictObject({ path, choice: z.literal("theirs") }),
        z.strictObject({ path, choice: z.literal("delete") }),
        z.strictObject({ path, choice: z.literal("text"), text: z.string() }),
      ])).min(1), ...version,
    }), output: OperationSchema, ...key, successStatus: 202,
  }),
  gitComparisonCreate: r("POST", "/api/projects/:p/git/comparisons", {
    params: p, query: none, body: z.strictObject({
      scope, head: GitOidSchema, target: z.enum(["working", "staged"]), ...version,
    }), output: GitComparisonSchema, ...key,
  }),
  libraryList: r("GET", "/api/me/library", { params: none, query: list, body: noBody, output: pageSchema(LibraryEntrySchema) }),
  libraryGet: r("GET", "/api/me/library/:id", { params: ids, query: none, body: noBody, output: LibraryEntrySchema }),
  libraryCreate: r("POST", "/api/me/library", { params: none, query: none, body: z.strictObject(libraryFields), output: LibraryEntrySchema, ...key }),
  libraryPatch: r("PATCH", "/api/me/library/:id", { params: ids, query: none, body: z.strictObject(libraryFields).partial().extend(version), output: LibraryEntrySchema }),
  libraryDelete: r("DELETE", "/api/me/library/:id", { params: ids, query: none, body: existing, output: ok }),
  libraryImport: r("POST", "/api/me/library/import", { params: none, query: none, body: LibraryUploadSchema, output: z.array(LibraryEntrySchema), transport: "multipart", ...key }),
  citationCreate: r("POST", "/api/projects/:p/citations", { params: p, query: none, body: z.strictObject({ scope, publication: PublicationSchema, targetFileId: id.optional(), command: z.enum(["cite", "citet", "citep"]), ...version }), output: FileEntrySchema, ...key }),
} as const;
