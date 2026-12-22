// Markdown someone else wrote (a PR's review comments), as HTML. A reply's
// own (Md.tsx toHtml) comes from your agent; this comes from anyone who can
// comment, so nothing in it loads by itself: a picture is a link you may
// open, which also keeps a comment from learning that you read it. Nor can
// it wear the app's classes, or name a file to open through a data attribute.
import { marked } from "marked";
import DOMPurify from "dompurify";
import { textCache } from "../../nebula/textCache";

const RULES = {
  USE_PROFILES: { html: true },
  FORBID_TAGS: ["style", "video", "audio", "source", "track", "picture", "form", "button", "select", "textarea", "dialog", "label", "map", "area"],
  FORBID_ATTR: ["style", "id", "name", "srcset", "background", "poster", "popover", "popovertarget", "for", "role", "usemap", "tabindex", "accesskey", "autofocus", "contenteditable"],
  ALLOW_DATA_ATTR: false,
  ALLOW_ARIA_ATTR: false,
};

const make = textCache((md) => {
  const clean = DOMPurify.sanitize(marked.parse(md, { async: false, breaks: true }) as string, RULES);
  // A parsed document is inert: its pictures don't load while they're replaced.
  const { body } = new DOMParser().parseFromString(clean, "text/html");
  for (const img of body.querySelectorAll("img")) {
    const src = img.getAttribute("src") ?? "";
    const name = img.getAttribute("alt")?.trim() || "picture";
    // One that is already a link (a badge) leaves its words in it.
    if (img.closest("a") || !/^https?:/i.test(src)) img.replaceWith(name);
    else {
      const a = body.ownerDocument.createElement("a");
      a.href = src;
      a.title = src;
      a.textContent = name;
      img.replaceWith(a);
    }
  }
  // Only a link to the web or a mail address is one to click: an empty one
  // would reload the app, and a path could open any file here under another name.
  for (const a of body.querySelectorAll("a")) if (!/^(https?:\/\/|mailto:)/i.test(a.getAttribute("href") ?? "")) a.removeAttribute("href");
  // Only a task list's ticks.
  for (const i of body.querySelectorAll("input")) if (i.getAttribute("type") !== "checkbox") i.remove();
  for (const el of body.querySelectorAll("[class]")) {
    const lang = [...el.classList].find((c) => el.tagName === "CODE" && /^language-[\w+-]+$/.test(c));
    if (lang) el.className = lang;
    else el.removeAttribute("class");
  }
  return body.innerHTML;
});

export const strangerHtml = (md: string) => make(md);
