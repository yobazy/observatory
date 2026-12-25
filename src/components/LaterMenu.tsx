// Later on a Decisions card: when it should come back, as a menu under its
// button, with a time of your own at the end.
import { useRef, useState, type RefObject } from "react";
import { backWhen, laterChoices, untilMs, wallClock } from "../nebula/laterTimes";
import { useEscape } from "./Dialogs";
import { ContextMenu } from "./Menu";
import { Scrim } from "./Scrim";

export function LaterMenu({ button, name, onLater }: { button: RefObject<HTMLButtonElement | null>; name: string; onLater: (until: string) => void }) {
  const [at, setAt] = useState<DOMRect | null>(null);
  const [own, setOwn] = useState(false);
  return (
    <>
      <button
        ref={button}
        className="btn btn-sm inbox-later-btn"
        aria-haspopup="menu"
        aria-expanded={!!at}
        aria-label={`Later for ${name}`}
        onClick={(e) => {
          const el = e.currentTarget;
          // By its key, with the card scrolled: into sight first, as a scroll closes the menu.
          el.scrollIntoView({ block: "nearest" });
          requestAnimationFrame(() => requestAnimationFrame(() => setAt(el.getBoundingClientRect())));
        }}
        title="Put this off until a time you pick (l). What you've picked and written stays"
      >
        Later
        <svg width="8" height="8" viewBox="0 0 8 8" aria-hidden>
          <path d="M1.5 3 4 5.5 6.5 3" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {at && (
        <ContextMenu
          label="Bring it back"
          x={at.left}
          y={at.bottom + 4}
          anchor={button.current}
          onClose={() => setAt(null)}
          items={[...laterChoices(new Date()).map((c) => ({ label: c.label, run: () => onLater(c.until) })), { label: "Pick a time…", separated: true, run: () => setOwn(true) }]}
        />
      )}
      {own && <OwnTime name={name} onClose={() => setOwn(false)} onPick={(until) => (setOwn(false), onLater(until))} />}
    </>
  );
}

function OwnTime({ name, onClose, onPick }: { name: string; onClose: () => void; onPick: (until: string) => void }) {
  const now = new Date();
  const [day, setDay] = useState(() => wallClock(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)).slice(0, 10));
  const [time, setTime] = useState("09:00");
  const first = useRef<HTMLInputElement>(null);
  const until = day && time ? `${day}T${time}` : "";
  const ok = !!until && untilMs(until) > now.getTime();
  useEscape(onClose, false);
  return (
    <Scrim returnFocus onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form
        className="dialog dialog-narrow later-own"
        role="dialog"
        aria-modal="true"
        aria-labelledby="later-own-title"
        onSubmit={(e) => {
          e.preventDefault();
          if (ok) onPick(until);
        }}
      >
        <h2 id="later-own-title">Bring it back</h2>
        <div className="later-own-when">
          <input ref={first} autoFocus type="date" value={day} min={wallClock(now).slice(0, 10)} onChange={(e) => setDay(e.target.value)} aria-label="Day" />
          <input type="time" value={time} onChange={(e) => setTime(e.target.value)} aria-label="Time" />
        </div>
        <p className="dialog-note" role="status">
          {ok ? `${name} is back ${backWhen(until, now)}.` : until ? "That time has passed." : "Pick a day and a time."}
        </p>
        <footer className="dialog-foot">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={!ok}>
            Put it off
          </button>
        </footer>
      </form>
    </Scrim>
  );
}
