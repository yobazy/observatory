// A long path in a reply's code span, made to wrap the way a path should.

/** Splits a long path's code span into its folders, which may wrap after
 *  any slash, and its names, which don't: not even at a hyphen. `over` is
 *  how long counts as long: less in a table, where a column is short of room. */
export function breakPath(c: HTMLElement, over = 32) {
  const text = c.textContent ?? "";
  const cut = text.lastIndexOf("/");
  if (text.length <= over || cut <= 0 || cut >= text.length - 1 || c.querySelector(".rd-path-base")) return;
  const dir = document.createElement("span");
  dir.className = "rd-path-dir";
  for (const part of text.slice(0, cut + 1).split(/(?<=\/)/)) {
    const name = document.createElement("span");
    name.textContent = part;
    dir.append(name, document.createElement("wbr"));
  }
  const base = document.createElement("span");
  base.className = "rd-path-base";
  base.textContent = text.slice(cut + 1);
  c.replaceChildren(dir, base);
  c.classList.add("is-long");
}
