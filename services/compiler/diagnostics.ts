import { IdSchema } from "@quire/contracts";
import type { Diagnostic, FileEntry, Id } from "@quire/contracts";

export const diagnosticsCachePrefix = "diagnostics-v2:";

export function parseDiagnostics(input: { readonly jobId: Id; readonly log: string;
  readonly files: readonly FileEntry[] }): readonly Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  const sources = input.files.filter(file => file.kind === "file" && file.editable)
    .sort((a, b) => b.path.length - a.path.length);
  const passes = [...input.log.matchAll(/^Run number \d+ of rule '(?:pdf|xe|lua)?latex'\r?$/gm)];
  const finalPassStart = passes.length > 1 ? passes.at(-1)?.index ?? 0 : 0;
  let offset = 0;
  const stack: { readonly file: FileEntry; readonly depth: number }[] = [];
  let depth = 0;
  for (const line of input.log.split("\n")) {
    if (finalPassStart > 0 && offset === finalPassStart) { stack.length = 0; depth = 0; }
    for (let index = 0; index < line.length; index++) {
      if (line[index] === "(") {
        depth++;
        const path = /^(?:\/src\/|\/work\/|\.\/)(.*)/.exec(line.slice(index + 1))?.[1];
        const file = path && sources.find(item => path.startsWith(item.path) && /^(?:\s|\)|$)/.test(path.slice(item.path.length)));
        if (file) stack.push({ file, depth });
      } else if (line[index] === ")") {
        depth = Math.max(0, depth - 1);
        while (stack.length && (stack.at(-1)?.depth ?? 0) > depth) stack.pop();
      }
    }
    const candidate = /^(?:\/src\/|\/work\/|\.\/)?(.+?):(\d+):\s*(.*)$/.exec(line);
    const source = candidate ? sources.find(item => item.path === candidate[1]) : undefined;
    const located = candidate && (source || /\.(?:tex|sty|cls|ltx|bib|bbl|cfg|def|lua)$/i.test(candidate[1] ?? ""))
      ? candidate : null;
    const empty = offset >= finalPassStart && line.trim() === "No pages of output.";
    const message = empty ? "TeX produced no pages. Add visible content to the document and recompile." : located?.[3] ?? line;
    const warning = /(?:LaTeX|Package .+) Warning:/.test(message);
    const typesetting = /^(?:Over|Under)full \\[hv]box/.test(message);
    const error = empty || line.startsWith("!") || (!!located && !warning && !typesetting);
    if (error || (offset >= finalPassStart && (warning || typesetting))) {
      const file = located ? source : stack.at(-1)?.file;
      const lineNumber = located?.[2] ?? /\bon input line (\d+)\b/.exec(message)?.[1];
      diagnostics.push({
        id: IdSchema.parse(crypto.randomUUID()), jobId: input.jobId,
        severity: error ? "error" : warning ? "warning" : "typesetting",
        message, fileId: file?.id ?? null,
        line: lineNumber ? Number(lineNumber) : null,
        column: null, rawStart: offset, rawEnd: offset + line.length,
      });
    }
    offset += line.length + 1;
  }
  return diagnostics;
}
