import { IdSchema } from "@quire/contracts";

await import("@vitejs/plugin-react/preamble");
const { mountComparison } = await import("./comparison-harness");

const query = new URL(window.location.href).searchParams;
window.comparisonReady = mountComparison(IdSchema.parse(query.get("project")), IdSchema.parse(query.get("other")));
declare global { interface Window { comparisonReady: Promise<void> } }
