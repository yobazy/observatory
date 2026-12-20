// Another machine's mockup, shown here: its HTML, read over that machine's
// connection, in a sandboxed frame's `srcdoc`. The page never loads from the
// machine's own address, where its scripts would share an origin with that
// machine's Observatory; only its styles and pictures come from there. Kept
// free of the app so its tests run under plain Node.

/** What preview.rs allows a page's own frames (its FRAMES), so a map or a
 *  video embed doesn't send the app's window off to the web. */
const FRAMES = `<meta http-equiv="Content-Security-Policy" content="frame-src data: blob:; child-src data: blob:">`;

/** The page's address is its folder's now, so "#pricing" would leave it:
 *  scroll there instead. */
const ANCHORS = `document.addEventListener("click", (e) => {
  const a = e.target.closest && e.target.closest('a[href^="#"]');
  if (!a || e.defaultPrevented) return;
  e.preventDefault();
  const id = decodeURIComponent(a.getAttribute("href").slice(1));
  const to = id ? document.getElementById(id) : document.documentElement;
  if (to) to.scrollIntoView();
});`;

const attr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

/** `html` ready for `srcdoc`: what's beside it loads from `folder` (an
 *  address ending in "/"), and `scripts` run in it. */
export function remotePage(html: string, folder: string, scripts: string[] = []): string {
  const head = `<base href="${attr(folder)}">${FRAMES}`;
  // Inside <head> when there is one; a doctype stays first either way.
  const at = /<head(?:\s[^>]*)?>/i.exec(html) ?? /<html(?:\s[^>]*)?>/i.exec(html) ?? /^\s*<!doctype[^>]*>/i.exec(html);
  const cut = at ? at.index + at[0].length : 0;
  const page = html.slice(0, cut) + head + html.slice(cut);
  const tags = [ANCHORS, ...scripts].map((s) => `<script>${s}</script>`).join("");
  const end = page.toLowerCase().lastIndexOf("</body>");
  return end < 0 ? page + tags : page.slice(0, end) + tags + page.slice(end);
}
