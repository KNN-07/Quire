import type { ReactNode } from "react";

/** One settings card row: what it controls beside its controls, stacked when space is short. */
export function SettingsRow({ title, titleId, description, children }: {
  readonly title: ReactNode; readonly titleId?: string;
  readonly description?: ReactNode; readonly children: ReactNode;
}) {
  return <div className="admin-split">
    <div className="admin-split__intro"><h2 id={titleId}>{title}</h2>{description}</div>
    <div className="admin-split__content">{children}</div>
  </div>;
}
