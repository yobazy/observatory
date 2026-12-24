// Added by browser.rs to every page the in-app browser loads (a dev server an
// agent started), before the page's own scripts. It keeps what the page says
// went wrong (console errors and warnings, uncaught exceptions, rejected
// promises, failed requests) in a short list, along with what comment mode
// picks, and the app drains both a few times a second (`__observatory.drain`).
// Nothing leaves the page any other way: no network calls, no app API.
(() => {
  if (window.__observatory) return;
  const MAX = 300;
  const logs = [];
  const events = [];
  const now = () => Date.now();

  const show = (v) => {
    if (v instanceof Error) {
      // WebKit's stack is only the frames, without the message.
      const head = `${v.name}: ${v.message}`;
      return v.stack ? (v.stack.includes(v.message) ? v.stack : `${head}\n${v.stack}`) : head;
    }
    if (typeof v === "string") return v;
    try {
      return JSON.stringify(v);
    } catch {
      return String(v);
    }
  };
  const push = (entry) => {
    entry.text = String(entry.text).slice(0, 4000);
    logs.push({ at: now(), ...entry });
    if (logs.length > MAX) logs.shift();
  };

  for (const level of ["error", "warn", "info", "log", "debug"]) {
    const original = console[level];
    console[level] = function (...args) {
      try {
        push({ kind: "console", level, text: args.map(show).join(" ") });
      } catch {}
      return original.apply(this, args);
    };
  }

  addEventListener(
    "error",
    (e) => {
      const el = e.target;
      // A script, stylesheet or image that didn't load.
      if (el && el !== window && (el.src || el.href)) {
        push({ kind: "network", level: "error", text: `Couldn't load ${el.src || el.href}`, url: el.src || el.href });
        return;
      }
      const where = e.filename ? `${e.filename}:${e.lineno}:${e.colno}` : undefined;
      push({ kind: "exception", level: "error", text: e.error ? show(e.error) : e.message, source: where });
    },
    true,
  );
  addEventListener("unhandledrejection", (e) => {
    const text = show(e.reason);
    // The app's own scripts, which Tauri adds to every webview, asking for
    // what this page may not have: the app's noise, not the page's.
    if (/not allowed on window .*webview "browser-\d+"/.test(text)) return;
    push({ kind: "exception", level: "error", text: `Unhandled rejection: ${text}` });
  });

  const originalFetch = window.fetch;
  if (originalFetch) {
    window.fetch = async function (input, init) {
      const url = typeof input === "string" ? input : input && input.url ? input.url : String(input);
      const method = ((init && init.method) || (input && input.method) || "GET").toUpperCase();
      try {
        const res = await originalFetch.apply(this, arguments);
        if (res.status >= 400)
          push({ kind: "network", level: "error", text: `${method} ${url} → ${res.status} ${res.statusText}`, url, method, status: res.status });
        return res;
      } catch (err) {
        push({ kind: "network", level: "error", text: `${method} ${url} failed: ${show(err)}`, url, method });
        throw err;
      }
    };
  }

  const XHR = window.XMLHttpRequest && XMLHttpRequest.prototype;
  if (XHR) {
    const open = XHR.open;
    const send = XHR.send;
    XHR.open = function (method, url) {
      this.__observatory = { method: String(method).toUpperCase(), url: String(url) };
      return open.apply(this, arguments);
    };
    XHR.send = function () {
      const req = this.__observatory;
      if (req)
        this.addEventListener("loadend", () => {
          if (this.status >= 400 || this.status === 0)
            push({
              kind: "network",
              level: "error",
              text: `${req.method} ${req.url} → ${this.status || "failed"}${this.statusText ? " " + this.statusText : ""}`,
              url: req.url,
              method: req.method,
              status: this.status || undefined,
            });
        });
      return send.apply(this, arguments);
    };
  }

  // Comment mode (pick.js, added on demand) posts what's picked to the page
  // itself, since this page has no parent frame: keep it for the app.
  addEventListener("message", (e) => {
    const d = e.data;
    if (e.source !== window || !d || d.observatory !== true) return;
    if (d.type === "design-target" && typeof d.target === "string" && d.target.length <= 400) {
      const previous = events.findIndex(event => event.type === d.type);
      if (previous >= 0) events.splice(previous, 1);
      events.push({ type: d.type, target: d.target });
    }
    if (d.type === "design-change" && [1, 2, 3].includes(d.index) &&
        Array.isArray(d.changes) && d.changes.length <= 30 &&
        d.changes.every(line => typeof line === "string" && line.length <= 4096)) {
      const previous = events.findIndex(event => event.type === d.type && event.index === d.index);
      if (previous >= 0) events.splice(previous, 1);
      events.push({ type: d.type, index: d.index, count: d.changes.length });
    }
    if (d.type === "pick" || d.type === "escape" || d.type === "ready") events.push(d);
  });

  /** How many times `q` appears in the page's text, ignoring case. */
  const count = (q) => {
    if (!q) return 0;
    const text = (document.body && document.body.innerText) || "";
    const hay = text.toLowerCase();
    const needle = q.toLowerCase();
    let n = 0;
    for (let i = hay.indexOf(needle); i >= 0; i = hay.indexOf(needle, i + needle.length)) n++;
    return n;
  };

  Object.defineProperty(window, "__observatory", {
    value: {
      drain: () => ({ logs: logs.splice(0), events: events.splice(0) }),
      find: (q, back) => {
        // WebKit's find selects the next match and scrolls to it.
        const found = q ? window.find(q, false, !!back, true) : false;
        if (!q) getSelection() && getSelection().removeAllRanges();
        return { found, count: count(q) };
      },
    },
  });
})();
