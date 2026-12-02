import { endpoints } from "@quire/contracts";
import type { FileEntry, Id } from "@quire/contracts";
import { editorValue } from "../shared";
import type { EditorDocument } from "../shared";
import type { RetainedSource } from "../source/recovery";
import { DocumentConnection } from "./connection";
import type { TransportOptions } from "./connection";
import { PersistentDocument, TransportError } from "./document";

export { TransportError } from "./document";
export type { TransportOptions, SocketFactory } from "./connection";
export interface EditorTransport {
  readonly open: (file: FileEntry) => Promise<EditorDocument>;
  readonly reconnect: () => void;
  readonly retainPending: (expired?: boolean) => readonly RetainedSource[];
  readonly dispose: () => Promise<void>;
}
/** One controller per workspace; switching files reuses their queue, Doc and Awareness. */
export function createEditorTransport(options: TransportOptions): EditorTransport {
  const documents = new Map<Id, Promise<DocumentConnection>>();
  const opened = new Set<PersistentDocument>();
  const abort = new AbortController();
  return {
    async open(file) {
      if (abort.signal.aborted) throw new TransportError("CLOSED", "Transport disposed");
      if (!file.editable || file.kind !== "file") throw new TransportError("NOT_EDITABLE", "File is not editable text");
      let loading = documents.get(file.id);
      if (!loading) {
        loading = (async () => {
          const initial = editorValue(await options.client.call(endpoints.fileDocument, {
            params: { p: options.workspace.scope.projectId, f: file.id },
            query: { branch: options.workspace.scope.branch }, headers: options.workspace.requestHeaders, body: undefined,
          }, abort.signal));
          if (abort.signal.aborted) throw abort.signal.reason;
          const connection = new DocumentConnection(options, new PersistentDocument(options.workspace, initial));
          opened.add(connection.document);
          connection.start();
          return connection;
        })();
        documents.set(file.id, loading);
        void loading.catch(() => { documents.delete(file.id); });
      }
      return (await loading).document;
    },
    reconnect() {
      if (abort.signal.aborted) return;
      for (const [id, loading] of documents) {
        void loading.then(connection => connection.reconnect(), () => { documents.delete(id); });
      }
    },
    retainPending(expired = false) {
      if (abort.signal.aborted) return [];
      abort.abort();
      const copies: RetainedSource[] = [];
      for (const document of opened) {
        if (document.hasPendingEdits) copies.push({
          key: crypto.randomUUID(), file: { id: document.file.id, path: document.file.path }, text: document.source.toJSON(),
        });
        if (expired) document.recover("UNAUTHENTICATED", "Your session expired", null);
        else document.recover("TRANSPORT_REPLACED", "The editor connection is being replaced", null);
      }
      return copies;
    },
    async dispose() {
      abort.abort();
      const results = await Promise.allSettled(documents.values());
      await Promise.all(results.flatMap(result => result.status === "fulfilled" ? [result.value.dispose()] : []));
      documents.clear();
      opened.clear();
    },
  };
}
