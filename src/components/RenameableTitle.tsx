import { useState } from "react";

/** A pane's name: double-click to rename it in place. */
export function RenameableTitle({
  name,
  onRename,
}: {
  name: string;
  onRename: (name: string) => Promise<unknown>;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(name);
  if (!editing) {
    return (
      <h2 className="pane-name" onDoubleClick={() => (setDraft(name), setEditing(true))} title="Double-click to rename">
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
