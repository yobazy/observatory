// A thread's latest turn as small marks (turnMarks.ts): a ✓ or ✕ for its
// checks, the push arrow, a commit dot, the PR and merge glyphs, the page and
// a count for its edits, and a prompt with ✕ and how many of its commands
// failed. Each mark's words are its tooltip, and the line's words are said
// once to a screen reader.
import type { ReactNode } from "react";
import type { TurnMark } from "../nebula/turnMarks";
import { FileGlyph, PushGlyph, ToneMark } from "./Marks";
import { PrGlyph } from "./Pr";

const stroke = { fill: "none", stroke: "currentColor", strokeWidth: 1.3, strokeLinecap: "round", strokeLinejoin: "round" } as const;

const COMMIT = (
  <svg className="glyph" width="10" height="10" viewBox="0 0 10 10" aria-hidden>
    <circle cx="5" cy="5" r="2" {...stroke} />
    <path d="M0.8 5h2.2M7 5h2.2" {...stroke} />
  </svg>
);
const MERGED = (
  <svg className="glyph" width="10" height="10" viewBox="0 0 10 10" aria-hidden>
    <circle cx="2.4" cy="2.2" r="1.1" {...stroke} />
    <circle cx="2.4" cy="7.8" r="1.1" {...stroke} />
    <circle cx="7.6" cy="5.6" r="1.1" {...stroke} />
    <path d="M2.4 3.3v3.4M2.6 3.4c.4 1.4 1.6 2.2 3.9 2.2" {...stroke} />
  </svg>
);
const GIT: Record<"committed" | "pushed" | "pr" | "merged", ReactNode> = {
  committed: COMMIT,
  pushed: <PushGlyph />,
  pr: <PrGlyph size={10} className="glyph" />,
  merged: MERGED,
};
const PROMPT = (
  <svg className="glyph" width="10" height="10" viewBox="0 0 10 10" aria-hidden>
    <path d="m1.4 2.6 2.4 2.4-2.4 2.4M5.2 7.6h3.4" {...stroke} />
  </svg>
);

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
          <FileGlyph />
          {m.n}
        </span>
      );
    case "commands":
      // Only there when some failed: the prompt, and ✕ with how many.
      return (
        <span className="tmark is-bad" title={m.label}>
          {PROMPT}✕{m.failed}
        </span>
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
