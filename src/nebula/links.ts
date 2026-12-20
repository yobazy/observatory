import { openExternal, openLink } from "./browser";

const OUTSIDE = /^(https?|mailto):/i;

/** Open a web or mail link in the system browser, whatever the setting: an
 *  n8n editor, say, where you're signed in. */
export const openOutside = (url: string) => void openExternal(url);

/** Catch any web link click that no view handled, so it opens where links
 *  go (browser.ts) rather than replacing the app in its own window. */
export function startLinks() {
  document.addEventListener("click", (e) => {
    if (e.defaultPrevented || e.button !== 0) return;
    const href = (e.target as Element | null)?.closest?.("a[href]")?.getAttribute("href");
    if (!href || !OUTSIDE.test(href)) return;
    e.preventDefault();
    openLink(href, null, e.altKey);
  });
}
