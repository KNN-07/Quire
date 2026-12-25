import { useCallback, useState } from "react";
import type { TemplateVersion } from "@quire/contracts";
import { Button, EmptyState, Field, Icon, Spinner } from "../../ui";
import { loadTemplates, useResource } from "./api";
import type { ProjectsPageProps } from "./api";

const visibilityLabels = { public: "Public", organization: "Organization", private: "Private" } as const;

export function TemplateBrowser({ client, onChoose, compact = false, externalQuery = "", selection }: {
  readonly client: ProjectsPageProps["client"];
  readonly onChoose: (template: TemplateVersion) => void;
  readonly compact?: boolean;
  readonly externalQuery?: string;
  readonly selection?: string;
}) {
  const resource = useResource(useCallback((signal: AbortSignal) => loadTemplates(client, signal), [client]));
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("All");
  const templates = resource.data ?? [];
  const categories = [...new Set(templates.map(template => template.category).filter(Boolean))];
  const visible = templates.filter(template =>
    (category === "All" || template.category === category) &&
    `${template.name} ${template.description}`.toLowerCase().includes(query.trim().toLowerCase()) &&
    `${template.name} ${template.description}`.toLowerCase().includes(externalQuery.trim().toLowerCase()));
  if (!compact && !resource.loading && !resource.error && templates.length === 0) return null;
  return <section className={`p-templates ${compact ? "p-templates--compact" : ""}`} aria-label="Templates">
    {!compact && <div className="p-heading"><h2>Start from a template</h2></div>}
    {compact && <div className="p-search"><Icon name="search" /><Field label="Search templates" placeholder="Search templates" value={query} onChange={event => setQuery(event.target.value)} type="search" /></div>}
    {categories.length > 1 && <div className="p-cluster" aria-label="Template categories">
      {["All", ...categories].map(item => <Button key={item} aria-pressed={category === item} variant={category === item ? "dark" : "neutral"} onClick={() => setCategory(item)}>{item}</Button>)}
    </div>}
    {resource.loading && <Spinner label="Loading templates" />}
    {resource.error && <div role="alert">{resource.error} <Button onClick={resource.reload}>Retry templates</Button></div>}
    {!compact && !resource.loading && !resource.error && visible.length === 0 && <p className="p-hint">No templates match your search.</p>}
    {compact && !resource.loading && !resource.error && visible.length === 0 && <EmptyState icon="template" title="No templates found" description={templates.length ? "Try another search or category." : "Start a blank project or import your own files."} />}
    {visible.length > 0 && <div className="p-template-grid">
      {visible.map(template => <button type="button" key={template.id} className="p-template" aria-label={`${compact ? "Select" : "Use"} template ${template.name}`} aria-pressed={compact ? selection === template.id : undefined}
        onClick={() => onChoose(template)}>
        <span className="p-template__preview" aria-hidden="true"><span className="p-template__paper"><span>{template.name}</span><span /><span /></span></span>
        <span className="p-template__text"><strong>{template.name}</strong><span>{template.description}</span><small>{[template.category, template.license, visibilityLabels[template.visibility]].filter(Boolean).join(" · ")}</small>
          {selection === template.id && <span className="p-template__selected"><Icon name="check" />Selected</span>}</span>
      </button>)}
    </div>}
  </section>;
}
