// Catches untyped nullable SQL bind patterns like `COALESCE(?, col)` or `(? IS NULL OR ...)`
// that pass on SQLite but fail PostgreSQL parameter type inference.
const UNTYPED_NULL_SQL_RE = /\b(?:coalesce\s*\(\s*\?|\?\s+is\s+null\b)/iu;
const MESSAGE =
  "Avoid untyped nullable SQL bind parameters (`COALESCE(?, ...)` or `? IS NULL`), which fail PostgreSQL type inference; build conditional WHERE clauses dynamically instead.";

export default {
  meta: {
    type: "problem",
    docs: { description: "Disallow untyped nullable SQL bind parameters that break PostgreSQL portability." },
  },
  create(context) {
    const check = (node, text) => {
      if (typeof text === "string" && UNTYPED_NULL_SQL_RE.test(text)) {
        context.report({ node, message: MESSAGE });
      }
    };
    return {
      Literal(node) { check(node, node.value); },
      TemplateElement(node) { check(node, node.value.cooked); },
    };
  },
};
