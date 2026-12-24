import type { PreviewFile } from "./preview";

export const isMarkdown = (path: string) => /\.(md|markdown|mdx)$/i.test(path);

export function backgroundLink(e: { metaKey: boolean; ctrlKey: boolean }, path: string) {
  return (e.metaKey || e.ctrlKey) && isMarkdown(path);
}

// Identical absolute paths can name different documents on two machines.
export const fileKey = (file: PreviewFile) => JSON.stringify([file.machine, file.path]);

export function sameFile(a: PreviewFile, b: PreviewFile) {
  return a.machine === b.machine && a.path === b.path;
}

export function addReaderFile(files: PreviewFile[], file: PreviewFile) {
  const at = files.findIndex((f) => sameFile(f, file));
  return at < 0 ? [...files, file] : files.map((f, i) => (i === at ? file : f));
}
