const MESSAGE =
  "Services receive SqlExecutor, never native bun:sqlite Database handles. Use ModuleContext.db or UnitOfWork instead.";

export default {
  meta: {
    type: "problem",
    docs: { description: "Disallow importing bun:sqlite in application services, web app, and compiler workers." },
  },
  create(context) {
    const checkSource = (node, source) => {
      if (source?.value === "bun:sqlite") context.report({ node, message: MESSAGE });
    };
    return {
      ImportDeclaration(node) { checkSource(node, node.source); },
      ExportNamedDeclaration(node) { checkSource(node, node.source); },
      ExportAllDeclaration(node) { checkSource(node, node.source); },
      ImportExpression(node) { checkSource(node, node.source); },
    };
  },
};
