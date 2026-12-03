// Cards for links in a reply, shown when you hover one: what link_preview.rs
// fetches, asked for only for public hosts and kept for the session. The
// guard here mirrors link_preview.rs's, so a private link never even reaches
// it; that side checks again, and checks where the name resolves to. Kept
// free of the app so its tests run under plain Node.
// Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
// src/renderer/src/components/native-chat/links/previews/

export interface LinkPreview {
  kind: "github" | "web";
  title: string;
  description?: string;
  site: string;
  /** A pull request's or issue's: "open", "closed", "merged" or "draft". */
  state?: string;
  number?: number;
  author?: string;
}

const PRIVATE_SUFFIXES = [".localhost", ".local", ".internal", ".lan", ".home", ".home.arpa", ".corp", ".intranet", ".ts.net", ".tailscale.net"];

/** An IPv4 address out on the internet. */
function publicV4(ip: string): boolean {
  const [a, b, c] = ip.split(".").map(Number);
  return !(
    (a === 192 && b === 0 && c === 0) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b < 32) ||
    (a === 192 && b === 168) ||
    // Carrier-grade NAT, where Tailscale gives out addresses.
    (a === 100 && b >= 64 && b < 128) ||
    a >= 224
  );
}

/** Whether a link may get a card: http(s), no user name in it, and a host
 *  that isn't this machine, a private network or a tailnet. */
export function previewable(href: string): boolean {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return false;
  }
  if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password) return false;
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) return publicV4(host);
  if (host.startsWith("[")) {
    const v6 = host.slice(1, -1);
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(v6);
    if (mapped) return publicV4(mapped[1]);
    return !(v6 === "::1" || v6 === "::" || /^f[cd]/.test(v6) || /^fe[89ab]/.test(v6) || /^ff/.test(v6) || v6.startsWith("::ffff:"));
  }
  return host !== "localhost" && host.includes(".") && !PRIVATE_SUFFIXES.some((s) => host.endsWith(s));
}

/** "#221 · open · by sam", what a GitHub card says under its title. */
export function githubLine(p: LinkPreview): string {
  return [p.number ? `#${p.number}` : "", p.state ?? "", p.author ? `by ${p.author}` : ""].filter(Boolean).join(" · ");
}

const asked = new Map<string, Promise<LinkPreview | null>>();

/** A link's card, asked for once per session; null for none. `fetch` is
 *  how: link_preview.rs in the app, made-up cards in the browser preview. */
export function previewFor(href: string, fetch: (url: string) => Promise<LinkPreview | null>): Promise<LinkPreview | null> {
  if (!previewable(href)) return Promise.resolve(null);
  let got = asked.get(href);
  if (!got) {
    got = fetch(href).catch(() => null);
    asked.set(href, got);
  }
  return got;
}
