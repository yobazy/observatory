// Code in a reply, colored by language for the Read view. Only the languages
// agents write in most are loaded; a block in any other stays plain.
import hljs from "highlight.js/lib/core";
import bash from "highlight.js/lib/languages/bash";
import css from "highlight.js/lib/languages/css";
import diff from "highlight.js/lib/languages/diff";
import go from "highlight.js/lib/languages/go";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import markdown from "highlight.js/lib/languages/markdown";
import python from "highlight.js/lib/languages/python";
import rust from "highlight.js/lib/languages/rust";
import sql from "highlight.js/lib/languages/sql";
import swift from "highlight.js/lib/languages/swift";
import typescript from "highlight.js/lib/languages/typescript";
import xml from "highlight.js/lib/languages/xml";
import yaml from "highlight.js/lib/languages/yaml";

for (const [name, lang] of Object.entries({ bash, css, diff, go, javascript, json, markdown, python, rust, sql, swift, typescript, xml, yaml }))
  hljs.registerLanguage(name, lang);
hljs.registerAliases(["sh", "shell", "zsh", "console"], { languageName: "bash" });
hljs.registerAliases(["ts", "tsx"], { languageName: "typescript" });
hljs.registerAliases(["js", "jsx", "mjs"], { languageName: "javascript" });
hljs.registerAliases(["html", "svg"], { languageName: "xml" });
hljs.registerAliases(["rs"], { languageName: "rust" });
hljs.registerAliases(["py"], { languageName: "python" });
hljs.registerAliases(["yml"], { languageName: "yaml" });
hljs.registerAliases(["md"], { languageName: "markdown" });

/** The language a file's name says it's in, when one is loaded. */
export function languageOf(path: string): string | null {
  const ext = /\.([\w+-]+)$/.exec(path)?.[1]?.toLowerCase();
  return ext && hljs.getLanguage(ext) ? ext : null;
}

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** One line of code as colored HTML (escaped, so safe to set). Colored on
 *  its own, so a line inside a block comment may come out as code; a diff
 *  shows lines out of their file anyway. Very long lines stay plain. */
export function highlightLine(text: string, lang: string | null): string {
  if (!lang || text.length > 800) return escapeHtml(text);
  try {
    return hljs.highlight(text, { language: lang, ignoreIllegals: true }).value;
  } catch {
    return escapeHtml(text);
  }
}

/** The fenced blocks under `root` that name a language we know and aren't
 *  colored yet. */
function uncolored(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>("pre > code[class*='language-']")].filter((code) => {
    const lang = /language-([\w+-]+)/.exec(code.className)?.[1];
    return !!lang && !!hljs.getLanguage(lang) && !code.dataset.highlighted;
  });
}

/** Color the fenced blocks under `root` that name a language we know. */
export function highlightUnder(root: HTMLElement) {
  for (const code of uncolored(root)) hljs.highlightElement(code);
}

/** Color each block under `root` the first time it comes on screen, so a
 *  long thread doesn't color what nobody scrolls to. Returns a stop.
 *  Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.): useSeenOnScreen in
 *  src/renderer/src/components/native-chat/markdown/code/NativeChatCodeBlock.tsx */
export function highlightWhenSeen(root: HTMLElement): () => void {
  const blocks = uncolored(root);
  if (!blocks.length) return () => {};
  if (typeof IntersectionObserver === "undefined") {
    blocks.forEach((code) => hljs.highlightElement(code));
    return () => {};
  }
  const watch = new IntersectionObserver(
    (seen) => {
      for (const s of seen) {
        if (!s.isIntersecting) continue;
        const code = s.target as HTMLElement;
        watch.unobserve(code);
        if (!code.dataset.highlighted) hljs.highlightElement(code);
      }
    },
    // A little ahead of the screen, so a block is colored as it scrolls in.
    { rootMargin: "200px 0px" },
  );
  blocks.forEach((code) => watch.observe(code));
  return () => watch.disconnect();
}
