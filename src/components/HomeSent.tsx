// What's been sent from Home (homeOut.ts), newest first, until you put it away.
import { homeOut, useHomeOut, type HomeHow } from "../nebula/homeDesk";
import type { Out } from "../nebula/homeOut";
import { openThread } from "../nebula/miniBoardBridge";

export function HomeSent({ onUndo }: { onUndo: (id: string) => void }) {
  const out = useHomeOut();
  if (!out.length) return null;
  return (
    <ul className="home-sent" aria-label="Sent from here" aria-live="polite">
      {out.map((o) => (
        <SentRow key={o.id} o={o} onUndo={() => onUndo(o.id)} />
      ))}
    </ul>
  );
}

const FIRST_LINE = /^.*$/m;

function SentRow({ o, onUndo }: { o: Out<HomeHow>; onUndo: () => void }) {
  const on = o.how.how.machine ? ` on ${o.how.how.machine}` : "";
  const words = {
    held: `Starting in ${o.where}${on}…`,
    starting: `Starting in ${o.where}${on}…`,
    started: o.thread ? `Started in ${o.where}${on}` : (o.note ?? ""),
    failed: `Couldn't start it in ${o.where}${on}: ${o.note}`,
  }[o.state];
  return (
    <li className={`home-out is-${o.state}`}>
      <span className="home-out-text">
        <span>{FIRST_LINE.exec(o.text.trim())?.[0]}</span>
        <small>{words}</small>
      </span>
      {o.state === "held" && (
        <>
          <button type="button" className="btn btn-sm" onClick={onUndo}>
            Undo
          </button>
          <button type="button" className="link-btn" onClick={() => void homeOut.go(o.id)}>
            Start now
          </button>
        </>
      )}
      {o.state === "failed" && (
        <>
          {/* One with no answer may have started all the same: again could make two. */}
          {!o.maybe && (
            <button type="button" className="btn btn-sm" onClick={() => void homeOut.again(o.id)}>
              Try again
            </button>
          )}
          <button type="button" className="btn btn-sm" onClick={onUndo}>
            Edit
          </button>
        </>
      )}
      {o.state === "started" && o.thread && (
        <button type="button" className="btn btn-sm" onClick={() => openThread(o.thread!)}>
          Open
        </button>
      )}
      {o.state === "started" && (
        <button type="button" className="icon-btn" onClick={() => homeOut.dismiss(o.id)} aria-label="Put away" title="Put away">
          ×
        </button>
      )}
    </li>
  );
}
