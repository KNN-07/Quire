import noControlLedgerEscape from "./no-control-ledger-escape.js";
import noEmDashCopy from "./no-em-dash-copy.js";
import noLayerViolation from "./no-layer-violation.js";
import noNativeDbInServices from "./no-native-db-in-services.js";
import noRawFetchInServices from "./no-raw-fetch-in-services.js";
import noRootDbInTransaction from "./no-root-db-in-transaction.js";
import noSetintervalInEditor from "./no-setinterval-in-editor.js";
import noShellEscape from "./no-shell-escape.js";
import noUntypedSqlCoalesceParam from "./no-untyped-sql-coalesce-param.js";
import requireSuppressionReason from "./require-suppression-reason.js";

export default {
  meta: { name: "programming" },
  rules: {
    "no-control-ledger-escape": noControlLedgerEscape,
    "no-em-dash-copy": noEmDashCopy,
    "no-layer-violation": noLayerViolation,
    "no-native-db-in-services": noNativeDbInServices,
    "no-raw-fetch-in-services": noRawFetchInServices,
    "no-root-db-in-transaction": noRootDbInTransaction,
    "no-setinterval-in-editor": noSetintervalInEditor,
    "no-shell-escape": noShellEscape,
    "no-untyped-sql-coalesce-param": noUntypedSqlCoalesceParam,
    "require-suppression-reason": requireSuppressionReason,
  },
};
