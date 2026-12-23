// A small line glyph for each Settings section, in the list down its side:
// 16px, drawn in the text's color like the rail's (AppRail.tsx), so the eye
// finds a section by its shape before reading its name.
import type { ReactNode } from "react";
import type { SettingsTab } from "../nebula/settingsRows";

const stroke = { fill: "none", stroke: "currentColor", strokeWidth: 1.3, strokeLinecap: "round", strokeLinejoin: "round" } as const;

const PATHS: Record<SettingsTab | "Defaults", ReactNode> = {
  // Half a disc: light and dark.
  Appearance: (
    <>
      <circle cx="8" cy="8" r="5.75" {...stroke} />
      <path d="M8 2.25a5.75 5.75 0 0 1 0 11.5z" fill="currentColor" />
    </>
  ),
  // A terminal's prompt.
  Sessions: (
    <>
      <rect x="1.75" y="2.75" width="12.5" height="10.5" rx="2" {...stroke} />
      <path d="m4.75 6.25 2 1.75-2 1.75M8.5 10h2.75" {...stroke} />
    </>
  ),
  // An open book.
  "Reading & previews": <path d="M8 4.25C6.6 3.2 4.6 2.9 2.25 3.25v9c2.35-.35 4.35-.05 5.75 1 1.4-1.05 3.4-1.35 5.75-1v-9C11.4 2.9 9.4 3.2 8 4.25zM8 4.25v9" {...stroke} />,
  // A paper plane.
  "Dispatch & automations": <path d="M14.25 1.75 1.75 7l5 1.75 1.75 5zM6.75 8.75l3-3" {...stroke} />,
  // A four-point spark.
  Agents: <path d="M8 1.75c.4 3.2 1.6 4.4 4.75 4.75C9.6 6.9 8.4 8.1 8 11.25 7.6 8.1 6.4 6.9 3.25 6.5 6.4 6.15 7.6 4.95 8 1.75zM12.25 10.5v3.25M10.6 12.1h3.3" {...stroke} />,
  // A bolt.
  "Quick commands": <path d="M9 1.75 3.5 9h4l-.5 5.25L12.5 7h-4z" {...stroke} />,
  // A speech bubble.
  Assistant: <path d="M3.25 2.75h9.5a1.5 1.5 0 0 1 1.5 1.5v5.5a1.5 1.5 0 0 1-1.5 1.5H7.5l-3 2.5v-2.5H3.25a1.5 1.5 0 0 1-1.5-1.5v-5.5a1.5 1.5 0 0 1 1.5-1.5z" {...stroke} />,
  // A star: the project's lead.
  Leads: <path d="m8 2 1.8 3.7 4 .55-2.9 2.8.7 4L8 11.15 4.4 13.05l.7-4-2.9-2.8 4-.55z" {...stroke} />,
  // A folder.
  Projects: <path d="M1.75 4.25a1 1 0 0 1 1-1h3.1l1.4 1.5h6a1 1 0 0 1 1 1v6.5a1 1 0 0 1-1 1H2.75a1 1 0 0 1-1-1z" {...stroke} />,
  // Sliders: what every project follows.
  Defaults: <path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11M5.5 3v3M10.5 6.5v3M7 10v3" {...stroke} />,
  // A screen on its stand.
  Machines: (
    <>
      <rect x="1.75" y="2.75" width="12.5" height="8.5" rx="1.5" {...stroke} />
      <path d="M6 13.75h4M8 11.25v2.5" {...stroke} />
    </>
  ),
  // Three steps joined in a row: a pipeline.
  n8n: <path d="M1.75 6.25h3v3.5h-3zM6.5 6.25h3v3.5h-3zM11.25 6.25h3v3.5h-3zM4.75 8h1.75M9.5 8h1.75" {...stroke} />,
  // An arrow into a tray.
  Updates: <path d="M8 2v7.5M5 6.75 8 9.75l3-3M2.25 10.5v1.75a1 1 0 0 0 1 1h9.5a1 1 0 0 0 1-1V10.5" {...stroke} />,
  // A bell.
  Notifications: <path d="M4 11V7.25a4 4 0 0 1 8 0V11l1.25 1.25H2.75zM6.75 14h2.5" {...stroke} />,
  // A padlock.
  Privacy: (
    <>
      <rect x="3" y="7" width="10" height="7" rx="1.5" {...stroke} />
      <path d="M5.25 7V5a2.75 2.75 0 0 1 5.5 0v2" {...stroke} />
    </>
  ),
  // A key cap: ⌘.
  Shortcuts: <path d="M6 6h4v4H6zM6 6V4.5A1.5 1.5 0 1 0 4.5 6zM10 6V4.5A1.5 1.5 0 1 1 11.5 6zM6 10v1.5A1.5 1.5 0 1 1 4.5 10zM10 10v1.5a1.5 1.5 0 1 0 1.5-1.5z" {...stroke} />,
  // A prompt and its cursor, with no window round it.
  "Terminal app": <path d="m2.75 4.25 4 3.75-4 3.75M8.5 12h4.75" {...stroke} />,
};

export function SectionGlyph({ tab }: { tab: SettingsTab | "Defaults" }) {
  return (
    <svg className="settings-glyph" width="16" height="16" viewBox="0 0 16 16" aria-hidden>
      {PATHS[tab]}
    </svg>
  );
}
