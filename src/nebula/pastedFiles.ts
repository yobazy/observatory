// Whether a paste is of files. Copied words often bring a picture of
// themselves (a spreadsheet's cells, a document), and those are words; a
// screenshot brings no words, and files copied in Finder only their names.
// Pure, so its tests run under Node.

export function pastedFiles<F extends { name: string }>(files: readonly F[], text: string): F[] {
  if (!files.length) return [];
  const lines = text.split(/[\r\n]+/).map((l) => l.trim()).filter(Boolean);
  const named = (line: string) => files.some((f) => line === f.name || line.endsWith(`/${f.name}`));
  return lines.every(named) ? [...files] : [];
}
