// What you asked the assistant while it couldn't be reached, over the pet's
// box: that it goes by itself, or what it waits for you to say.
import { assistantWhere } from "../nebula/assistantHere";
import type { Held } from "../nebula/heldAsks";
import { canSave, sendHeld, stateOf, takeBackHeld } from "../nebula/heldAsksSend";
import { ASSISTANT_PET } from "../nebula/leadChat";
import { isConnecting } from "../nebula/reach";
import { useAppState } from "../nebula/store";
import { LeadAvatar } from "./LeadAvatar";

export function PetHeld({ held, onTakeBack }: { held: Held; onTakeBack: (text: string) => void }) {
  const state = useAppState();
  const where = assistantWhere(state);
  const how = stateOf(held);
  const back = where.state === "away" ? `when ${where.machine} is back` : where.state === "on" ? "in a moment" : where.state === "off" ? "when the assistant is on again" : "when the assistant is up";
  const line =
    how === "going"
      ? "Sending…"
      : how === "unsure"
        ? "Observatory closed as this was going. Look in its chat before you send it again."
        : how === "failed"
          ? `Couldn't send it: ${held.failed}`
          : how === "old"
            ? "Written over 12 hours ago, so it won't go by itself."
            : !canSave()
              ? "Can't send it now: this app can't save anything, so it could go twice."
              : where.state === "away" && isConnecting(state.hubs[where.machine])
              ? `Goes once ${where.machine} is connected.`
              : `Goes ${back}.`;
  const start = held.text.length > 60 ? `${held.text.slice(0, 59)}…` : held.text;
  const asks = how === "unsure" || how === "failed" || how === "old";
  return (
    <section className="cpet-talk" aria-label={`Waiting to go to the assistant: ${start}`}>
      <header>
        <LeadAvatar pet={ASSISTANT_PET} size={18} />
        <b>Assistant</b>
        <p title={held.text}>{held.text}</p>
        {how !== "going" && (
          <button
            type="button"
            className="link-btn"
            title="Put the words back in the box"
            aria-label={`Take back: ${start}`}
            onClick={() => {
              const h = takeBackHeld(held.id);
              if (h) onTakeBack(h.text);
            }}
          >
            Take back
          </button>
        )}
      </header>
      <p className="cpet-wait" role="status">
        {line}{" "}
        {asks && (
          <button type="button" className="link-btn" disabled={where.state !== "on"} title={where.state === "on" ? undefined : `It can go ${back}`} onClick={() => void sendHeld(held.id)}>
            Send it
          </button>
        )}
      </p>
    </section>
  );
}
