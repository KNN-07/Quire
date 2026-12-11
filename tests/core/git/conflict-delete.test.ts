import { test, expect } from "bun:test";
import { endpoints, resultSchema } from "@quire/contracts";
import { gitFixture } from "./harness";
import { GitRepository } from "../../../services/core/git";
import { run, raw } from "../../../services/core/git/process";

test("T11 deletes a conflicted non-main file and keeps every other path", async () => {
  // Given: a base commit with main.tex, notes.tex and keep.tex, and two heads changing notes.tex.
  await using fixture = await gitFixture();
  const owner = await fixture.login();
  const project = await fixture.create(owner.headers);
  const scope = { projectId: project.id, branch: "main" };
  const before = await fixture.status(owner.headers, project.id);
  const repo = new GitRepository(fixture.service());
  const git = async (args: readonly string[], input?: string) => (await run({
    path: repo.path(scope), args, ...(input === undefined ? {} : { input: new TextEncoder().encode(input) }),
  })).text;
  const listing = await git(["ls-tree", raw(before.head)]);
  const tree = async (notes: string) => git(["mktree"], `${listing}\n${[
    `100644 blob ${await git(["hash-object", "-w", "--stdin"], notes)}\tnotes.tex`,
    `100644 blob ${await git(["hash-object", "-w", "--stdin"], "keep\n")}\tkeep.tex`,
  ].join("\n")}\n`);
  const base = await repo.commitTree(owner.user.id, {
    scope, tree: await tree("base\n"), parents: [raw(before.head)], message: "base",
  });
  const left = await repo.commitTree(owner.user.id, { scope, tree: await tree("left\n"), parents: [base], message: "left" });
  const right = await repo.commitTree(owner.user.id, { scope, tree: await tree("right\n"), parents: [base], message: "right" });
  await repo.service.serialized(scope, lease => repo.service.serialized({ ...scope, branch: "other" }, other => repo.journal.publish(owner.user.id, [
    { scope, before: raw(before.head), after: left, hydrate: true },
    { scope: { ...scope, branch: "other" }, before: "0".repeat(40), after: right, hydrate: true },
  ], [lease, other])));
  const status = await fixture.status(owner.headers, project.id);
  const mainBefore = await git(["rev-parse", `${left}:main.tex`]);
  const opened = await fixture.request(`/api/projects/${project.id}/git/merge`, { method: "POST",
    headers: { ...owner.headers, "idempotency-key": crypto.randomUUID() },
    body: JSON.stringify({ scope, head: status.head, from: "other", expectedVersion: status.revision }) });
  const envelope = resultSchema(endpoints.gitMerge.output).parse(await opened.json());
  if ("error" in envelope || envelope.data.kind !== "conflict") throw new TypeError("Expected conflict");
  const conflict = envelope.data.conflict;
  expect(conflict.files.map(file => file.path)).toEqual(["notes.tex"]);
  // When: the browser resolves the conflicted file by deleting it.
  const resolved = await fixture.request(`/api/projects/${project.id}/git/conflicts/${conflict.id}/resolve`, {
    method: "POST", headers: { ...owner.headers, "idempotency-key": crypto.randomUUID() },
    body: JSON.stringify({
      scope, from: conflict.from, head: conflict.head, fromHead: conflict.fromHead,
      expectedVersion: conflict.version, resolutions: [{ path: "notes.tex", choice: "delete" }],
    }),
  });
  // Then: a durable two-parent merge drops only notes.tex.
  expect(resolved.status, await resolved.clone().text()).toBe(202);
  const head = await git(["rev-parse", "main"]);
  expect((await git(["rev-list", "--parents", "-1", head])).split(" ")).toEqual([head, left, right]);
  const paths = (await git(["ls-tree", "--name-only", head])).split("\n");
  expect(paths).not.toContain("notes.tex");
  expect(paths).toContain("keep.tex");
  expect(await git(["rev-parse", `${head}:main.tex`])).toBe(mainBefore);
  expect(await git(["cat-file", "blob", `${head}:keep.tex`])).toBe("keep");
  const files = (await fixture.service().listFiles(scope)).map(file => file.path);
  expect(files).not.toContain("notes.tex");
  expect(files).toEqual(expect.arrayContaining(["main.tex", "keep.tex"]));
  expect(raw((await fixture.status(owner.headers, project.id)).head)).toBe(head);
});
