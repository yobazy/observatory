// A message's hover toolbar in the Read view (S120), on yours and on replies
// alike: five marks to set on it, Reply (it's quoted in the reply box),
// Copy, and ⋯ for Remind me, Save as note, Point at this and a link to the
// thread. Marks sit under the message as chips (reactions.ts); a reminder
// shows at the top of the thread until it comes due (reminders.ts).
import { usePins } from "../FluidPins";
import { useState, useSyncExternalStore } from "react";
import type { Entry } from "../../nebula/transcript";
import { MARKS, MARK_TITLE, marksOn, marksVersion, onMarks, toggleMark, type Mark } from "../../nebula/reactions";
import { REMIND_CHOICES, clearReminder, dueAt, onReminders, reminderFor, remindersVersion, setReminder, whenLabel, type RemindChoice } from "../../nebula/reminders";
import { flagFollowUp, showsFlag } from "../../nebula/organize";
import { threadLink } from "../../nebula/handoff";
import { flash, getState } from "../../nebula/store";
import { ContextMenu, type MenuItem } from "../Menu";
import { Stamp } from "../ReaderTime";
import { copy } from "./Md";
import "./hoverTools.css";

function useMarks(agentId: string, n: number): Mark[] {
  useSyncExternalStore(onMarks, marksVersion);
  return marksOn(agentId, n);
}

/** Set or clear a mark; ❓ also puts the thread in Follow up. */
function mark(agentId: string, n: number, m: Mark) {
  const s = getState();
  if (!toggleMark(agentId, n, m) || m !== "❓" || (s.agents[agentId] && showsFlag(s, s.agents[agentId]))) return;
  void flagFollowUp(agentId).then((ok) => ok && flash("Added it to Follow up", 2000));
}

/** The test hook: dev builds offer a reminder a minute out, to see one come due. */
const CHOICES: { choice: RemindChoice; label: string }[] = import.meta.env.DEV
  ? [...REMIND_CHOICES, { choice: "minute", label: "In 1 minute (test)" }]
  : REMIND_CHOICES;

function remind(agentId: string, choice: RemindChoice) {
  const at = dueAt(choice, new Date());
  setReminder(agentId, at);
  flash(`Reminder set for ${whenLabel(at, new Date())}`, 3000);
}

export function MessageTools(p: {
  entry: Entry;
  agentId: string;
  /** Your message: the toolbar sits at its top left, not its top right. */
  mine?: boolean;
  /** The time, at the toolbar's left: a reply's. */
  stamp?: boolean;
  onReply: () => void;
  onSaveNote: () => void;
  notesFolder?: string;
  /** Point at this, where it's offered, and whether a capture is under way. */
  onPoint?: () => void;
  pointing?: boolean;
  pointBusy?: boolean;
}) {
  const { entry: e, agentId } = p;
  const pins = usePins();
  const marks = useMarks(agentId, e.n);
  const [menu, setMenu] = useState<{ x: number; y: number; remind?: boolean } | null>(null);
  const more: MenuItem[] = [
    // Picked, the menu closes and Remind me's opens in its place.
    { label: "Remind me ›", run: () => menu && setMenu({ ...menu, remind: true }) },
    ...(pins && e.text.trim() ? [{ label: "Hold as idea", run: () => pins.current?.(e, true) }] : []),
    ...(pins && !p.mine ? [{ label: "Keep beside chat", run: () => pins.current?.(e) }] : []),
    { label: "Save as note", run: p.onSaveNote, separated: true },
    ...(p.onPoint && !p.pointBusy ? [{ label: "Point at this", run: p.onPoint }] : []),
    { label: "Copy link to thread", run: () => copy(threadLink(agentId), "the link to this thread"), separated: true },
  ];
  const remindMenu: MenuItem[] = CHOICES.map((c) => ({ label: c.label, run: () => remind(agentId, c.choice) }));
  return (
    <div className={`rd-tools rd-hover${p.mine ? " is-mine" : ""}${menu || p.pointing ? " is-open" : ""}`}>
      {p.stamp && <Stamp at={e.at} />}
      <span className="rd-bar" role="toolbar" aria-label={p.mine ? "Your message" : "This reply"}>
        <span className="rd-react">
          {MARKS.map((m) => (
            <button key={m} className={`rd-mark-btn${marks.includes(m) ? " is-on" : ""}`} aria-pressed={marks.includes(m)} title={MARK_TITLE[m]} onClick={() => mark(agentId, e.n, m)}>
              {m}
            </button>
          ))}
        </span>
        <button className="rd-point" onClick={p.onReply} title="Quote it in the reply box, to say something about it">
          Reply
        </button>
        <button
          className="rd-point"
          onClick={() => copy(e.text, p.mine ? "your message" : "the reply")}
          title={`Copy this ${p.mine ? "message" : "reply as Markdown"}. To copy part of it, select that part and press ⌘C`}
        >
          Copy
        </button>
        <button
          className="rd-point rd-more"
          aria-label="More"
          aria-haspopup="menu"
          aria-expanded={!!menu}
          title={p.notesFolder ? `Remind me, Save as note (in ${p.notesFolder}), Copy link to thread` : "Remind me, Save as note, Copy link to thread"}
          onClick={(ev) => {
            const r = ev.currentTarget.getBoundingClientRect();
            setMenu({ x: p.mine ? r.left : r.right - 200, y: r.bottom + 4 });
          }}
        >
          {p.pointing ? "Capturing…" : "⋯"}
        </button>
      </span>
      {menu && <ContextMenu items={menu.remind ? remindMenu : more} x={menu.x} y={menu.y} label={menu.remind ? "Remind me" : "More"} onClose={() => setMenu(null)} />}
    </div>
  );
}

/** The marks set on a message, as chips under it; a click takes one off. */
export function MarkChips({ agentId, n, mine }: { agentId: string; n: number; mine?: boolean }) {
  const marks = useMarks(agentId, n);
  if (!marks.length) return null;
  return (
    <div className={`rd-marks${mine ? " is-mine" : ""}`}>
      {marks.map((m) => (
        <button key={m} className="rd-mark" title={`${MARK_TITLE[m]}. Click to take it off`} aria-label={`Take off ${m}`} onClick={() => toggleMark(agentId, n, m)}>
          {m}
        </button>
      ))}
    </div>
  );
}

/** "Reminder · Tomorrow 9:00 AM ×" at the top of the thread, until it's due. */
export function ReminderLine({ agentId }: { agentId: string }) {
  useSyncExternalStore(onReminders, remindersVersion);
  const at = reminderFor(agentId);
  if (at === null) return null;
  return (
    <p className="rd-reminder" role="status">
      <span>Reminder · {whenLabel(at, new Date())}</span>
      <button className="link-btn link-quiet" onClick={() => clearReminder(agentId)} aria-label="Cancel the reminder" title="Cancel the reminder">
        ×
      </button>
    </p>
  );
}

/** "Reply about this" over text selected in a reply: quoted, and the
 *  selection let go. */
export function AboutSelection(p: { at: { entry: number; text: string; x: number; y: number }; onQuote: (entry: number, text: string) => void; onKeep: (entry: number, text: string) => void; onDone: () => void }) {
  function apply(action: typeof p.onQuote) {
    action(p.at.entry, p.at.text);
    p.onDone();
    window.getSelection()?.removeAllRanges();
  }
  return (
    <div className="rd-about" style={{ left: p.at.x, top: p.at.y }} onMouseDown={e => e.preventDefault()}>
      <button onClick={() => apply(p.onQuote)}>Reply about this</button>
      <button onClick={() => apply(p.onKeep)} title="Save this passage on this device">Keep</button>
    </div>
  );
}
