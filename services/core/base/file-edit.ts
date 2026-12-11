import * as Y from "yjs";
import { endpoints, FileEntrySchema } from "@quire/contracts";
import type { ModuleContext } from "@quire/runtime";
import { fileActor } from "./files";
import { etag, replay } from "./http";
import type { CoreProjects } from "./projects";
import { compare, fail } from "./store";
import { isCodePointBoundary } from "./unicode";

export function registerFileEdit(context: ModuleContext, service: CoreProjects): void {
  context.routes.register(endpoints.fileEdit, async (input, request) => {
    const { scope, expectedEpoch, expectedRevision, start, end, text } = input.body;
    const { p: projectId, f: fileId } = input.params;
    if (scope.projectId !== projectId) fail("SCOPE_MISMATCH", 400, "Path and body project differ");
    const actorId = await fileActor(service, request, scope);
    return replay(context, {
      actorId, request, route: `fileEdit:${projectId}:${fileId}`, body: input.body, schema: FileEntrySchema,
    }, http => service.serialized(scope, async lease => {
      await fileActor(service, request, scope);
      const file = await service.getFile(scope, fileId);
      if (!file.editable || file.link) fail("NOT_EDITABLE", 422, "Choose an editable source file");
      if (file.version.epoch !== expectedEpoch) fail("EPOCH_CHANGED", 409, "File was replaced. Read it again before editing.");
      compare(file.version.revision, expectedRevision);
      const source = await service.loadDocument(scope, fileId);
      if (start > end || !isCodePointBoundary(source.text, start) || !isCodePointBoundary(source.text, end)) {
        fail("INVALID_RANGE", 422, "Use UTF-16 offsets within the file at Unicode code point boundaries");
      }
      if (!text.isWellFormed()) fail("INVALID_UNICODE", 422, "Replacement text contains an unpaired surrogate");
      const document = new Y.Doc();
      try {
        Y.applyUpdate(document, Buffer.from(source.state, "base64"));
        const shared = document.getText("source");
        document.transact(() => {
          shared.delete(start, end - start);
          shared.insert(start, text);
        });
        const branch = await service.getBranch(scope);
        const files = await service.listFiles(scope);
        if (request.request.signal.aborted) fail("REQUEST_CANCELLED", 499, "Edit cancelled before publication");
        await service.commitSource({
          actorId, scope, lease, sourceRequest: request.request, expectedRevision: branch.revision,
          inputs: files.map(entry => entry.id === fileId ? { file: entry, document } : { file: entry }),
          ...(http ? { http: { ...http, result: { kind: "file", id: fileId } } } : {}),
        }, request.request.signal);
        const updated = await service.getFile(scope, fileId);
        etag(request, updated.version.revision);
        return updated;
      } finally { document.destroy(); }
    }));
  });
}
