// What a thread made, shown small under its row (S127), in the task list and
// a little smaller in the river sidebar (`compact`): its
// newest pictures from the Made index (madeStore.ts), on a tree line from
// the row. A click opens them in the preview, that one in front. Off in
// Settings › Sessions › Thread rows.
import { useState } from "react";
import { openPreview, previewUrl } from "../nebula/preview";
import { useMadeFor } from "../nebula/madeStore";
import { useStore } from "../nebula/store";
import type { Agent } from "../nebula/types";
import { useShowable } from "./ReaderAttach";
import "../rowMade.css";

export function RowMade({ agent, compact }: { agent: Agent; compact?: boolean }) {
  const on = useStore((s) => s.prefs.madeUnderRows !== false);
  const paths = useMadeFor(agent.id).map((m) => m.path);
  // Only the ones still there; the preview serves a file once it's described.
  const showable = useShowable(on ? paths : []);
  // One that won't draw (gone since, or not a picture after all) drops out.
  const [broken, setBroken] = useState<string[]>([]);
  const ready = showable.filter((p) => !broken.includes(p));
  if (!on || !ready.length) return null;
  return (
    <div className={`row-made${compact ? " is-compact" : ""}`} aria-label={`What ${agent.name} made`}>
      {ready.map((p) => (
        <button key={p} className="row-made-pic" title={`Open ${p}`} onClick={() => void openPreview(ready, agent.id, p)}>
          <img src={previewUrl(p)} alt="" loading="lazy" onError={() => setBroken((b) => [...b, p])} />
        </button>
      ))}
    </div>
  );
}
