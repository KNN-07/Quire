import { useState } from "react";
import { assertNever, endpoints, resourceVersionTag, TagSchema } from "@quire/contracts";
import type { ProjectSummary, Tag } from "@quire/contracts";
import { Button, Field, Modal } from "../../ui";
import { errorMessage, mutationHeaders, ProjectsApiError, value } from "./api";
import type { ProjectsPageProps } from "./api";

export function ProjectActions({ project, tags, client, onClose, onChanged, navigate }: {
  readonly project: ProjectSummary;
  readonly tags: readonly Tag[];
  readonly client: ProjectsPageProps["client"];
  readonly onClose: () => void;
  readonly onChanged: () => void;
  readonly navigate: ProjectsPageProps["navigate"];
}) {
  const [name, setName] = useState(project.name);
  const [confirmation, setConfirmation] = useState("");
  const [selectedTags, setSelectedTags] = useState<readonly Tag[]>(tags.filter(tag => project.tagIds.includes(tag.id)));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const copyName = name.trim() === project.name ? `Copy of ${project.name}` : name.trim();
  async function act(action: "rename" | "copy" | "delete" | "leave" | "tags") {
    setBusy(true); setError("");
    try {
      const latest = project;
      switch (action) {
        case "rename":
          value(await client.call(endpoints.projectPatch, { params: { p: latest.id }, query: {}, body: { name, expectedVersion: latest.version }, headers: {} }));
          onChanged(); onClose(); return;
        case "copy": {
          const copy = value(await client.call(endpoints.projectCopy, { params: { p: latest.id }, query: {}, body: { name: copyName, expectedVersion: latest.version }, headers: mutationHeaders() }));
          onChanged(); navigate(`/projects/${copy.id}/edit`); return;
        }
        case "delete":
          value(await client.call(endpoints.projectDelete, { params: { p: latest.id }, query: {}, body: { confirmation, expectedVersion: latest.version }, headers: {} }));
          onChanged(); onClose(); return;
        case "leave": {
          const membership = value(await client.call(endpoints.projectMembership, { params: { p: latest.id }, query: {}, body: undefined, headers: {} }));
          value(await client.call(endpoints.projectLeave, { params: { p: latest.id }, query: {}, body: { expectedVersion: membership.version }, headers: {} }));
          onChanged(); onClose(); return;
        }
        case "tags":
          value(await client.call(endpoints.projectTags, { params: { p: latest.id }, query: {}, body: { tagIds: selectedTags.map(tag => tag.id), expectedVersion: latest.version }, headers: { "if-match": resourceVersionTag(latest.version) } }));
          onChanged(); onClose(); return;
        default: assertNever(action);
      }
    } catch (cause) {
      if (action === "leave" && cause instanceof ProjectsApiError && ["NOT_FOUND", "FORBIDDEN"].includes(cause.code)) {
        setError("You no longer have access to this project."); onChanged();
      } else if (action === "leave" && cause instanceof ProjectsApiError && cause.code === "STALE_VERSION") {
        setError("Your access to this project changed while leaving. Review it and try again.");
      } else setError(errorMessage(cause));
    }
    finally { setBusy(false); }
  }
  const canRename = project.role === "owner";
  return <Modal open title="Project actions" onClose={onClose}>
    <div className="p-stack p-actions-dialog">
      <fieldset className="p-section"><legend>{canRename ? "Rename or copy" : "Make a copy"}</legend>
        <Field label="Project title" value={name} onChange={event => setName(event.target.value)}
          hint={name.trim() === project.name ? `A copy will be named “${copyName}”.` : undefined} />
        <div className="p-dialog-actions">{canRename && <Button disabled={busy || !name.trim() || name === project.name} onClick={() => void act("rename")}>Rename</Button>}<Button disabled={busy || !name.trim()} onClick={() => void act("copy")}>Make a copy</Button></div>
      </fieldset>
      <fieldset className="p-section"><legend>Project tags</legend>
        {tags.length === 0 ? <p className="p-hint">Choose New tag under Project filters or in the sidebar to create a tag.</p>
          : <div className="p-tag-list">{tags.map(tag => <label className="p-check" key={tag.id}><input type="checkbox" checked={selectedTags.includes(tag)} onChange={event => setSelectedTags(previous => event.target.checked ? [...previous, tag] : previous.filter(item => item.id !== tag.id))} /><span className="p-tag-swatch" style={{ backgroundColor: tag.colorHex }} aria-hidden="true" />{tag.name}</label>)}</div>}
        {tags.length > 0 && <div className="p-dialog-actions"><Button disabled={busy} onClick={() => void act("tags")}>Replace tags</Button></div>}
      </fieldset>
      {project.role !== "owner" && <fieldset className="p-section"><legend>Leave project</legend><p className="p-hint">You will lose your membership in {project.name}.</p><div className="p-dialog-actions"><Button disabled={busy} onClick={() => void act("leave")}>Leave project</Button></div></fieldset>}
      {project.role === "owner" && <fieldset className="p-section"><legend>Delete project</legend>
        <Field label="Type the project title to permanently delete" hint={<>Enter <strong>{project.name}</strong> to confirm. You cannot undo this.</>} value={confirmation} onChange={event => setConfirmation(event.target.value)} />
        <div className="p-dialog-actions"><Button variant="danger" disabled={busy || confirmation !== project.name} onClick={() => void act("delete")}>Permanently delete</Button></div>
      </fieldset>}
      {error && <p role="alert">{error}</p>}
    </div>
  </Modal>;
}

export function TagDialog({ client, tag, onClose, onChanged }: {
  readonly client: ProjectsPageProps["client"];
  readonly tag?: Tag;
  readonly onClose: () => void;
  readonly onChanged: (removedId?: Tag["id"]) => void;
}) {
  const [name, setName] = useState(tag?.name ?? "");
  const [color, setColor] = useState(tag?.colorHex ?? "#2F4FD6");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const rgb = /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/i.exec(color.trim());
  const channels = rgb?.slice(1).map(Number);
  const parsed = TagSchema.unwrap().shape.colorHex.safeParse(channels && channels.every(channel => channel <= 255)
    ? `#${channels.map(channel => channel.toString(16).padStart(2, "0")).join("")}` : color.trim());
  async function save(remove = false) {
    setBusy(true); setError("");
    try {
      const colorHex = remove && tag ? tag.colorHex : parsed.data;
      if (!colorHex) { setError("Use a six-digit hex color or RGB values between 0 and 255."); return; }
      if (tag) {
        const latest = tag;
        if (remove) value(await client.call(endpoints.tagDelete, { params: { id: tag.id }, query: {}, body: { expectedVersion: latest.version }, headers: {} }));
        else value(await client.call(endpoints.tagPatch, { params: { id: tag.id }, query: {}, body: { name, colorHex, expectedVersion: latest.version }, headers: {} }));
      } else value(await client.call(endpoints.tagCreate, { params: {}, query: {}, body: { name, colorHex }, headers: mutationHeaders() }));
      onChanged(remove ? tag?.id : undefined); onClose();
    } catch (cause) { setError(errorMessage(cause)); }
    finally { setBusy(false); }
  }
  return <Modal open title={tag ? "Edit tag" : "New tag"} className="p-tag-dialog" onClose={onClose}>
    <form className="p-stack p-tag-form" onSubmit={event => { event.preventDefault(); void save(); }}>
      <Field label="Tag name" required value={name} onChange={event => setName(event.target.value)} />
      <div className="p-tag-color">
        <Field label="Tag color (HEX or RGB)" required value={color} onChange={event => { setColor(event.target.value); setError(""); }} />
        <input type="color" aria-label="Pick a tag color" value={parsed.data ?? "#2F4FD6"} onChange={event => { setColor(event.target.value); setError(""); }} />
      </div>
      {error && <p role="alert">{error}</p>}
      <div className="p-dialog-actions">
        {tag && <Button variant="danger" disabled={busy} onClick={() => void save(true)}>Delete tag</Button>}
        <Button variant="primary" type="submit" disabled={!name.trim()} busy={busy}>Save tag</Button>
      </div>
    </form>
  </Modal>;
}
