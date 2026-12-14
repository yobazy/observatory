// One icon on the app rail (AppRail.tsx): a page of the app, lit while it's
// the one showing, with its name and shortcut on hover. A count says how many
// need you; a dot says something there wants a look.
import type { ReactNode } from "react";
import { RollingNumber } from "./RollingNumber";

export type RailDot = "hot" | "warn" | "bad";

export function RailButton({
  label,
  keys,
  aria,
  detail,
  on,
  onClick,
  count,
  dot,
  children,
}: {
  label: string;
  /** The shortcut as it reads, "⌥⌘J". */
  keys?: string;
  /** The shortcut for aria-keyshortcuts, "Alt+Meta+J". */
  aria?: string;
  /** More on hover, after the name and shortcut. */
  detail?: string;
  on: boolean;
  onClick: () => void;
  count?: number;
  dot?: RailDot | null;
  children: ReactNode;
}) {
  const name = `${label}${keys ? ` (${keys})` : ""}`;
  return (
    <button
      className={`rail-btn${on ? " is-on" : ""}`}
      onClick={onClick}
      aria-pressed={on}
      aria-label={`${label}${count ? `, ${count}` : ""}${detail ? `: ${detail}` : ""}`}
      aria-keyshortcuts={aria}
      title={detail ? `${name}\n${detail}` : name}
    >
      {children}
      {!!count && (
        <span className="rail-count" aria-hidden>
          <RollingNumber value={count} text={count > 99 ? "99+" : String(count)} />
        </span>
      )}
      {!count && dot && <span className={`rail-dot is-${dot}`} aria-hidden />}
    </button>
  );
}
