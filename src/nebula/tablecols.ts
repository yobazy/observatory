// Tables in a reply or a doc. Each sits in its own scroller, so a wide one
// scrolls sideways instead of squeezing its columns, and each column's right
// edge drags to resize it. Double-clicking an edge lets the columns size
// themselves again. A column of sentences keeps a floor, so a column that
// can't wrap (paths, code) beside it doesn't squeeze it to a word a line.

/** The narrowest a dragged column gets, in px. */
export const MIN_COL = 40;

/** Column widths after dragging column `i`'s edge by `dx`; the others keep
 *  theirs, so the table grows or shrinks by what that column did. */
export function resized(widths: number[], i: number, dx: number, min = MIN_COL): number[] {
  return widths.map((w, j) => (j === i ? Math.max(min, Math.round(w + dx)) : w));
}

/** The narrowest a column of sentences gets, in `ch` (a digit's width:
 *  about sixteen letters a line). */
export const READ_CH = 12;

/** A sentence: long enough to wrap to lines, with the words to do it. A
 *  name, a short phrase or one long word sizes itself. */
const sentence = (t: string) => t.length > 24 && t.split(/\s+/).length > 3;

/** Each column's floor in `ch`, from its body cells' text (`rows`, a row of
 *  cells each; a cell that's all code reads as ""): READ_CH where one is a
 *  sentence, else 0. */
export function colFloors(rows: string[][]): number[] {
  const cols = Math.max(0, ...rows.map((r) => r.length));
  return Array.from({ length: cols }, (_, j) => (rows.some((r) => sentence((r[j] ?? "").trim())) ? READ_CH : 0));
}

/** Widths you dragged, by a table's header text, for as long as the app runs,
 *  so a table keeps them when its reply is shown again. */
const kept = new Map<string, number[]>();

const keyOf = (heads: HTMLElement[]) => heads.map((h) => h.textContent?.trim() ?? "").join("␟");

function setWidths(table: HTMLTableElement, heads: HTMLElement[], widths: number[]) {
  table.classList.add("is-sized");
  table.style.width = `${widths.reduce((a, b) => a + b, 0)}px`;
  // Dragged widths are yours, floors and all.
  heads.forEach((h, i) => ((h.style.width = `${widths[i]}px`), (h.style.minWidth = "")));
}

/** Back to sizing themselves, each over its floor. */
function clearWidths(table: HTMLTableElement, heads: HTMLElement[], floors: number[]) {
  table.classList.remove("is-sized");
  table.style.width = "";
  heads.forEach((h, i) => ((h.style.width = ""), (h.style.minWidth = floors[i] ? `${floors[i]}ch` : "")));
}

/** A cell's text, or "" when it's all code: a command isn't a sentence. */
const wordsIn = (cell: HTMLElement) => {
  const text = cell.textContent ?? "";
  const code = [...cell.querySelectorAll("code")].reduce((n, c) => n + (c.textContent?.length ?? 0), 0);
  return code >= text.trim().length ? "" : text;
};

/** What a press on each edge does, and the drag under way. */
const presses = new WeakMap<EventTarget, (e: PointerEvent) => void>();
let drag: { grip: HTMLElement; move: (e: PointerEvent) => void; end: () => void } | null = null;
let listening = false;

/** One set of pointer listeners for every table's edges, added once. In
 *  Linux's WebKit (the sandbox and tests on a PC, not the Mac app) a pointer
 *  listener put on or taken off any element restyles the whole page: a set on
 *  each edge did that on every update to a reply with a table. The press goes
 *  on to what's around the table, so pressing here still focuses its card. */
function listen() {
  if (listening) return;
  listening = true;
  document.addEventListener("pointerdown", (e) => presses.get(e.target!)?.(e), true);
  document.addEventListener("pointermove", (e) => drag?.grip === e.target && drag.move(e), true);
  const end = (e: PointerEvent) => {
    if (drag?.grip !== e.target) return;
    drag.end();
    drag = null;
  };
  document.addEventListener("pointerup", end, true);
  document.addEventListener("pointercancel", end, true);
}

/** Make the tables under `root` scroll and resize; returns the undo. */
export function fitTables(root: HTMLElement): () => void {
  const undo: (() => void)[] = [];
  for (const table of root.querySelectorAll("table")) {
    const heads = [...(table.rows[0]?.cells ?? [])] as HTMLElement[];
    if (!heads.length) continue;
    listen();
    const wrap = document.createElement("div");
    wrap.className = "md-table";
    table.replaceWith(wrap);
    wrap.append(table);
    const key = keyOf(heads);
    const saved = kept.get(key);
    const floors = colFloors([...table.rows].slice(1).map((r) => [...r.cells].map(wordsIn)));
    if (saved?.length === heads.length) setWidths(table, heads, saved);
    else clearWidths(table, heads, floors);

    const grips = heads.map((th, i) => {
      const g = document.createElement("span");
      g.className = "col-grip";
      g.title = "Drag to resize this column. Double-click to fit the columns again";
      g.onclick = (e) => e.stopPropagation();
      g.ondblclick = (e) => {
        e.stopPropagation();
        clearWidths(table, heads, floors);
        kept.delete(key);
      };
      presses.set(g, (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        // The first drag pins every column at the width it has now, so only
        // the dragged one moves.
        const start = heads.map((h) => h.getBoundingClientRect().width);
        setWidths(table, heads, start);
        const x0 = e.clientX;
        let now = start;
        g.setPointerCapture(e.pointerId);
        table.classList.add("is-resizing");
        drag = {
          grip: g,
          move: (m) => {
            now = resized(start, i, m.clientX - x0);
            setWidths(table, heads, now);
          },
          end: () => {
            table.classList.remove("is-resizing");
            kept.set(key, now);
          },
        };
      });
      th.append(g);
      return g;
    });

    undo.push(() => {
      grips.forEach((g) => g.remove());
      heads.forEach((h) => (h.style.minWidth = ""));
      wrap.replaceWith(table);
    });
  }
  return () => undo.forEach((u) => u());
}
