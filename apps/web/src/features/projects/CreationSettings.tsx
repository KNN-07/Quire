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
  const title = selected ? `Compiles with ${engineLabel} · ${selected.environment.label}`
    : props.loading ? "Checking compiler environments…"
      : engine ? `${engineLabel} is not ready on this server` : "Compiler";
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
      {attention && engine && <div className="p-callout" data-tone="warning" role="alert">
        <Icon name="warning" />
        {props.blank && engine === "plain"
          ? <div><strong>Plain TeX cannot start a blank project</strong>
            <p>Your saved compiler is Plain TeX, but blank and example projects contain LaTeX source. Choose a LaTeX compiler or import a plain TeX project.</p></div>
          : <div><strong>No executable environment for {engineLabels[engine]}</strong>
            <p>{props.compatible.length > 0
              ? "Compatible environments exist but none has passed toolchain probes and signed worker admission."
              : "This installation has no environment that supports this compiler."} Ask an operator to review its toolchain and worker admission, or choose another compiler.</p></div>}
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
            <option value={props.environmentId ?? ""}>{props.loading ? "Checking environments" : "No compatible environment"}</option>}
          {props.compatible.map(item => <option key={item.environment.id} value={item.environment.id} disabled={!item.selectable}>
            {item.environment.label}{!item.selectable ? item.probe !== "ready" ? " (toolchain unavailable)" : " (signed admission required)" : ""}
          </option>)}
        </select></label>
        {!props.blank && <Field label="Main document path (optional)" value={props.mainPath}
          placeholder="main.tex" hint="Leave empty to detect it."
          onChange={event => props.onMainPath(event.target.value)} />}
      </div>
      {selected && <p className="p-env-status" data-tone="ok"><Icon name="check" />{selected.execution.state === "admitted"
        ? "Toolchain probes passed. Signed execution admitted."
        : "Toolchain probes passed. This deployment is not controlled by signed installation admission."}</p>}
      <p className="p-hint">You can change these later in project settings.</p>
    </fieldset>
  </section>;
}
