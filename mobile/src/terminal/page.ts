// The terminal's page: xterm, fitted to the view, inside a WebView (an
// iframe on the web build). It talks to the app in JSON messages:
//
//   app → page  {type:"write", data:<base64>}  output, as the daemon sent it
//               {type:"reset"}  {type:"font", size}  {type:"focus"}  {type:"blur"}
//   page → app  {type:"ready"|"resize", cols, rows}
//               {type:"input", data}   what was typed on the keyboard
//               {type:"mode", appCursor}  the program asked for app cursor keys
import { FIT_JS, XTERM_CSS, XTERM_JS } from "./xterm.generated";
import { C } from "@/theme";

export type ToPage =
  | { type: "write"; data: string }
  | { type: "reset" }
  | { type: "font"; size: number }
  | { type: "focus" }
  | { type: "blur" };

export type FromPage =
  | { type: "ready" | "resize"; cols: number; rows: number }
  | { type: "input"; data: string }
  | { type: "mode"; appCursor: boolean };

export function parseFromPage(raw: unknown): FromPage | null {
  try {
    const m = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (!m || typeof m !== "object" || typeof (m as { type?: unknown }).type !== "string") return null;
    return m as FromPage;
  } catch {
    return null;
  }
}

const PAGE_JS = (fontSize: number) => `
(function () {
  var post = function (m) {
    var s = JSON.stringify(m);
    if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(s);
    else if (window.parent !== window) window.parent.postMessage({ observatoryTerminal: s }, "*");
  };
  var term = new Terminal({
    fontFamily: "Menlo, 'SF Mono', ui-monospace, monospace",
    fontSize: ${fontSize},
    lineHeight: 1.1,
    cursorBlink: true,
    scrollback: 5000,
    allowProposedApi: true,
    macOptionIsMeta: true,
    theme: {
      background: "${C.term}", foreground: "${C.text}", cursor: "${C.accent}",
      selectionBackground: "rgba(240,162,139,0.35)",
      black: "#1e2538", brightBlack: "#7f879c",
      red: "${C.error}", brightRed: "#f29ab0",
      green: "${C.done}", brightGreen: "#b2ead0",
      yellow: "${C.amber}", brightYellow: "#f7d08a",
      blue: "${C.running}", brightBlue: "#c4d2ff",
      magenta: "#c9a3ff", brightMagenta: "#ddc4ff",
      cyan: "#8fd0e0", brightCyan: "#b7e6f0",
      white: "${C.muted}", brightWhite: "${C.text}"
    }
  });
  var fit = new FitAddon.FitAddon();
  term.loadAddon(fit);
  term.open(document.getElementById("t"));
  var last = "";
  var size = function (type) {
    try { fit.fit(); } catch (e) {}
    var now = term.cols + "x" + term.rows;
    if (type === "ready" || now !== last) { last = now; post({ type: type, cols: term.cols, rows: term.rows }); }
  };
  var appCursor = false;
  term.onData(function (d) { post({ type: "input", data: d }); });
  term.onWriteParsed(function () {
    var on = !!(term.modes && term.modes.applicationCursorKeysMode);
    if (on !== appCursor) { appCursor = on; post({ type: "mode", appCursor: on }); }
  });
  var b64 = function (s) {
    var bin = atob(s), out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  };
  var receive = function (raw) {
    var m;
    try { m = typeof raw === "string" ? JSON.parse(raw) : raw; } catch (e) { return; }
    if (!m) return;
    if (m.type === "write") term.write(b64(m.data));
    else if (m.type === "reset") term.reset();
    else if (m.type === "font") { term.options.fontSize = m.size; size("resize"); }
    else if (m.type === "focus") term.focus();
    else if (m.type === "blur") term.blur();
  };
  window.addEventListener("message", function (e) {
    var d = e.data;
    receive(d && d.observatoryTerminal !== undefined ? d.observatoryTerminal : d);
  });
  document.addEventListener("message", function (e) { receive(e.data); });
  window.addEventListener("resize", function () { size("resize"); });
  if (window.visualViewport) window.visualViewport.addEventListener("resize", function () { size("resize"); });
  setTimeout(function () { size("ready"); }, 0);
})();
`;

/** The whole page, xterm inlined. */
export function terminalHtml(fontSize: number): string {
  return `<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no">
<style>${XTERM_CSS}
html, body { margin: 0; height: 100%; background: ${C.term}; overflow: hidden; }
#t { position: absolute; inset: 4px 2px 0 6px; }
.xterm-viewport { overscroll-behavior: contain; }
</style></head><body><div id="t"></div>
<script>${XTERM_JS}</script><script>${FIT_JS}</script><script>${PAGE_JS(fontSize)}</script>
</body></html>`;
}
