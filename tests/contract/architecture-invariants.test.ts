import { expect, test } from "bun:test";
import { rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { endpointRegistry, endpoints } from "@quire/contracts";
import { foundationMigrations } from "@quire/runtime";
import { modules } from "../../apps/server/src/composition";
import { createApplicationAdapters } from "../../services/adapters";
import { controlMigration } from "../../services/operations/installation/control-migrations";

const repoRoot = resolve(import.meta.dir, "../..");

async function runOxlintOnFile(filePath: string): Promise<{ code: number; output: string }> {
  const proc = Bun.spawn(
    [join(repoRoot, "node_modules/.bin/oxlint"), "--config", join(repoRoot, ".oxlintrc.json"), "--deny-warnings", filePath],
    { cwd: repoRoot, stdout: "pipe", stderr: "pipe" },
  );
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { code, output: `${stdout}\n${stderr}` };
}

test("all application modules have unique IDs and paired SQLite/PostgreSQL migrations", async () => {
  const adapters = createApplicationAdapters();
  try {
    const allModules = [...modules, ...adapters.modules];
    const seenModuleIds = new Set<string>();
    const seenMigrationIds = new Set<string>();
    const migrations = [...await foundationMigrations()];

    for (const mod of allModules) {
      expect(seenModuleIds.has(mod.id)).toBe(false);
      seenModuleIds.add(mod.id);
      if (mod.migrations) migrations.push(...mod.migrations);
    }

    for (const migration of migrations) {
      expect(seenMigrationIds.has(migration.id)).toBe(false);
      seenMigrationIds.add(migration.id);
      expect(migration.id).toMatch(/^\d{3}-[fckaxuvo]-[a-z0-9-]+$/u);
      expect(migration.sql.trim().length).toBeGreaterThan(0);
      expect(migration.postgres?.trim().length ?? 0).toBeGreaterThan(0);
    }

    // Installation control ledger remains strictly independent of application migrations.
    expect(seenMigrationIds.has(controlMigration.id)).toBe(false);
    expect(controlMigration.sql).not.toContain("schema_migrations");
    expect(controlMigration.sql).toContain("control_migrations");
  } finally {
    await adapters.close();
  }
});

test("endpoint registry is frozen with unique method+path entries", () => {
  expect(Object.isFrozen(endpointRegistry)).toBe(true);
  expect(endpointRegistry.length).toBe(Object.keys(endpoints).length);
  const routes = new Set<string>();
  for (const descriptor of endpointRegistry) {
    const key = `${descriptor.method} ${descriptor.path}`;
    expect(routes.has(key)).toBe(false);
    routes.add(key);
  }
});

test("compiler wrapper scripts enforce -no-shell-escape", async () => {
  for (const rel of ["deploy/compiler/compile.sh", "deploy/compiler/tikz.sh"]) {
    const script = await Bun.file(join(repoRoot, rel)).text();
    expect(script).toContain("-no-shell-escape");
    expect(script).not.toMatch(/(?:^|[\s"'=])-?-shell-escape\b/u);
  }
});

test("restore-drill script refuses non-fixture arguments", async () => {
  const proc = Bun.spawn([process.execPath, "scripts/ops/restore-drill.ts", "--fixture", "live"], {
    cwd: repoRoot,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  expect(code).not.toBe(0);
  expect(`${stdout}\n${stderr}`).toContain("--fixture complete");
});

test("custom oxlint rules reject architectural violations and accept compliant code", async () => {
  const scratchBase = join(repoRoot, "services/core/base");
  const badServiceFile = join(scratchBase, "__lint-probe-bad.tmp.ts");
  const goodServiceFile = join(scratchBase, "__lint-probe-good.tmp.ts");
  try {
    await writeFile(
      badServiceFile,
      [
        'import { Database } from "bun:sqlite";',
        'import { something } from "../../compiler/index";',
        'import { ControlStore } from "../../operations/installation/control-store";',
        "export async function probe(context: { db: { run: (s: string) => Promise<void> }; uow: { run: <T>(fn: (tx: { run: (s: string) => Promise<void> }) => Promise<T>) => Promise<T> } }) {",
        '  const flag = "--shell-escape";',
        '  const sql = "SELECT * FROM ai_runs WHERE status = COALESCE(?, status)";',
        '  await fetch("https://example.test");',
        "  await context.uow.run(async (_tx) => { await context.db.run(flag); await context.db.run(sql); });",
        "  return [Database, something, ControlStore];",
        "}",
      ].join("\n"),
    );
    const bad = await runOxlintOnFile(badServiceFile);
    expect(bad.code).not.toBe(0);
    expect(bad.output).toContain("no-native-db-in-services");
    expect(bad.output).toContain("no-layer-violation");
    expect(bad.output).toContain("no-control-ledger-escape");
    expect(bad.output).toContain("no-shell-escape");
    expect(bad.output).toContain("no-raw-fetch-in-services");
    expect(bad.output).toContain("no-root-db-in-transaction");
    expect(bad.output).toContain("no-untyped-sql-coalesce-param");

    await writeFile(
      goodServiceFile,
      [
        "export async function probe(context: { uow: { run: <T>(fn: (tx: { run: (s: string) => Promise<void> }) => Promise<T>) => Promise<T> } }) {",
        '  const flag = "-no-shell-escape";',
        "  await context.uow.run(async (tx) => { await tx.run(flag); });",
        "}",
      ].join("\n"),
    );
    const good = await runOxlintOnFile(goodServiceFile);
    expect(good.code).toBe(0);

    const badAssistantFile = join(repoRoot, "apps/web/src/features/editor/assistant/__lint-probe-bad.tmp.ts");
    const badContractFile = join(repoRoot, "packages/contracts/src/__lint-probe-bad.tmp.ts");
    try {
      await writeFile(badAssistantFile, 'import * as Y from "yjs";\nexport const doc = new Y.Doc();\nexport const poll = setInterval(() => {}, 1000);\n');
      const badAssistant = await runOxlintOnFile(badAssistantFile);
      expect(badAssistant.code).not.toBe(0);
      expect(badAssistant.output).toContain("no-layer-violation");
      expect(badAssistant.output).toContain("no-setinterval-in-editor");

      await writeFile(badContractFile, 'import { StorageError } from "@quire/runtime";\nexport const err = StorageError;\n');
      const badContract = await runOxlintOnFile(badContractFile);
      expect(badContract.code).not.toBe(0);
      expect(badContract.output).toContain("no-layer-violation");
    } finally {
      await rm(badAssistantFile, { force: true });
      await rm(badContractFile, { force: true });
    }
  } finally {
    await rm(badServiceFile, { force: true });
    await rm(goodServiceFile, { force: true });
  }
});

test("agent instructions remain minimal with no nested AGENTS.md sprawl", async () => {
  const rootAgents = Bun.file(join(repoRoot, "AGENTS.md"));
  expect(await rootAgents.exists()).toBe(true);
  expect(rootAgents.size).toBeLessThanOrEqual(2048);

  const proc = Bun.spawn(["git", "ls-files", "**/AGENTS.md"], {
    cwd: repoRoot,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, code] = await Promise.all([new Response(proc.stdout).text(), proc.exited]);
  expect(code).toBe(0);
  const nested = stdout.split("\n").map(line => line.trim()).filter(line => line.length > 0 && line !== "AGENTS.md");
  expect(nested).toEqual([]);
});
