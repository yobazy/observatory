// A reply's code blocks in the Read view: what their header calls the
// language, and how an HTML block previews without running anything. Kept
// free of the app so its tests run under plain Node.
// Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
// src/renderer/src/components/native-chat/markdown/code/NativeChatCodeBlock.tsx,
// src/renderer/src/components/native-chat/markdown/code/NativeChatHtmlPreview.tsx,
// src/renderer/src/lib/inert-html-frame-head.ts

const LABELS: Record<string, string> = {
  ts: "TypeScript",
  typescript: "TypeScript",
  tsx: "TSX",
  js: "JavaScript",
  javascript: "JavaScript",
  mjs: "JavaScript",
  jsx: "JSX",
  sh: "Shell",
  shell: "Shell",
  bash: "Bash",
  zsh: "Zsh",
  console: "Console",
  py: "Python",
  python: "Python",
  rs: "Rust",
  rust: "Rust",
  go: "Go",
  swift: "Swift",
  json: "JSON",
  jsonc: "JSON",
  yaml: "YAML",
  yml: "YAML",
  toml: "TOML",
  html: "HTML",
  xml: "XML",
  svg: "SVG",
  css: "CSS",
  scss: "SCSS",
  sql: "SQL",
  md: "Markdown",
  markdown: "Markdown",
  diff: "Diff",
  text: "Text",
  txt: "Text",
  plaintext: "Text",
};

/** What a fenced block's header calls its language: "TypeScript" for
 *  `ts`, the tag as written for one it doesn't know. */
export function languageLabel(tag: string): string {
  return LABELS[tag.trim().toLowerCase()] ?? tag.trim();
}

/** A block of HTML, which gets a Preview beside its code. */
export const isHtmlBlock = (tag: string) => ["html", "htm"].includes(tag.trim().toLowerCase());

/** What goes ahead of an HTML preview: no scripts, nothing fetched but
 *  inline pictures and styles, links out of the frame. The iframe it goes in
 *  is sandboxed with nothing allowed as well. */
export const INERT_HEAD = `<!doctype html><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<base target="_blank">`;
