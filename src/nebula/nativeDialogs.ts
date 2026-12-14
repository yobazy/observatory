// The native file pickers open now (plugin-dialog): the page can't see them,
// so a quiet update counts them here as a dialog left open (S115).

let open = 0;

/** Run `pick` (a plugin-dialog call), counted as open until it returns. */
export async function whilePicking<T>(pick: () => Promise<T>): Promise<T> {
  open++;
  try {
    return await pick();
  } finally {
    open--;
  }
}

export const pickerOpen = (): boolean => open > 0;
