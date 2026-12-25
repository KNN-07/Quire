import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { CSSProperties, PointerEvent, ReactNode } from "react";
import { z } from "zod";
import { assertNever } from "@quire/contracts";
import type { Id } from "@quire/contracts";
import { Button, Modal } from "../../ui";
import type { EditorRoute, EditorSlots } from "./shared";
import "./workspace.css";

const SizesSchema = z.object({
  tree: z.number().min(180).max(480),
  assistant: z.number().min(280).max(640),
  review: z.number().min(280).max(640),
  split: z.number().min(25).max(75),
  stacked: z.number().min(25).max(75),
}).readonly();
type Sizes = z.infer<typeof SizesSchema>;
type ResizeTarget = keyof Sizes;
/** Side panels start wider where the window has room; a saved size always wins. */
function defaultSizes(width: number): Sizes {
  const pair = { split: 50, stacked: 50 };
  if (width >= 2400) return { tree: 300, assistant: 420, review: 440, ...pair };
  if (width >= 1800) return { tree: 236, assistant: 320, review: 400, ...pair };
  return { tree: 236, assistant: 320, review: 340, ...pair };
}
/** Side panels may take more of a wide window, but never squeeze the source and PDF pair on a small one. */
const panelMaximum = (target: "tree" | "side", width: number) => Math.round(target === "tree"
  ? Math.min(480, Math.max(280, width * .2)) : Math.min(640, Math.max(380, width * .25)));
function savedSizes(key: string | null): Sizes {
  const value = key ? localStorage.getItem(key) : null;
  const defaults = defaultSizes(innerWidth);
  if (!value) return defaults;
  try {
    const parsed = SizesSchema.safeParse(JSON.parse(value));
    return parsed.success ? parsed.data : defaults;
  } catch (cause) {
    if (cause instanceof SyntaxError) return defaults;
    throw cause;
  }
}
/** Which panes of the edit pair are visible; collapsing keeps the remembered size. */
export type EditorPanes = "both" | "authoring" | "secondary";
export type EditorAuthoringMode = "source" | "visual";
/** The pair edge the PDF is docked against; the authoring pane takes the opposite side. */
type Dock = "right" | "left" | "bottom" | "top";
const docks: readonly Dock[] = ["right", "bottom", "left", "top"];
const dockLabels = { right: "on the right", left: "on the left", bottom: "below", top: "above" } as const;
/** A drag that leaves either pane less than this share of the pair hides that pane. */
const snapPercent = 10;
function savedDock(key: string | null): Dock {
  const value = key ? localStorage.getItem(key) : null;
  return docks.find(dock => dock === value) ?? "right";
}
/** The PDF sits before the authoring pane when docked left or above. */
const leading = (dock: Dock) => dock === "left" || dock === "top";
function useBreakpoint(query: string): boolean {
  const media = useMemo(() => matchMedia(query), [query]);
  const subscribe = useCallback((listener: () => void) => {
    media.addEventListener("change", listener);
    return () => media.removeEventListener("change", listener);
  }, [media]);
  return useSyncExternalStore(subscribe, () => media.matches);
}
const subscribeResize = (listener: () => void) => {
  window.addEventListener("resize", listener);
  return () => window.removeEventListener("resize", listener);
};
type SeparatorProps = {
  readonly target: ResizeTarget;
  readonly value: number;
  readonly minimum: number;
  readonly maximum: number;
  readonly collapsed?: "authoring" | "secondary" | undefined;
  /** The pair edge a collapsed separator rests on. */
  readonly edge?: "start" | "end" | undefined;
  /** Arrow keys follow the screen when the authoring pane is the trailing one. */
  readonly reversed?: boolean | undefined;
  readonly onResize: (target: ResizeTarget, value: number) => void;
  readonly onPointerResize: (target: ResizeTarget, event: PointerEvent<HTMLDivElement>) => void;
};
function Separator(props: SeparatorProps) {
  const horizontal = props.target === "stacked";
  const label = props.target === "split" || horizontal ? "source and PDF" : props.target;
  return <div className={`qe-separator qe-separator--${props.target}`} role="separator" tabIndex={0}
    data-collapsed={props.collapsed} data-edge={props.edge}
    aria-label={`Resize ${label}`} title={props.collapsed ? `Drag to show ${props.collapsed === "authoring" ? "the editor" : "the PDF"}` : `Resize ${label}`}
    aria-orientation={horizontal ? "horizontal" : "vertical"}
    aria-valuemin={props.collapsed === "authoring" ? 0 : Math.round(props.minimum)} aria-valuemax={props.collapsed === "secondary" ? 100 : Math.round(props.maximum)} aria-valuenow={Math.round(props.value)}
    aria-valuetext={`${Math.round(props.value)} ${props.target === "split" || horizontal ? "percent" : "pixels"}`}
    onKeyDown={event => {
      let value;
      const step = props.reversed ? -2 : 2;
      switch (event.key) {
        case "ArrowLeft": case "ArrowUp": value = props.value - step; break;
        case "ArrowRight": case "ArrowDown": value = props.value + step; break;
        case "Home": value = props.minimum; break;
        case "End": value = props.maximum; break;
        default: return;
      }
      event.preventDefault();
      props.onResize(props.target, value);
    }}
    onPointerDown={event => {
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
    }}
    onPointerMove={event => {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) props.onPointerResize(props.target, event);
    }}
    onPointerUp={event => event.currentTarget.releasePointerCapture(event.pointerId)} />;
}
/** Drag the grip to any pair edge to dock the PDF there; arrow keys pick an edge, activation cycles. */
function DockGrip({ dock, area, onDock, onPreview }: {
  readonly dock: Dock;
  readonly area: () => HTMLElement | null;
  readonly onDock: (dock: Dock) => void;
  readonly onPreview: (dock: Dock | null) => void;
}) {
  const drag = useRef<{ readonly x: number; readonly y: number; moved: boolean; target: Dock } | null>(null);
  const next = docks[(docks.indexOf(dock) + 1) % docks.length] ?? "right";
  const finish = (commit: boolean) => {
    const current = drag.current;
    drag.current = null;
    onPreview(null);
    if (commit && current) onDock(current.moved ? current.target : next);
  };
  const keys: Readonly<Record<string, Dock>> = { ArrowRight: "right", ArrowLeft: "left", ArrowDown: "bottom", ArrowUp: "top" };
  return <button type="button" className="qe-dock-grip" aria-label={`Move PDF, now ${dockLabels[dock]}`}
    title="Drag to any edge to move the PDF, or use the arrow keys"
    onClick={event => { if (event.detail === 0) onDock(next); }}
    onKeyDown={event => {
      if (event.key === "Escape" && drag.current) { event.preventDefault(); finish(false); return; }
      const target = keys[event.key];
      if (target) { event.preventDefault(); onDock(target); }
    }}
    onPointerDown={event => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      // Focus lets Escape cancel the drag; preventDefault above would otherwise keep it elsewhere.
      event.currentTarget.focus();
      drag.current = { x: event.clientX, y: event.clientY, moved: false, target: dock };
    }}
    onPointerMove={event => {
      const current = drag.current;
      const node = area();
      if (!current || !node) return;
      if (!current.moved && Math.hypot(event.clientX - current.x, event.clientY - current.y) < 4) return;
      current.moved = true;
      // The nearest edge, relative to the pair's size, receives the PDF.
      const bounds = node.getBoundingClientRect();
      const distances: readonly (readonly [Dock, number])[] = [
        ["right", (bounds.right - event.clientX) / bounds.width], ["left", (event.clientX - bounds.left) / bounds.width],
        ["bottom", (bounds.bottom - event.clientY) / bounds.height], ["top", (event.clientY - bounds.top) / bounds.height],
      ];
      current.target = distances.reduce((best, entry) => entry[1] < best[1] ? entry : best)[0];
      onPreview(current.target);
    }}
    onPointerUp={event => { event.currentTarget.releasePointerCapture(event.pointerId); finish(true); }}
    onLostPointerCapture={() => { if (drag.current) finish(false); }}>
    <svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true">
      {[2, 6, 10].flatMap(along => [4, 8].map(across => dock === "top" || dock === "bottom"
        ? <circle key={`${along}-${across}`} cx={along} cy={across} r="1.1" />
        : <circle key={`${along}-${across}`} cx={across} cy={along} r="1.1" />))}
    </svg>
  </button>;
}
export type WorkspaceProps = {
  readonly slots: EditorSlots;
  readonly rail: ReactNode;
  /** The authoring producer currently mounted in `slots.source`. */
  readonly authoring: EditorAuthoringMode;
  readonly panes: EditorPanes;
  readonly onPanesChange: (panes: EditorPanes) => void;
  readonly paneRequest?: { readonly pane: "authoring" | "secondary" } | null;
  readonly page: EditorRoute["page"];
  readonly userId: Id | null;
  readonly toolsOpen: boolean;
  readonly onToolsOpenChange: (open: boolean) => void;
  readonly assistantOpen: boolean;
  /** Names the right side panel after the content it currently hosts. */
  readonly sideLabel?: string;
  readonly onAssistantOpenChange: (open: boolean) => void;
};
type WorkspaceStyle = CSSProperties & {
  readonly "--qe-tree": string;
  readonly "--qe-assistant": string;
  readonly "--qe-review": string;
  readonly "--qe-split": string;
  readonly "--qe-stacked": string;
};
/** Geometry only: producers retain their real controls and named scroll owners. */
export function EditorWorkspaceFrame(props: WorkspaceProps) {
  const { slots, page, panes, onPanesChange } = props;
  const compact = useBreakpoint("(max-width: 1023px)");
  const narrow = useBreakpoint("(max-width: 767px)");
  const assistantDrawer = useBreakpoint("(max-width: 1279px)");
  const windowWidth = useSyncExternalStore(subscribeResize, () => innerWidth);
  const key = props.userId ? `quire.editor.sizes.${props.userId}` : null;
  const dockKey = props.userId ? `quire.editor.dock.${props.userId}` : null;
  const [sizes, setSizes] = useState(() => savedSizes(key));
  const [dock, setDock] = useState(() => savedDock(dockKey));
  const [dockPreview, setDockPreview] = useState<Dock | null>(null);
  const [paneWidth, setPaneWidth] = useState(0);
  const [pane, setPane] = useState<"authoring" | "secondary">(panes === "secondary" ? "secondary" : "authoring");
  const pair = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => { setSizes(savedSizes(key)); }, [key]);
  useEffect(() => { setDock(savedDock(dockKey)); }, [dockKey]);
  const changeDock = (next: Dock) => {
    setDock(next);
    if (dockKey) localStorage.setItem(dockKey, next);
  };
  useEffect(() => {
    const node = pair.current;
    if (!node) return undefined;
    const observer = new ResizeObserver(entries => {
      const entry = entries[0];
      if (entry && entry.contentRect.width > 0) setPaneWidth(entry.contentRect.width);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    setPane(page === "edit" && panes === "secondary" || page === "review" || page === "logs" || page === "pdf-diff" ? "secondary" : "authoring");
  }, [panes, page]);
  useEffect(() => {
    if (props.paneRequest) setPane(props.paneRequest.pane);
  }, [props.paneRequest]);
  const limits = (target: ResizeTarget): readonly [number, number] => {
    switch (target) {
      case "tree": return [180, panelMaximum("tree", windowWidth)];
      case "assistant": case "review": return [280, panelMaximum("side", windowWidth)];
      case "stacked": return [25, 75];
      case "split": {
        const minimum = Math.max(25, Math.min(50, 340 / (paneWidth || 680) * 100));
        return [minimum, 100 - minimum];
      }
      default: return assertNever(target);
    }
  };
  const clamped = (target: ResizeTarget, value = sizes[target]) => {
    const [minimum, maximum] = limits(target);
    return Math.min(maximum, Math.max(minimum, value));
  };
  const pairTarget = (target: ResizeTarget) => page === "edit" && (target === "split" || target === "stacked");
  const resize = (target: ResizeTarget, value: number) => {
    if (pairTarget(target) && panes !== "both") onPanesChange("both");
    setSizes(current => {
      const next = { ...current, [target]: clamped(target, value) };
      if (key) localStorage.setItem(key, JSON.stringify(next));
      return next;
    });
  };
  /** Keys mirror dragging: one more step past a limit hides that pane, a step back out restores it. */
  const keyResize = (target: ResizeTarget, value: number) => {
    if (pairTarget(target)) {
      const [minimum, maximum] = limits(target);
      const current = clamped(target);
      if (panes === "secondary") { if (value > 0) onPanesChange("both"); return; }
      if (panes === "authoring") { if (value < 100) onPanesChange("both"); return; }
      if (value < minimum && current <= minimum) { onPanesChange("secondary"); return; }
      if (value > maximum && current >= maximum) { onPanesChange("authoring"); return; }
    }
    resize(target, value);
  };
  const pointerResize = (target: ResizeTarget, event: PointerEvent<HTMLDivElement>) => {
    const area = target === "tree" || target === "assistant" ? body.current : pair.current;
    if (!area) return;
    const bounds = area.getBoundingClientRect();
    let value;
    switch (target) {
      case "tree": value = event.clientX - bounds.left - 52; break;
      case "assistant": case "review": value = bounds.right - event.clientX; break;
      // Pair values are always the authoring share, measured from the authoring pane's side.
      case "split": value = (dock === "left" && page === "edit" ? bounds.right - event.clientX : event.clientX - bounds.left) / bounds.width * 100; break;
      case "stacked": value = (dock === "top" ? bounds.bottom - event.clientY : event.clientY - bounds.top) / bounds.height * 100; break;
      default: assertNever(target);
    }
    if (pairTarget(target)) {
      // Dragging past the snap line hides the smaller pane; its remembered size returns with it.
      const hidden = value <= snapPercent ? "secondary" : value >= 100 - snapPercent ? "authoring" : null;
      if (hidden) { if (panes !== hidden) onPanesChange(hidden); return; }
    }
    resize(target, value);
  };
  const separator = (target: ResizeTarget) => {
    const [minimum, maximum] = limits(target);
    let collapsed: "authoring" | "secondary" | undefined;
    if (pairTarget(target) && panes !== "both") collapsed = panes === "secondary" ? "authoring" : "secondary";
    let value = clamped(target);
    if (collapsed) value = collapsed === "authoring" ? 0 : 100;
    return <Separator target={target} value={value} minimum={minimum} maximum={maximum} collapsed={collapsed}
      edge={collapsed && hiddenSide} reversed={target === "assistant" || target === "review" || pairTarget(target) && leading(dock)}
      onResize={keyResize} onPointerResize={pointerResize} />;
  };
  const paired = page === "edit" || page === "review" || page === "logs" || page === "pdf-diff";
  const vertical = page === "edit" && (dock === "top" || dock === "bottom");
  // The side of the pair where the hidden pane was, for its collapsed edge and restore control.
  const hiddenSide = (panes === "secondary") === leading(dock) ? "end" : "start";
  const showSource = page !== "pdf-diff" && (narrow ? pane === "authoring" : page !== "edit" || panes !== "secondary");
  const showSecondary = narrow ? pane === "secondary" : page !== "edit" || panes !== "authoring";
  const secondaryLabel = page === "review" ? "Review" : page === "logs" ? "Logs" : "PDF";
  const authoringLabel = props.authoring === "visual" && page === "edit" ? "Visual" : "Source";
  const editPair = page === "edit" && !narrow;
  let content;
  switch (page) {
    case "edit": case "review": case "logs": case "pdf-diff": content = null; break;
    case "git": content = slots.git; break;
    case "history": content = slots.review; break;
    case "agent": content = slots.assistant; break;
    default: content = assertNever(page);
  }
  const style: WorkspaceStyle = {
    "--qe-tree": `${clamped("tree")}px`, "--qe-assistant": `${clamped("assistant")}px`,
    "--qe-review": `${clamped("review")}px`, "--qe-split": `${clamped("split")}%`, "--qe-stacked": `${sizes.stacked}%`,
  };
  const Main = page === "git" || page === "history" || page === "review" ? "div" : "main";
  return <div className="qe-workspace" style={style} data-page={page}>
    <div className="qe-header">{slots.header}</div>
    <div ref={body} className="qe-body" data-tools={page === "edit" && props.toolsOpen && !compact}
      data-assistant={page === "edit" && props.assistantOpen && !!slots.assistant && !assistantDrawer}>
      <nav className="qe-rail" aria-label="Editor panels">{props.rail}</nav>
      {page === "edit" && !compact && props.toolsOpen && <aside className="qe-tools" aria-label="Project tools">
        {slots.tools}{separator("tree")}
      </aside>}
      <Main className="qe-main" aria-label="Editor workspace">
        <div ref={pair} className="qe-panes" data-orientation={vertical ? "vertical" : "horizontal"} data-dock={editPair ? dock : undefined} data-page={page}
          data-source={showSource} data-secondary={showSecondary} hidden={!paired}>
          <section className="qe-authoring" aria-label={`${authoringLabel} workspace`} hidden={!showSource}>
            {slots.source}
          </section>
          {paired && (editPair || showSource && showSecondary) && separator(page === "review" ? "review" : vertical ? "stacked" : "split")}
          {editPair && panes === "both" &&
            <DockGrip dock={dock} area={() => pair.current} onDock={changeDock} onPreview={setDockPreview} />}
          {editPair && panes !== "both" && <Button size="small" className="qe-pane-restore" data-side={hiddenSide}
            onClick={() => onPanesChange("both")}>{panes === "authoring" ? "Show PDF" : authoringLabel === "Visual" ? "Show visual editor" : "Show code"}</Button>}
          <section className="qe-secondary" aria-label={`${secondaryLabel} workspace`} hidden={!showSecondary}>
            <div className="qe-pdf-owner" hidden={page === "review"}>{slots.pdf}</div>
            {page === "review" && slots.review}
          </section>
          {dockPreview && <div className="qe-dock-preview" data-dock={dockPreview} aria-hidden="true"><span>PDF</span></div>}
        </div>
        {!paired && <div className="qe-route">{content}</div>}
      </Main>
      {page === "edit" && !assistantDrawer && props.assistantOpen && slots.assistant &&
        <aside className="qe-assistant" aria-label={`${props.sideLabel ?? "Assistant"} workspace`}>{separator("assistant")}{slots.assistant}</aside>}
    </div>
    {narrow && paired && page !== "pdf-diff" && <nav className="qe-mobile-tabs" aria-label="Workspace panes">
      {page === "edit" && <Button variant="ghost" onClick={() => props.onToolsOpenChange(true)}>Files</Button>}
      <Button variant="ghost" aria-pressed={pane === "authoring"} onClick={() => setPane("authoring")}>{authoringLabel}</Button>
      <Button variant="ghost" aria-pressed={pane === "secondary"} onClick={() => setPane("secondary")}>{secondaryLabel}</Button>
      {page === "edit" && slots.assistant &&
        <Button variant="ghost" onClick={() => props.onAssistantOpenChange(true)}>Assistant</Button>}
    </nav>}
    <footer className="qe-status">{slots.status}</footer>
    {compact && page === "edit" && <Modal open={props.toolsOpen && !props.assistantOpen} title="Project tools"
      className="qe-drawer" onClose={() => props.onToolsOpenChange(false)}>{slots.tools}</Modal>}
    {assistantDrawer && page === "edit" && props.assistantOpen && slots.assistant && <Modal open title={props.sideLabel ?? "Assistant"}
      className="qe-drawer" onClose={() => props.onAssistantOpenChange(false)}>{slots.assistant}</Modal>}
  </div>;
}
