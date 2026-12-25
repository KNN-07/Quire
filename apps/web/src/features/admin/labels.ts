import { tools } from "../editor/assistant/tools";

const words: Readonly<Record<string, string>> = { ai: "AI", pdf: "PDF", synctex: "SyncTeX", git: "Git", scim: "SCIM" };

/** Reported codes such as "source-export" read as sentence-case labels. */
export function codeLabel(code: string): string {
  const text = code.split(/[-_.\s]+/).filter(Boolean).map(word => words[word] ?? word).join(" ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}
/** Record keys such as "projectIds" read as "Project IDs". */
export function fieldLabel(name: string): string {
  return codeLabel(name.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase()).replace(/\bids?\b/gi, id => id.length === 2 ? "ID" : "IDs");
}
const toolLabels: Readonly<Record<string, string>> = tools;
export function toolLabel(name: string): string {
  return toolLabels[name] ?? codeLabel(name);
}
export const runtimeLabels = { bwrap: "Linux namespace isolation", docker: "Isolated container" } as const;
