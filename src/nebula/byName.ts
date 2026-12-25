/** A menu's projects from A to Z, to find one by its name. The sidebar keeps
 *  the order they were dragged into, which says nothing in a menu. */
export const byName = <T extends { name: string }>(list: readonly T[]): T[] =>
  [...list].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true }));
