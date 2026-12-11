const MESSAGE =
  "Do not use setInterval polling in editor modules; subscribe to server SSE/event streams instead.";

export default {
  meta: {
    type: "problem",
    docs: { description: "Disallow setInterval polling in apps/web/src/features/editor." },
  },
  create(context) {
    return {
      CallExpression(node) {
        const { callee } = node;
        if (callee.type === "Identifier" && callee.name === "setInterval") {
          context.report({ node, message: MESSAGE });
          return;
        }
        if (
          callee.type === "MemberExpression" &&
          !callee.computed &&
          callee.object.type === "Identifier" &&
          (callee.object.name === "globalThis" || callee.object.name === "window") &&
          callee.property.type === "Identifier" &&
          callee.property.name === "setInterval"
        ) {
          context.report({ node, message: MESSAGE });
        }
      },
    };
  },
};
