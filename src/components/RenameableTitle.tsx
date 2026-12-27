import { useState, type CSSProperties } from "react";

/** A pane's name: double-click to rename it in place. */
export function RenameableTitle({
  name,
  about,
  onRename,
}: {
  name: string;
  /** Where it is and what runs it, on hover above the rename hint. */
  about?: string;
  onRename: (name: string) => Promise<unknown>;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(name);
  if (!editing) {
    return (
      <h2 className="pane-name" style={{ "--name-ch": `${name.length}ch` } as CSSProperties} onDoubleClick={() => (setDraft(name), setEditing(true))} title={`${about ? `${name}\n${about}\n\n` : ""}Double-click to rename`}>
        {name}
      </h2>
    );
  }
  const commit = () => {
    setEditing(false);
    const next = draft.trim();
    if (next && next !== name) void onRename(next).catch((e) => console.warn(e));
  };
  return (
    <input
      className="pane-name-input"
      autoFocus
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") commit();
        if (e.key === "Escape") setEditing(false);
      }}
      aria-label="Session name"
    />
  );
}
