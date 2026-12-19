// The bar over the list while several tasks are picked (SessionRow's Picks).
import { useState } from "react";
import type { Agent } from "../nebula/types";
import { ThreadTagsDialog } from "./Organize";
import { setArchived } from "./RowMenu";

/** What can be done to the picked tasks, and how many there are. */
export function PickBar({ agents, onClear }: { agents: Agent[]; onClear: () => void }) {
  const live = agents.filter((a) => !a.archived);
  const gone = agents.filter((a) => a.archived);
  const [busy, setBusy] = useState(false);
  const [tagging, setTagging] = useState(false);
  const run = (which: Agent[], archived: boolean) => {
    setBusy(true);
    void setArchived(which, archived).then(() => {
      setBusy(false);
      onClear();
    });
  };
  return (
    <div className="pick-bar" role="toolbar" aria-label="Selected tasks">
      <span className="pick-count">{agents.length} selected</span>
      {live.length > 0 && (
        <button className="btn btn-sm" disabled={busy} onClick={() => run(live, true)}>
          Archive{gone.length ? ` ${live.length}` : ""}
        </button>
      )}
      {gone.length > 0 && (
        <button className="btn btn-sm" disabled={busy} onClick={() => run(gone, false)}>
          Unarchive{live.length ? ` ${gone.length}` : ""}
        </button>
      )}
      <button className="btn btn-sm" onClick={() => setTagging(true)} title="Tag or untag them all at once">
        Tags…
      </button>
      <button className="btn btn-sm" onClick={onClear} title="Clear selection (Esc)">
        Clear
      </button>
      {tagging && <ThreadTagsDialog agents={agents} onClose={() => setTagging(false)} />}
    </div>
  );
}
