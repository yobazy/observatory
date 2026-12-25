// What you asked the assistant while it couldn't be reached, over the pet's
// box and under Home's: that it goes by itself, or what it waits for you to say.
import { assistantWhere } from "../nebula/assistantHere";
import type { Held } from "../nebula/heldAsks";
import { sendHeld, stateOf, takeBackHeld, useHeldAsks } from "../nebula/heldAsksSend";
import { ASSISTANT_PET } from "../nebula/leadChat";
import { isConnecting } from "../nebula/reach";
import { useAppState } from "../nebula/store";
import { LeadAvatar } from "./LeadAvatar";

/** What one that waits says, and whether it waits for you to send it. */
export function useHeldLine(held: Held) {
  const state = useAppState();
  const where = assistantWhere(state);
  const how = stateOf(held);
  const back = where.state === "away" ? `when ${where.machine} is back` : where.state === "on" ? "in a moment" : where.state === "off" ? "when the assistant is on again" : "when the assistant is up";
  const line =
    how === "going"
      ? "Sending…"
      : how === "failed"
        ? `Couldn't send it: ${held.failed}`
        : how === "old"
          ? "Written over 12 hours ago, so it won't go by itself."
          : where.state === "away" && isConnecting(state.hubs[where.machine])
            ? `Goes once ${where.machine} is connected.`
            : where.state === "on"
              ? "Goes in a moment."
              : `Goes ${back}, if Observatory stays open.`;
  const start = held.text.length > 60 ? `${held.text.slice(0, 59)}…` : held.text;
  const asks = how === "failed" || how === "old";
  return { line, asks, going: how === "going", start, ready: where.state === "on", back };
}

export function PetHeld({ held, onTakeBack }: { held: Held; onTakeBack: (text: string) => void }) {
  const { line, asks, going, start, ready, back } = useHeldLine(held);
  return (
    <section className="cpet-talk" aria-label={`Waiting to go to the assistant: ${start}`}>
      <header>
        <LeadAvatar pet={ASSISTANT_PET} size={18} />
        <b>Assistant</b>
        <p title={held.text}>{held.text}</p>
        {!going && (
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
          <button type="button" className="link-btn" disabled={!ready} title={ready ? undefined : `It can go ${back}`} onClick={() => void sendHeld(held.id)}>
            Send it
          </button>
        )}
      </p>
    </section>
  );
}

/** The same under Home's box, a row each. */
export function HomeHeld({ onTakeBack }: { onTakeBack: (text: string) => void }) {
  const held = useHeldAsks();
  if (!held.length) return null;
  return (
    <ul className="home-sent" aria-label="Waiting to go to the assistant" aria-live="polite">
      {held.map((h) => (
        <HomeHeldRow key={h.id} held={h} onTakeBack={onTakeBack} />
      ))}
    </ul>
  );
}

function HomeHeldRow({ held, onTakeBack }: { held: Held; onTakeBack: (text: string) => void }) {
  const { line, asks, going, start, ready, back } = useHeldLine(held);
  return (
    <li className={`home-out is-waiting${held.failed ? " is-failed" : ""}`}>
      <LeadAvatar pet={ASSISTANT_PET} size={18} />
      <span className="home-out-text">
        <span title={held.text}>{start}</span>
        <small>{line}</small>
      </span>
      {asks && (
        <button type="button" className="btn btn-sm" disabled={!ready} title={ready ? undefined : `It can go ${back}`} onClick={() => void sendHeld(held.id)}>
          Send it
        </button>
      )}
      {!going && (
        <button
          type="button"
          className="btn btn-sm"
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
    </li>
  );
}
