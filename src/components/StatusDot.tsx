// A status as a small shape (statusShape.ts): one component wherever a
// status dot is drawn, so a shape means the same thing everywhere. On a
// thread's plate, the shape sits as a mark on the plate's edge.
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { statusReason } from "../nebula/status";
import { markedOnPlate, statusLook, type Look } from "../nebula/statusShape";
import type { Agent } from "../nebula/types";

// One event, one motion: a dot says its change once (styles.css), but not
// when it has only just mounted, and not when many change together (a
// snapshot after reconnecting), where a wall of bounces would say nothing.
const SETTLED_MS = 1000;
const BURST = 3;
// A thread shows in several places at once (its row, its band, the
// palette): the burst counts threads, not dots.
let pending: { who: unknown; play: () => void }[] = [];
function changed(who: unknown, play: () => void) {
  pending.push({ who, play });
  if (pending.length > 1) return;
  queueMicrotask(() => {
    const all = pending;
    pending = [];
    if (new Set(all.map((p) => p.who)).size <= BURST) flushSync(() => all.forEach((p) => p.play()));
  });
}

/** A thread's status dot, its shape read from its status and why it stopped. */
export function AgentDot({ agent, ...rest }: { agent: Agent; label?: string; plate?: ReactNode; unmarked?: boolean; className?: string }) {
  return <StatusDot look={statusLook(agent, statusReason(agent))} who={agent.id} {...rest} />;
}

export function StatusDot({
  look,
  label,
  plate,
  unmarked,
  className,
  who,
}: {
  look: Look;
  /** Said and shown on hover; unset leaves the dot to its row's text. */
  label?: string;
  /** The thread's plate, drawn under the shape's mark. */
  plate?: ReactNode;
  /** The plate without the mark, where the row draws the shape elsewhere. */
  unmarked?: boolean;
  className?: string;
  /** The thread it's for: many dots of one thread changing count once. */
  who?: string;
}) {
  // Changed as you watch: styles.css plays the change once (a bounce for
  // done, a wiggle for waiting). One that mounts as it is holds still.
  const born = useRef(0);
  const seen = useRef(look.shape);
  const [play, setPlay] = useState(false);
  useLayoutEffect(() => {
    born.current ||= performance.now();
    if (look.shape === seen.current) return;
    seen.current = look.shape;
    setPlay(false);
    if (performance.now() - born.current > SETTLED_MS) changed(who ?? born, () => setPlay(true));
  }, [look.shape]);
  const moved = play ? " is-changed" : "";
  const cls = `sdot shape-${look.shape} tone-${look.tone}${moved}${plate ? " has-plate" : ""}${className ? ` ${className}` : ""}`;
  const named = label ? { role: "img", "aria-label": label, title: label } : { "aria-hidden": true };
  return (
    <span className={cls} {...named}>
      {plate}
      {plate && !unmarked && markedOnPlate(look.shape) && (
        <span className="sdot-mark" aria-hidden>
          <span className={`sdot shape-${look.shape} tone-${look.tone}${moved}`} />
        </span>
      )}
    </span>
  );
}
