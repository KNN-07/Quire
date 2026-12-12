import { useEffect, useId, useState } from "react";
import type { ReactNode } from "react";
import type { z } from "zod";
import { EngineSchema } from "@quire/contracts";
import type { Project, endpoints } from "@quire/contracts";
import { Button, Field, Icon } from "../../ui";

type Admission = z.output<typeof endpoints.environmentsAdmission.output>[number];
const engineLabels = { pdflatex: "pdfLaTeX", latex: "LaTeX", xelatex: "XeLaTeX", lualatex: "LuaLaTeX", plain: "Plain TeX" } as const;

/** A checkbox presented as a card: a title that names the control and a quieter description. */
export function OptionCheck({ label, description, ...input }: {
  readonly label: string; readonly description: ReactNode;
  readonly checked: boolean; readonly disabled?: boolean;
  readonly onChange: (checked: boolean) => void;
}) {
  const id = useId();
  return <label className="p-option">
    <input type="checkbox" aria-label={label} aria-describedby={`${id}-description`} checked={input.checked}
      disabled={input.disabled} onChange={event => input.onChange(event.target.checked)} />
    <span className="p-option__text"><span className="p-option__title">{label}</span>
      <span className="p-option__description" id={`${id}-description`}>{description}</span></span>
  </label>;
}

/** Compiler choices summarized in one line, expanded on request or when they need attention. */
export function CreationSettings(props: {
  readonly blank: boolean; readonly disabled: boolean; readonly loading: boolean;
  readonly engine: Project["settings"]["engine"] | undefined;
  readonly environmentId: string | undefined;
  readonly compatible: readonly Admission[]; readonly selected: Admission | undefined;
  readonly mainPath: string; readonly mainHint: string;
  readonly onEngine: (engine: Project["settings"]["engine"]) => void;
  readonly onEnvironment: (id: string) => void; readonly onMainPath: (path: string) => void;
}) {
  const { engine, selected } = props;
  const id = useId();
  const attention = !selected && !props.loading && Boolean(engine);
  const [expanded, setExpanded] = useState(false);
  useEffect(() => { if (attention) setExpanded(true); }, [attention]);
  const engineLabel = engine ? engineLabels[engine] : "Compiler";
  const title = selected ? `${engineLabel} · ${selected.environment.label}`
    : props.loading ? "Checking compiler environments…"
      : engine ? `${engineLabel} is unavailable` : "Compiler";
  const main = props.blank ? "main.tex" : props.mainPath.trim() || props.mainHint;
  return <section className="p-compile" aria-labelledby={`${id}-title`} aria-busy={props.loading}
    data-tone={attention ? "warning" : undefined}>
    <div className="p-compile__summary">
      <span className="p-compile__icon" aria-hidden="true"><Icon name={attention ? "warning" : "code"} /></span>
      <span className="p-compile__text"><span className="p-compile__title" id={`${id}-title`}>{title}</span>
        <span className="p-compile__meta">Main document: {main}</span></span>
      {selected && <span className="p-compile__status">Ready</span>}
      {props.loading && <span className="q-spinner" aria-hidden="true" />}
      <Button size="small" className="p-compile__toggle" aria-expanded={expanded} aria-controls={`${id}-details`}
        onClick={() => setExpanded(open => !open)}>{expanded ? "Done" : "Change"}</Button>
    </div>
    <fieldset className="p-compile__details" id={`${id}-details`} hidden={!expanded} disabled={props.disabled}>
      <legend className="q-sr-only">Compiler settings</legend>
      {attention && engine && <div className="p-compile__help" role="alert">
        {props.blank && engine === "plain"
          ? "Blank projects use LaTeX. Choose a LaTeX compiler or import a Plain TeX project."
          : props.compatible.length > 0
            ? "No server is ready to run this compiler. Choose another compiler or ask your administrator to check the TeX installation."
            : "Choose another compiler or ask your administrator to install a compatible TeX version."}
      </div>}
      <div className="p-form-grid">
        <label className="p-field">Compiler<select aria-label="Compiler" value={engine ?? ""}
          onChange={event => props.onEngine(EngineSchema.parse(event.target.value))}>
          {!engine && <option value="">Loading saved compiler</option>}
          <option value="pdflatex">pdfLaTeX</option><option value="latex">LaTeX</option>
          <option value="xelatex">XeLaTeX</option><option value="lualatex">LuaLaTeX</option>
          {!props.blank && <option value="plain">Plain TeX</option>}
          {props.blank && engine === "plain" && <option value="plain" disabled>Plain TeX (requires imported plain source)</option>}
        </select></label>
        <label className="p-field">TeX Live version<select aria-label="TeX Live version" value={props.environmentId ?? ""}
          onChange={event => props.onEnvironment(event.target.value)}>
          {!props.compatible.some(item => item.environment.id === props.environmentId) &&
            <option value={props.environmentId ?? ""}>{props.loading ? "Checking environments" : "Unavailable"}</option>}
          {props.compatible.map(item => <option key={item.environment.id} value={item.environment.id} disabled={!item.selectable}>
            {item.environment.label}{!item.selectable ? item.probe !== "ready" ? " (toolchain unavailable)" : " (signed admission required)" : ""}
          </option>)}
        </select></label>
        {!props.blank && <Field label="Main document" aria-label="Main document path (optional)" value={props.mainPath}
          placeholder="main.tex" hint="Leave blank to detect it."
          onChange={event => props.onMainPath(event.target.value)} />}
      </div>
    </fieldset>
  </section>;
}
