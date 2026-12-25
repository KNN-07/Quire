import type { ReactNode } from "react";
import { EditorApiError } from "../shared";

export function errorMessage(error: unknown): string {
  if (error instanceof EditorApiError) return error.message;
  if (error instanceof DOMException) return error.message;
  if (error instanceof Error) return error.message;
  return "The request failed.";
}

export function PanelMessage({ tone = "neutral", children }: {
  readonly tone?: "neutral" | "error" | "success";
  readonly children: ReactNode;
}) {
  return <p className={`quire-review__message quire-review__message--${tone}`}
    role={tone === "error" ? "alert" : "status"}>{children}</p>;
}

export function initials(name: string): string {
  return name.split(/\s+/u).filter(Boolean).slice(0, 2)
    .map(part => part.slice(0, 1).toUpperCase()).join("") || "?";
}

const avatarTones = ["blue", "amber", "teal", "rose"] as const;

/** A stable avatar tint per person, so the same collaborator keeps one color everywhere. */
export function avatarTone(key: string): (typeof avatarTones)[number] {
  let hash = 0;
  for (const char of key) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return avatarTones[hash % avatarTones.length] ?? "blue";
}

export function localTime(instant: string): string {
  return new Intl.DateTimeFormat(undefined, {
    month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
  }).format(new Date(instant));
}

export const reviewRoles = ["editor", "reviewer", "viewer"] as const;

/** Display name for a role value; the value itself stays lowercase in requests. */
export function roleName(role: string): string {
  return role.slice(0, 1).toUpperCase() + role.slice(1);
}
