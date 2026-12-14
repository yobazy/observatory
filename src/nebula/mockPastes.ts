// The browser preview's long pastes (Pastes.tsx): with no machine to save
// them on, they live here, and the demo thread's reply says what it read.

export const mockPastes = new Map<string, string>();

/** What a demo agent says it read of the pastes `text` carries, or null. */
export function mockPasteRead(text: string): string | null {
  const read = [...text.matchAll(/@"([^"]+)"|@(\/\S+)/g)]
    .map((m) => m[1] ?? m[2])
    .filter((p) => mockPastes.has(p))
    .map((p) => `Read ${mockPastes.get(p)!.split("\n").length} lines from \`${p}\`.`);
  return read.length ? read.join("\n") : null;
}
