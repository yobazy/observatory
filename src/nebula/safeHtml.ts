// The HTML that Markdown may turn into where it's drawn in the app itself: a
// reply, or a document in the preview. An agent wrote it, or copied it from
// somewhere, so none of it may look like the app or change how the app looks:
// a style would let a reply reword the question asked before a merge. Markup
// for text is kept; styles, the app's classes, its data attributes, controls,
// and names the app's own parts are found by, are not.
import DOMPurify, { type Config } from "dompurify";

export const TEXT_ONLY = {
  USE_PROFILES: { html: true },
  FORBID_TAGS: ["style", "form", "button", "select", "textarea", "dialog", "label", "map", "area", "marquee"],
  FORBID_ATTR: ["style", "popover", "popovertarget", "popovertargetaction", "for", "role", "usemap", "tabindex", "accesskey", "autofocus", "contenteditable", "draggable", "inert", "background"],
  ALLOW_DATA_ATTR: false,
  ALLOW_ARIA_ATTR: false,
} satisfies Config;

/** Drops from cleaned HTML what's fine in itself but not as the app's: every
 *  input but a task list's ticks, and every class but a code block's language. */
export function plainParts(body: HTMLElement) {
  for (const i of body.querySelectorAll("input")) {
    if (i.getAttribute("type") !== "checkbox") i.remove();
    else i.setAttribute("disabled", "");
  }
  for (const el of body.querySelectorAll("[class]")) {
    const lang = [...el.classList].find((c) => el.tagName === "CODE" && /^language-[\w+#.-]+$/.test(c));
    if (lang) el.className = lang;
    else el.removeAttribute("class");
  }
}

/** Parsed apart from the page, where nothing in it loads or runs. */
const parsed = (html: string) => new DOMParser().parseFromString(html, "text/html").body;

/** A reply's HTML. */
export function replyHtml(dirty: string): string {
  const body = parsed(DOMPurify.sanitize(dirty, { ...TEXT_ONLY, FORBID_ATTR: [...TEXT_ONLY.FORBID_ATTR, "id", "name"] }));
  plainParts(body);
  return body.innerHTML;
}

/** A document's, as a parsed body: the same, but its own links to places in
 *  it work, by names that can't be one of the app's. */
export function docBody(dirty: string): HTMLElement {
  const body = parsed(DOMPurify.sanitize(dirty, { ...TEXT_ONLY, SANITIZE_NAMED_PROPS: true }));
  plainParts(body);
  for (const a of body.querySelectorAll('a[href^="#"]')) a.setAttribute("href", `#user-content-${a.getAttribute("href")!.slice(1)}`);
  return body;
}
