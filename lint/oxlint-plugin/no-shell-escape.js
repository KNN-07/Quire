// Matches -shell-escape or --shell-escape without a leading -no- prefix.
const SHELL_ESCAPE_RE = /(?:^|[\s"'=])-?-shell-escape\b/u;
const MESSAGE = "Never enable TeX shell escape (-shell-escape / --shell-escape) in production code.";

export default {
  meta: {
    type: "problem",
    docs: { description: "Disallow enabling TeX shell escape in application, service, or worker code." },
  },
  create(context) {
    const check = (node, text) => {
      if (typeof text === "string" && SHELL_ESCAPE_RE.test(text)) {
        context.report({ node, message: MESSAGE });
      }
    };
    return {
      Literal(node) { check(node, node.value); },
      TemplateElement(node) { check(node, node.value.cooked); },
    };
  },
};
