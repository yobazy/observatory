// One icon on the app rail (AppRail.tsx): a page of the app, lit while it's
// the one showing, with its name and shortcut on hover. A count says how many
// need you; a dot says something there wants a look.
import { useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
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
  const [top, setTop] = useState<number | null>(null);
  const reveal = (button: HTMLButtonElement) => setTop(button.getBoundingClientRect().top);
  const name = `${label}${keys ? ` (${keys})` : ""}`;
  return (
    <button
      className={`rail-btn${on ? " is-on" : ""}`}
      onPointerEnter={(e) => reveal(e.currentTarget)}
      onPointerLeave={() => setTop(null)}
      onFocus={(e) => e.currentTarget.matches(":focus-visible") && reveal(e.currentTarget)}
      onBlur={() => setTop(null)}
      onKeyDown={(e) => { if (e.key === "Escape") setTop(null); }}
      onClick={() => { setTop(null); onClick(); }}
      aria-pressed={on}
      aria-label={`${label}${count ? `, ${count}` : ""}${detail ? `: ${detail}` : ""}`}
      aria-keyshortcuts={aria}
      title={detail ? `${name}\n${detail}` : name}
    >
      {children}
      {top !== null && createPortal(
        <span aria-hidden className="rail-hint" style={{ top }}>{name}</span>, document.body
      )}
      {!!count && (
        <span className="rail-count" aria-hidden>
          <RollingNumber value={count} text={count > 99 ? "99+" : String(count)} />
        </span>
      )}
      {!count && dot && <span className={`rail-dot is-${dot}`} aria-hidden />}
    </button>
  );
}
