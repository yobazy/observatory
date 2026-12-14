// The notices on screen as a stack (Notice in AddProject.tsx): the store
// has one notice at a time; a newer one goes on top and the ones it
// replaced step back behind it, up to three standing, until the newest
// goes and takes them with it.

export type Toast = {
  id: number;
  text: string;
  action: { label: string; run: () => void } | null;
  /** Playing its exit; dropped once that's over. */
  leaving: boolean;
};

/** How many stand at once; past that the oldest leaves. */
export const MAX_TOASTS = 3;

let ids = 0;

/** The stack once the store's notice is `notice` (with `action`). */
export function stackNotice(stack: Toast[], notice: string | null, action: Toast["action"]): Toast[] {
  if (notice === null) return stack.some((t) => !t.leaving) ? stack.map((t) => (t.leaving ? t : { ...t, leaving: true })) : stack;
  const top = stack.filter((t) => !t.leaving).at(-1);
  if (top && top.text === notice && top.action === action) return stack;
  const next = [...stack, { id: ++ids, text: notice, action, leaving: false }];
  let standing = next.filter((t) => !t.leaving).length;
  return next.map((t) => {
    if (t.leaving || standing <= MAX_TOASTS) return t;
    standing--;
    return { ...t, leaving: true };
  });
}
