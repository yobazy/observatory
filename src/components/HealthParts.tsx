// Session health in the desktop app (S85): the context ring on the thread's
// band (and on a row from 80% used), and the "Context compacted while idle"
// divider over the recap a compaction wrote. (The auto-continue at a usage
// limit is on the Read view's limit card, reader/LimitCard.tsx.) The words
// and levels come from sessionHealth.ts, shared with the phone; the data
// from healthLoad.ts.
import type { ReactNode } from "react";
import { useThreadHealth } from "../nebula/healthLoad";
import {
  compactionLine,
  contextDetail,
  contextLabel,
  contextLevel,
  recapOf,
  showOnRow,
  usedPercent,
  type ThreadContext,
} from "../nebula/sessionHealth.ts";
import type { Entry } from "../nebula/transcript";
import { compactionSizes, type TCompaction } from "../nebula/contextGauge";
import { Fold } from "./ReaderFold";
import "../health.css";

/** A ring filled as far as the context is used, coloured from 80%. */
function Ring({ c, size = 14 }: { c: ThreadContext; size?: number }) {
  const r = size / 2 - 1.5;
  const len = 2 * Math.PI * r;
  return (
    <svg className="ctx-ring" width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden>
      <circle cx={size / 2} cy={size / 2} r={r} className="ctx-ring-track" />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        className="ctx-ring-fill"
        strokeDasharray={`${(len * usedPercent(c)) / 100} ${len}`}
        transform={`rotate(-90 ${size / 2} ${size / 2})`}
      />
    </svg>
  );
}

/** The thread band's meter: the ring and "62% left". */
export function ContextMeter({ agent }: { agent: string }) {
  const c = useThreadHealth(agent)?.context;
  if (!c) return null;
  return (
    <span className={`ctx-meter is-${contextLevel(c)}`} title={`${contextLabel(c)} · ${contextDetail(c)}`} role="img" aria-label={contextLabel(c)}>
      <Ring c={c} />
      <span className="ctx-meter-text">{100 - usedPercent(c)}% left</span>
    </span>
  );
}

/** A row's mark, only once the context is 80% used. */
export function RowMeter({ agent }: { agent: string }) {
  const c = useThreadHealth(agent)?.context;
  if (!showOnRow(c)) return null;
  return (
    <span className={`ctx-meter is-row is-${contextLevel(c)}`} title={`${contextLabel(c)} · ${contextDetail(c)}`}>
      <Ring c={c} size={12} />
      <span className="sr-only">, {contextLabel(c)}</span>
    </span>
  );
}

/** The CLI's recap from compacting the conversation (`children`), folded
 *  until you open it, with how big the context was before and after
 *  (`compaction`, from the log); under the divider when it was an idle
 *  compaction. */
export function Compacted({ entry, agent, compaction, children }: { entry: Entry; agent?: string; compaction?: TCompaction | null; children: ReactNode }) {
  const idle = useThreadHealth(agent)?.compactions.find((c) => recapOf(c, entry));
  const sizes = compaction ? compactionSizes(compaction) : null;
  return (
    <>
      {idle && (
        <div className="ctx-divider" role="separator" title={`Compacted ${new Date(idle.at).toLocaleString()}, before its prompt cache ran out`}>
          <span>{compactionLine(idle)}</span>
        </div>
      )}
      <Fold
        line={
          <>
            Earlier conversation summarized
            {sizes && <span className="rd-compact-sizes"> · {sizes}</span>}
          </>
        }
      >
        {children}
      </Fold>
    </>
  );
}
