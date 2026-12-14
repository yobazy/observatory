// A thread's latest turn as small marks (turnMarks.ts): a ✓ or ✕ for its
// checks, an arrow for a push, a commit dot, a pencil and a count for its
// edits, a prompt and a count for its commands, and a red count of those that
// failed. Each mark's words are its tooltip, and the line's words are said
// once to a screen reader.
import type { ReactNode } from "react";
import type { TurnMark } from "../nebula/turnMarks";
import { ToneMark } from "./Marks";

const svg = (path: ReactNode) => (
  <svg className="tmark-glyph" viewBox="0 0 10 10" aria-hidden>
    {path}
  </svg>
);
const stroke = { fill: "none", stroke: "currentColor", strokeWidth: 1.3, strokeLinecap: "round", strokeLinejoin: "round" } as const;

const GIT: Record<"committed" | "pushed" | "pr" | "merged", ReactNode> = {
  committed: svg(
    <>
      <circle cx="5" cy="5" r="2" {...stroke} />
      <path d="M0.8 5h2.2M7 5h2.2" {...stroke} />
    </>,
  ),
  pushed: svg(<path d="M5 8.6V1.6M2.2 4.2 5 1.4l2.8 2.8" {...stroke} />),
  pr: svg(
    <>
      <circle cx="2.4" cy="2.2" r="1.1" {...stroke} />
      <circle cx="2.4" cy="7.8" r="1.1" {...stroke} />
      <circle cx="7.6" cy="7.8" r="1.1" {...stroke} />
      <path d="M2.4 3.3v3.4M7.6 6.7V4.2c0-1-.6-1.6-1.6-1.6H4.6" {...stroke} />
    </>,
  ),
  merged: svg(
    <>
      <circle cx="2.4" cy="2.2" r="1.1" {...stroke} />
      <circle cx="2.4" cy="7.8" r="1.1" {...stroke} />
      <circle cx="7.6" cy="5.6" r="1.1" {...stroke} />
      <path d="M2.4 3.3v3.4M2.6 3.4c.4 1.4 1.6 2.2 3.9 2.2" {...stroke} />
    </>,
  ),
};
const PENCIL = svg(<path d="M6.6 1.6 8.4 3.4 3.6 8.2 1.4 8.6l.4-2.2zM5.6 2.6l1.8 1.8" {...stroke} />);
const PROMPT = svg(<path d="m1.4 2.6 2.4 2.4-2.4 2.4M5.2 7.6h3.4" {...stroke} />);

function Mark({ m }: { m: TurnMark }) {
  switch (m.kind) {
    case "check":
      return (
        <span className={`tmark is-check${m.tone === "bad" ? " is-bad" : ""}`} title={m.label}>
          <ToneMark tone={m.tone === null ? "pending" : m.tone} />
          {/* A pass is the usual: its ✓ says it. A failure or a run names the check. */}
          {m.tone !== "good" && m.check}
        </span>
      );
    case "git":
      return (
        <span className={`tmark is-git is-${m.step}`} title={m.label}>
          {GIT[m.step]}
        </span>
      );
    case "edited":
      return (
        <span className="tmark" title={m.label}>
          {PENCIL}
          {m.n}
        </span>
      );
    case "commands":
      return (
        <>
          <span className="tmark" title={m.label}>
            {PROMPT}
            {m.n}
          </span>
          {m.failed > 0 && (
            <span className="tmark is-bad" title={m.label}>
              {m.failed} failed
            </span>
          )}
        </>
      );
    case "ask":
      return (
        <span className="tmark is-ask" title={m.label}>
          <ToneMark tone="ask" />
        </span>
      );
    case "stopped":
      return (
        <span className="tmark" title={m.label}>
          stopped
        </span>
      );
  }
}

/** The marks in a row, and their words for a screen reader. */
export function TurnMarks({ marks }: { marks: TurnMark[] }) {
  if (!marks.length) return null;
  return (
    <span className="tmarks">
      <span className="tmarks-shown" aria-hidden>
        {marks.map((m, i) => (
          <Mark key={i} m={m} />
        ))}
      </span>
      <span className="sr-only">{marks.map((m) => m.label).join(", ")}</span>
    </span>
  );
}
