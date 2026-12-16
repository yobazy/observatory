// The icons empty states lead with (Marks.tsx Empty): the rail's and the
// page marks' shapes, by name, so an empty place wears the same picture as
// the page it's on. Drawn on the same 16-unit grid as those glyphs and shown
// at 20px (styles.css .empty-icon), in the text's faint color or the empty
// state's tone. A leaf: no imports from the pages it draws for.
import type { ReactNode } from "react";

const line = { fill: "none", stroke: "currentColor", strokeWidth: 1.3, strokeLinecap: "round", strokeLinejoin: "round" } as const;

const ICONS = {
  // A clock: Automations and scheduled tasks.
  clock: <path d="M8 2.4a5.6 5.6 0 1 0 0 11.2A5.6 5.6 0 0 0 8 2.4zM8 4.8V8l2.2 1.4" {...line} />,
  // A gauge: Usage and Metrics.
  gauge: <path d="M2.5 11.5a5.5 5.5 0 1 1 11 0M8 11.5l2.6-3.6" {...line} />,
  // Three columns of cards: Dispatch.
  board: <path d="M2.5 2.75h3v10.5h-3zM6.5 2.75h3v6.5h-3zM10.5 2.75h3v8.5h-3z" {...line} />,
  // Axes, quadrants and a dot: the Matrix.
  matrix: (
    <>
      <path d="M2.5 2v11.5H14" {...line} />
      <path d="M8.25 3v9M3.5 7.75h9.5" fill="none" stroke="currentColor" strokeWidth="1" strokeDasharray="1.5 1.5" opacity="0.7" />
      <circle cx="5.4" cy="4.9" r="1.6" fill="currentColor" />
    </>
  ),
  // A pulse: Activity.
  pulse: <path d="M1.5 8.5h3l1.8-4.5 3.2 8.5 1.9-4h3.1" {...line} />,
  // A body and its orbit: the Map.
  map: (
    <>
      <circle cx="8" cy="8" r="2" {...line} />
      <ellipse cx="8" cy="8" rx="6.2" ry="3.4" {...line} strokeWidth="1.2" transform="rotate(-25 8 8)" />
      <circle cx="13.4" cy="5.4" r="1" fill="currentColor" />
    </>
  ),
  // A pull request.
  pr: <path d="M4 3.5a1.5 1.5 0 1 1 0 .01M4 5v6m0 1.5a1.5 1.5 0 1 1 0-.01M12 12.5a1.5 1.5 0 1 1 0-.01M12 11V6.5a2 2 0 0 0-2-2H7.5m1.5-2-2 2 2 2" {...line} />,
  // A page with its corner turned: changed files.
  file: <path d="M3.5 1.9h5.8l3.2 3.2v9H3.5zM9 2.2v3.2h3.2" {...line} />,
  // Three columns of cards, one filled: Stages.
  stages: (
    <>
      <rect x="1.5" y="2.5" width="3.6" height="5" rx="1" {...line} strokeWidth="1.2" />
      <rect x="1.5" y="9" width="3.6" height="3.5" rx="1" {...line} strokeWidth="1.2" />
      <rect x="6.2" y="2.5" width="3.6" height="7" rx="1" {...line} strokeWidth="1.2" />
      <rect x="10.9" y="2.5" width="3.6" height="3.5" rx="1" fill="currentColor" opacity="0.85" />
    </>
  ),
  // A path splitting in two: Decisions.
  fork: <path d="M8 2.5v4M8 6.5 4.5 10v3.5M8 6.5l3.5 3.5v3.5" {...line} />,
  // A tray: the Inbox.
  inbox: <path d="M2 9.5 3.8 3.4a1 1 0 0 1 1-.7h6.4a1 1 0 0 1 1 .7L14 9.5v3a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1zM2 9.5h3.2l.8 1.6h4l.8-1.6H14" {...line} />,
  // A gear: Settings.
  gear: (
    <path
      d="M8 5.6a2.4 2.4 0 1 0 0 4.8 2.4 2.4 0 0 0 0-4.8Zm5.3 3.3.9.7-1.1 2-1.1-.3a4.8 4.8 0 0 1-1.3.8l-.2 1.1H7.5l-.2-1.1a4.8 4.8 0 0 1-1.3-.8l-1.1.3-1.1-2 .9-.7a4.9 4.9 0 0 1 0-1.8l-.9-.7 1.1-2 1.1.3c.4-.3.8-.6 1.3-.8l.2-1.1h2.2l.2 1.1c.5.2.9.5 1.3.8l1.1-.3 1.1 2-.9.7a4.9 4.9 0 0 1 0 1.8Z"
      {...line}
      strokeWidth="1.2"
    />
  ),
  // A magnifier: a search that found nothing.
  search: <path d="M7 2.4a4.6 4.6 0 1 0 0 9.2 4.6 4.6 0 0 0 0-9.2zM10.5 10.5 14 14" {...line} />,
  // A branch forking off: Uncommitted and Compare.
  branch: (
    <>
      <path d="M5 4.5v7M11 4.5v1.5a3 3 0 0 1-3 3H5" {...line} />
      <circle cx="5" cy="3" r="1.5" {...line} />
      <circle cx="11" cy="3" r="1.5" {...line} />
      <circle cx="5" cy="13" r="1.5" {...line} />
    </>
  ),
  // Rows of a list: Threads.
  threads: (
    <>
      <path d="M5.5 4h8M5.5 8h8M5.5 12h8" {...line} />
      <circle cx="2.75" cy="4" r="1" fill="currentColor" />
      <circle cx="2.75" cy="8" r="1" fill="currentColor" />
      <circle cx="2.75" cy="12" r="1" fill="currentColor" />
    </>
  ),
  // A checklist: a thread's plan.
  list: <path d="m2 4 1.2 1.2L5.4 3M2 10l1.2 1.2L5.4 9M7.5 4.2h6.5M7.5 10.2h6.5" {...line} />,
  // A window with its right panel marked: the inspector.
  panel: <path d="M3.75 2.75h8.5a2 2 0 0 1 2 2v6.5a2 2 0 0 1-2 2h-8.5a2 2 0 0 1-2-2v-6.5a2 2 0 0 1 2-2zM10 3v10" {...line} />,
  // Three steps joined in a row: Pipelines (n8n).
  pipeline: <path d="M1.75 6.25h3v3.5h-3zM6.5 6.25h3v3.5h-3zM11.25 6.25h3v3.5h-3zM4.75 8h1.75M9.5 8h1.75" {...line} />,
  // A light bulb: Ideas.
  bulb: <path d="M6 12.25h4M6.5 14.5h3M6 10.5c0-1.2-.6-1.9-1.3-2.7A4.25 4.25 0 1 1 11.3 7.8c-.7.8-1.3 1.5-1.3 2.7" {...line} />,
} satisfies Record<string, ReactNode>;

export type EmptyIconName = keyof typeof ICONS;

/** An empty state's icon; `tone` colors it as a mark would (good, bad…). */
export function EmptyIcon({ name, tone }: { name: EmptyIconName; tone?: string }) {
  return (
    <svg className={`empty-icon${tone ? ` is-${tone}` : ""}`} viewBox="0 0 16 16" aria-hidden>
      {ICONS[name]}
    </svg>
  );
}
