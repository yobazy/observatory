// Moving through a menu from the keyboard: the arrows skip what can't be
// picked, and typing goes to the item that starts with what was typed, as
// menus on a Mac do. Pure, so Menu.tsx and the tests share it.

export interface KeyItem {
  label: string;
  /** Why it can't be picked; such an item is passed over. */
  disabled?: string;
}

/** The next item that can be picked from `from`, going `dir`, round the ends.
 *  `from` itself when nothing else can be. */
export function step(items: KeyItem[], from: number, dir: 1 | -1): number {
  const n = items.length;
  for (let k = 1; k <= n; k++) {
    const i = (((from + dir * k) % n) + n) % n;
    if (!items[i].disabled) return i;
  }
  return from;
}

/** The first (`dir` 1) or last (`dir` -1) item that can be picked. */
export function edge(items: KeyItem[], dir: 1 | -1): number {
  return step(items, dir === 1 ? -1 : items.length, dir);
}

/** What has been typed into an open menu, and when its last letter came. */
export interface Typed {
  text: string;
  at: number;
}

/** Letters typed this close together spell one word. */
export const TYPE_GAP_MS = 700;

/** How long a shortcut letter that other items start with waits for a second
 *  letter before it picks: shorter than a word's gap, so a lone A feels
 *  prompt. A slower "ag" marks active instead, which A undoes. */
export const PICK_WAIT_MS = 400;

/** `key` typed at `now` with `hover` highlighted: where the highlight goes.
 *  Letters in quick succession spell the start of a label; one letter again
 *  and again steps through the items that start with it. No match leaves
 *  the highlight where it is. */
export function typeAhead(items: KeyItem[], hover: number, typed: Typed | null, key: string, now: number): { hover: number; typed: Typed } {
  const k = key.toLowerCase();
  const fresh = !typed || now - typed.at > TYPE_GAP_MS;
  const text = fresh ? k : typed.text + k;
  const same = [...text].every((c) => c === k);
  const want = same ? k : text;
  const starts = (i: number) => !items[i].disabled && items[i].label.toLowerCase().startsWith(want);
  // A word being spelled keeps the item it's on while it still fits; one
  // letter repeated moves on from it.
  const first = same ? 1 : 0;
  const n = items.length;
  for (let d = first; d < n + first; d++) {
    const i = (((hover + d) % n) + n) % n;
    if (starts(i)) return { hover: i, typed: { text, at: now } };
  }
  return { hover, typed: { text, at: now } };
}

/** Whether the pointer, going from `from` to `to`, is on its way into a
 *  submenu open on `side` (1 to the right, -1 to the left): mostly sideways
 *  and that way. Straight down the list isn't, so the next item's submenu
 *  opens at once; cutting a corner on the way in is, so the open one stays. */
export function headingInto(from: { x: number; y: number }, to: { x: number; y: number }, side: 1 | -1): boolean {
  const dx = (to.x - from.x) * side;
  const dy = Math.abs(to.y - from.y);
  return dx >= 2 && dx >= dy * 0.35;
}

/** Where a menu `h` tall opens for a click at `y` in a window `win` tall:
 *  below the pointer; above it when there's no room below and there is
 *  above; else as low as it fits, which puts it under the pointer (`under`). */
export function menuTop(y: number, h: number, win: number, margin = 8): { top: number; under: boolean } {
  if (y + h <= win - margin) return { top: y, under: false };
  if (y - h >= margin) return { top: y - h, under: false };
  return { top: Math.max(margin, win - h - margin), under: true };
}

/** Where the pointer was a moment ago: the newest of `trail` (oldest first)
 *  that's at least `age` ms old at `now`, or the oldest there is. Heading is
 *  read from there, so a slow move, a pixel at a time, still has a direction. */
export function recall<P extends { t: number }>(trail: P[], now: number, age = 90): P | null {
  let found: P | null = trail[0] ?? null;
  for (const p of trail) if (now - p.t >= age) found = p;
  return found;
}

/** The item a bare `key` stands for: the one that shows it as its shortcut
 *  (a row's own A and F). -1 when no item has it, or the one that has it
 *  can't be picked or deletes something: typing alone never does that. */
export function keyPick(items: (KeyItem & { keys?: string; destructive?: boolean })[], key: string): number {
  return items.findIndex((it) => !it.disabled && !it.destructive && !!it.keys && it.keys.toLowerCase() === key.toLowerCase());
}

/** A letter typed into an open menu.
 *  - Inside a word (the last letter came within TYPE_GAP_MS) it's a letter
 *    of the word: "la" is Label, not L then Mark active's A.
 *  - On its own, and an item's shortcut: when no other item starts with it,
 *    that item is picked at once (`pick`). When others do (A is Mark active,
 *    and Agent and Archive start with it), the highlight goes to the
 *    shortcut's item and `wait` says to pick it once PICK_WAIT_MS passes with
 *    nothing more typed: "ag" goes on to Agent, the letter again steps
 *    through the items that start with it, and neither picks anything.
 *  - Any other letter moves the highlight (typeAhead) and picks nothing. */
export function typedKey(
  items: (KeyItem & { keys?: string; destructive?: boolean })[],
  hover: number,
  typed: Typed | null,
  key: string,
  now: number,
): { pick: number } | { hover: number; typed: Typed; wait?: true } {
  const spelling = !!typed && now - typed.at <= TYPE_GAP_MS;
  const pick = spelling ? -1 : keyPick(items, key);
  if (pick < 0) return typeAhead(items, hover, typed, key, now);
  const k = key.toLowerCase();
  const others = items.some((it, i) => i !== pick && !it.disabled && it.label.toLowerCase().startsWith(k));
  return others ? { hover: pick, typed: { text: k, at: now }, wait: true } : { pick };
}

/** The item a submenu opened from the keyboard starts on: the ticked one of
 *  a set of choices, else the first that can be picked. */
export function subStart(items: (KeyItem & { checked?: boolean; radio?: boolean })[]): number {
  const on = items.findIndex((it) => it.radio && it.checked && !it.disabled);
  return on >= 0 ? on : edge(items, 1);
}

/** Where a submenu `h` tall goes, as its top from its menu's: level with its
 *  item (`item` from the menu's top, `rim` the submenu's own padding and
 *  border above its first row), moved up where the window (`win` tall, the
 *  menu `menu` from its top) ends, and never above the window's margin. */
export function subTop(item: number, rim: number, h: number, menu: number, win: number, margin = 8): number {
  const top = item - rim;
  const over = menu + top + h - (win - margin);
  return Math.max(margin - menu, top - Math.max(0, over));
}
