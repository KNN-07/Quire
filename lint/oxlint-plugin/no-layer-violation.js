const RULES = [
  {
    name: "contracts-isolation",
    fileRe: /(?:^|\/)packages\/contracts\/src\//u,
    forbiddenRe: /^(?:@quire\/runtime|(?:(?:\.\.\/)+(?:services|apps|workers|packages\/runtime)(?:\/|$)))/u,
    message: "packages/contracts must remain pure shared contracts; do not import services, apps, workers, or runtime.",
  },
  {
    name: "web-isolation",
    fileRe: /(?:^|\/)apps\/web\/src\//u,
    forbiddenRe: /^(?:(?:\.\.\/)+(?:services|workers|apps\/server)(?:\/|$))/u,
    message: "Browser code in apps/web must consume @quire/contracts, never server, service, or worker modules.",
  },
  {
    name: "assistant-no-yjs",
    fileRe: /(?:^|\/)apps\/web\/src\/features\/editor\/assistant\//u,
    forbiddenRe: /^yjs(?:\/|$)/u,
    message: "The Assistant panel must never import yjs or mutate Y.Text directly; use explicit review proposals.",
  },
  {
    name: "core-isolation",
    fileRe: /(?:^|\/)services\/core\//u,
    forbiddenRe: /^(?:(?:\.\.\/)+(?:compiler|adapters|operations|apps|services\/(?:compiler|adapters|operations))(?:\/|$))/u,
    message: "services/core must not import compiler, adapters, operations, or apps internals; use runtime ports.",
  },
  {
    name: "accounts-isolation",
    fileRe: /(?:^|\/)services\/accounts\//u,
    forbiddenRe: /^(?:(?:\.\.\/)+(?:compiler|adapters|operations|apps|services\/(?:compiler|adapters|operations))(?:\/|$))/u,
    message: "services/accounts must not import compiler, adapters, operations, or apps internals; use runtime ports.",
  },
];

function normalizePath(filename) {
  return (filename ?? "").replaceAll("\\", "/");
}

export default {
  meta: {
    type: "problem",
    docs: { description: "Enforce repository architectural module boundaries." },
  },
  create(context) {
    const file = normalizePath(context.filename);
    const active = RULES.filter((rule) => rule.fileRe.test(file));
    if (active.length === 0) return {};

    const check = (node, source) => {
      if (!source || typeof source.value !== "string") return;
      for (const rule of active) {
        if (rule.forbiddenRe.test(source.value)) {
          context.report({ node, message: rule.message });
        }
      }
    };
    return {
      ImportDeclaration(node) { check(node, node.source); },
      ExportNamedDeclaration(node) { check(node, node.source); },
      ExportAllDeclaration(node) { check(node, node.source); },
      ImportExpression(node) { check(node, node.source); },
    };
  },
};
