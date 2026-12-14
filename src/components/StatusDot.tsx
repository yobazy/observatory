// A status as a small shape (statusShape.ts): one component wherever a
// status dot is drawn, so a shape means the same thing everywhere. On a
// thread's plate, the shape sits as a mark on the plate's edge.
import { useRef, type ReactNode } from "react";
import { statusReason } from "../nebula/status";
import { markedOnPlate, statusLook, type Look } from "../nebula/statusShape";
import type { Agent } from "../nebula/types";

/** A thread's status dot, its shape read from its status and why it stopped. */
export function AgentDot({ agent, ...rest }: { agent: Agent; label?: string; plate?: ReactNode; unmarked?: boolean; className?: string }) {
  return <StatusDot look={statusLook(agent, statusReason(agent))} {...rest} />;
}

export function StatusDot({
  look,
  label,
  plate,
  unmarked,
  className,
}: {
  look: Look;
  /** Said and shown on hover; unset leaves the dot to its row's text. */
  label?: string;
  /** The thread's plate, drawn under the shape's mark. */
  plate?: ReactNode;
  /** The plate without the mark, where the row draws the shape elsewhere. */
  unmarked?: boolean;
  className?: string;
}) {
  // Changed since it mounted: styles.css plays the change once (a bounce
  // for done, a wiggle for waiting). One that mounts as it is holds still.
  const first = useRef(look.shape);
  const changed = useRef(false);
  if (look.shape !== first.current) changed.current = true;
  const moved = changed.current ? " is-changed" : "";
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
