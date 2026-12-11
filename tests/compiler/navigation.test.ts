import { test, expect } from "bun:test";
import { compilerFixture, fixtureIds as ids, terminalEvent, settings } from "./fixtures";
import { snapshotPath, syncTex } from "../../services/compiler/navigation";
import { CompilerService } from "../../services/compiler/service";
import { z } from "zod";

test("T09 performs real forward and reverse SyncTeX with snapshot file identities", async () => {
  // Given a real compiled source whose known text is on line 3.
  await using runtime = await compilerFixture();
  const snapshot = await runtime.replaceSnapshot("\\documentclass{article}\n\\begin{document}\nKnown navigation text.\n\\end{document}");
  const done = terminalEvent(runtime);
  await runtime.start();
  const job = await runtime.services.get("compiler").enqueue(ids.kien, { scope: snapshot.scope,
    expectedRevision: snapshot.revision, settings, clean: true }, "navigation");
  await done;
  const service = runtime.services.get("compiler");
  if (!(service instanceof CompilerService)) throw new TypeError("Compiler module was not registered");
  // When real SyncTeX maps line 3 to a PDF position and back.
  const forward = await syncTex(service, ids.kien, { params: { id: job.id }, query: {}, body: { direction: "forward", fileId: ids.mainFile, line: 3, column: 0 } });
  const first = z.object({ page: z.number(), xPt: z.number(), yPt: z.number() }).parse(forward[0]);
  const reverse = await syncTex(service, ids.kien, { params: { id: job.id }, query: {}, body: { direction: "reverse", ...first } });
  // Then the real snapshot identity and line are recovered.
  expect(reverse).toContainEqual({ fileId: ids.mainFile, line: 3, column: 0 });
}, 60000);

test("reverse SyncTeX inputs from either compile root resolve to project-relative snapshot paths", () => {
  // Given input paths recorded by the bubblewrap compile (/src) and the Docker compile (/work copy).
  const recorded = {
    "/work/./main.tex": "main.tex",
    "/work/./sections/intro.tex": "sections/intro.tex",
    "/work/sections/./deep/part.tex": "sections/deep/part.tex",
    "/src/main.tex": "main.tex",
    "/src/./chapters/one.tex": "chapters/one.tex",
    "./appendix.tex": "appendix.tex",
  };
  // Then each maps to the snapshot path the editor knows.
  for (const [input, path] of Object.entries(recorded)) expect(snapshotPath(input)).toBe(path);
});

test("reverse SyncTeX ignores external and escaping input paths", () => {
  // Given TeX distribution files and paths that leave the compile root.
  const external = ["/usr/share/texlive/texmf-dist/tex/latex/base/article.cls", "/work/../etc/passwd",
    "/src/../work/main.tex", "../main.tex", "/work/", "/work/.", "/workspace/main.tex", "", undefined];
  // Then none of them is treated as a project file.
  for (const input of external) expect(snapshotPath(input)).toBeUndefined();
});
