// A diff's rows, coloured: the diff library's unified view, wrapped, with
// the words that changed marked. Loaded only when a diff opens (Diffs.tsx).
// Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
// src/renderer/src/components/native-chat/tools/diffs/NativeChatDiffCardBody.tsx
import { useMemo } from "react";
import type { PostRenderPhase } from "@pierre/diffs";
import { FileDiff, WorkerPoolContext, type FileDiffOptions } from "@pierre/diffs/react";
import type { StepDiff } from "../../nebula/readerDiff";
import { RENDER, fileDiffOf, useDiffPool } from "./diffLib";

const OPTIONS = {
  ...RENDER,
  diffStyle: "unified",
  overflow: "wrap",
  disableFileHeader: true,
  hunkSeparators: "simple",
  diffIndicators: "classic",
  // Rows take the card's tints as they are; the library would fade them
  // toward the background.
  unsafeCSS: "[data-line],[data-no-newline],[data-gutter-buffer],[data-column-number]{--mix-light:0%;--mix-dark:0%}",
} as const satisfies FileDiffOptions<undefined, undefined>;

// The rest of the look comes from .rd-dbody's variables (styles.css), which
// reach into the diff's shadow root; its light or dark follows the app's.
const STYLE = { colorScheme: "inherit" } as const;

/** Line numbers would be read out ahead of each line, so they're hidden
 *  from screen readers; a break between hunks says what it is. */
function label(host: HTMLElement, _diff: unknown, phase: PostRenderPhase) {
  const root = host.shadowRoot;
  if (phase === "unmount" || !root) return;
  for (const g of root.querySelectorAll("[data-gutter]")) g.setAttribute("aria-hidden", "true");
  for (const s of root.querySelectorAll("[data-content] [data-separator]")) {
    s.setAttribute("role", "separator");
    s.setAttribute("aria-label", "Lines not shown");
  }
}

export default function DiffBody({ diff, path }: { diff: StepDiff; path: string }) {
  const drawn = fileDiffOf(diff, path);
  const pool = useDiffPool(drawn?.diff);
  // Numbers only where the log said where the change landed.
  const options = useMemo(() => ({ ...OPTIONS, disableLineNumbers: !drawn?.numbered, onPostRender: label }), [drawn?.numbered]);
  if (!drawn) return null;
  return (
    // Focusable, so it scrolls from the keyboard too.
    <div className="rd-dbody is-lib" tabIndex={0}>
      <WorkerPoolContext value={pool}>
        <FileDiff fileDiff={drawn.diff} options={options} style={STYLE} />
      </WorkerPoolContext>
    </div>
  );
}
