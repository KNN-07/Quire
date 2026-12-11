const MESSAGE =
  "Do not call raw global fetch() in domain or adapter services; use SafeHttpClient to enforce SSRF, redirect, and byte/time limits.";

export default {
  meta: {
    type: "problem",
    docs: { description: "Disallow raw global fetch() in services so outbound HTTP uses SafeHttpClient." },
  },
  create(context) {
    return {
      CallExpression(node) {
        const { callee } = node;
        if (callee.type === "Identifier" && callee.name === "fetch") {
          context.report({ node, message: MESSAGE });
          return;
        }
        if (
          callee.type === "MemberExpression" &&
          !callee.computed &&
          callee.object.type === "Identifier" &&
          (callee.object.name === "globalThis" || callee.object.name === "window") &&
          callee.property.type === "Identifier" &&
          callee.property.name === "fetch"
        ) {
          context.report({ node, message: MESSAGE });
        }
      },
    };
  },
};
