// Markdown someone else wrote (a PR's review comments), as HTML. A reply's
// own (Md.tsx toHtml) comes from your agent; this comes from anyone who can
// comment, so nothing in it loads by itself: a picture is a link you may
// open, which also keeps a comment from learning that you read it. Nor can
// it wear the app's classes, or name a file to open through a data attribute.
import { marked } from "marked";
import DOMPurify from "dompurify";
import { plainParts, TEXT_ONLY } from "../../nebula/safeHtml";
import { textCache } from "../../nebula/textCache";

const RULES = {
  ...TEXT_ONLY,
  FORBID_TAGS: [...TEXT_ONLY.FORBID_TAGS, "video", "audio", "source", "track", "picture"],
  FORBID_ATTR: [...TEXT_ONLY.FORBID_ATTR, "id", "name", "srcset", "poster"],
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
  plainParts(body);
  return body.innerHTML;
});

export const strangerHtml = (md: string) => make(md);
