import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { endpoints } from "@quire/contracts";
import { Button, Icon } from "../../ui";
import { errorMessage, value } from "./api";
import type { ProjectsPageProps } from "./api";
import "./projects.css";

type AccountMenuProps = Pick<ProjectsPageProps, "client" | "navigate" | "onSessionChange"> & {
  readonly name: string | undefined;
  readonly email: string | undefined;
  readonly operator: boolean;
  readonly children: ReactNode;
};

const CLOSE_DELAY_MS = 150;

export function AccountMenu({ client, navigate, onSessionChange, name, email, operator, children }: AccountMenuProps) {
  const [mode, setMode] = useState<"closed" | "hover" | "first" | "last">("closed");
  const open = mode !== "closed";
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const cancelClose = () => { clearTimeout(closeTimer.current); };
  const show = () => { cancelClose(); setMode(current => current === "closed" ? "hover" : current); };
  const scheduleClose = () => {
    cancelClose();
    closeTimer.current = setTimeout(() => setMode(current => current === "hover" ? "closed" : current), CLOSE_DELAY_MS);
  };
  useEffect(() => cancelClose, []);

  useEffect(() => {
    if (!open) return undefined;
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setMode("closed");
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);

  const focusItem = (step: 1 | -1 | "first" | "last") => {
    const items = Array.from(root.current?.querySelectorAll<HTMLElement>("[role='menuitem']:not(:disabled)") ?? []);
    if (items.length === 0) return;
    const active = document.activeElement;
    const current = active instanceof HTMLElement ? items.indexOf(active) : -1;
    const next = step === "first" ? 0 : step === "last" ? items.length - 1
      : (current + step + items.length) % items.length;
    items[next]?.focus();
  };

  useEffect(() => {
    if (mode === "first" || mode === "last") focusItem(mode);
  }, [mode]);

  const signOut = async () => {
    setBusy(true); setError("");
    try {
      value(await client.call(endpoints.authLogout, { params: {}, query: {}, body: {} }));
      await onSessionChange();
      navigate("/sign-in");
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  };

  return <div ref={root} className="p-account-menu" onPointerEnter={event => { if (event.pointerType === "mouse") show(); }}
    onPointerLeave={event => { if (event.pointerType === "mouse") scheduleClose(); }}
    onKeyDown={event => {
      if (event.key === "Escape" && open) { event.preventDefault(); setMode("closed"); trigger.current?.focus(); }
      else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const down = event.key === "ArrowDown";
        if (event.target === trigger.current) setMode(down ? "first" : "last");
        else focusItem(down ? 1 : -1);
      }
      else if (open && (event.key === "Home" || event.key === "End")) { event.preventDefault(); focusItem(event.key === "Home" ? "first" : "last"); }
    }}
    onBlur={event => { if (!(event.relatedTarget instanceof Node && root.current?.contains(event.relatedTarget))) setMode("closed"); }}>
    <Button ref={trigger} variant="ghost" className="p-account" aria-label="Account settings" title={name}
      aria-haspopup="menu" aria-expanded={open} onClick={() => setMode(current => current === "closed" || current === "hover" ? "first" : "closed")}>
      {children}
    </Button>
    {open && <div className="p-account-pop">
      <div className="p-account-panel" role="menu" aria-label="Account">
        {(name || email) && <div className="p-account-identity">
          {name && <strong>{name}</strong>}
          {email && <span>{email}</span>}
        </div>}
        <button type="button" role="menuitem" tabIndex={-1} className="p-account-item" onClick={() => { setMode("closed"); navigate("/settings/profile"); }}>
          <Icon name="settings" size={16} />Settings
        </button>
        {operator && <button type="button" role="menuitem" tabIndex={-1} className="p-account-item" onClick={() => { setMode("closed"); navigate("/admin"); }}>
          <Icon name="server" size={16} />Server administration
        </button>}
        <button type="button" role="menuitem" tabIndex={-1} className="p-account-item" disabled={busy} onClick={() => { void signOut(); }}>
          <Icon name="logout" size={16} />{busy ? "Logging out…" : "Log out"}
        </button>
        {error && <p className="p-account-error" role="alert">{error}</p>}
      </div>
    </div>}
  </div>;
}
