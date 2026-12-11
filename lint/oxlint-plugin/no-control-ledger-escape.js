const CONTROL_IMPORT_RE = /(?:^|\/)control-(?:store|migrations)(?:\.ts|\.js)?$/u;
const IMPORT_MESSAGE =
  "Application APIs and helpers must never open or import the installation control SQLite ledger.";
const LEDGER_MESSAGE =
  "Installation control uses an independent ledger (control_migrations), never application schema_migrations.";

function normalizePath(filename) {
  return (filename ?? "").replaceAll("\\", "/");
}

export default {
  meta: {
    type: "problem",
    docs: { description: "Keep installation control ledger isolated from application services and schema_migrations." },
  },
  create(context) {
    const file = normalizePath(context.filename);
    const isControlFile = /services\/operations\/installation\/control-[^/]+\.ts$/u.test(file);
    const allowedImporter =
      /(?:^|\/)(?:services\/operations\/(?:installation|updates)\/|tests\/)/u.test(file);

    const checkImport = (node, source) => {
      if (allowedImporter || !source || typeof source.value !== "string") return;
      if (CONTROL_IMPORT_RE.test(source.value)) {
        context.report({ node, message: IMPORT_MESSAGE });
      }
    };

    const checkControlSql = (node, text) => {
      if (!isControlFile || typeof text !== "string") return;
      if (text.includes("schema_migrations")) {
        context.report({ node, message: LEDGER_MESSAGE });
      }
    };

    return {
      ImportDeclaration(node) { checkImport(node, node.source); },
      ExportNamedDeclaration(node) { checkImport(node, node.source); },
      ExportAllDeclaration(node) { checkImport(node, node.source); },
      ImportExpression(node) { checkImport(node, node.source); },
      Literal(node) { if (typeof node.value === "string") checkControlSql(node, node.value); },
      TemplateElement(node) { checkControlSql(node, node.value.cooked); },
    };
  },
};
