// Comment mode in a mockup preview: added to the page by preview.rs only
// when the preview asks for it (?pick=1), so a page shown normally gets only
// links.js. Outlines what the pointer is on, and a click picks it instead
// of acting on it: the element's selector and text go to Observatory, which
// asks what should change. Pins for the comments already made come back the
// other way and are drawn over the page. Talks only through postMessage; the
// page runs sandboxed, with no access to the app.
(() => {
  const app = window.parent;
  const send = (msg) => app.postMessage({ observatory: true, ...msg }, "*");

  const layer = document.createElement("div");
  layer.setAttribute("data-observatory", "");
  layer.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:2147483647";
  const box = document.createElement("div");
  box.style.cssText =
    "position:fixed;border:2px solid #3d5bd9;background:rgba(61,91,217,.08);border-radius:3px;display:none;transition:all 60ms";
  layer.appendChild(box);
  const mount = () => document.body && !layer.isConnected && document.body.appendChild(layer);

  const ours = (el) => el && el.closest && el.closest("[data-observatory]");
  // The in-app browser turns comment mode off without reloading the page.
  let on = true;

  // Words that mark a value as a secret, never sent as it is.
  const SECRET = /access_token|auth_token|api_?key|client_secret|oauth_state|x-amz-|session_?id|csrf|secret|passw(or)?d|bearer/i;
  // Class names a build tool generated, which change from build to build.
  const hashed = (c) => /^css-[a-z0-9]+$/i.test(c) || (/^[A-Za-z0-9_-]{12,}$/.test(c) && /\d/.test(c) && /[A-Z]/.test(c));
  const stable = (c) => /^[a-zA-Z][\w-]*$/.test(c) && c.length <= 60 && !hashed(c) && !SECRET.test(c);
  const unique = (sel) => {
    try {
      return document.querySelectorAll(sel).length === 1;
    } catch {
      return false;
    }
  };

  /** A selector that finds `el` again and survives a rebuild: its id when
   *  it's unique, else tags with up to two hand-written classes and
   *  positions among same-tag siblings, from the element up until the path
   *  is unique (at most 10 steps). */
  // Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.): src/main/browser/element-grab/
  function selector(el) {
    const parts = [];
    for (let node = el; node && node.nodeType === 1 && node !== document.documentElement; node = node.parentElement) {
      if (node.id && !SECRET.test(node.id) && unique("#" + CSS.escape(node.id))) {
        parts.unshift("#" + CSS.escape(node.id));
        break;
      }
      let part = node.tagName.toLowerCase();
      const cls = [...node.classList].filter(stable).slice(0, 2);
      if (cls.length) part += cls.map((c) => "." + CSS.escape(c)).join("");
      const parent = node.parentElement;
      if (parent) {
        const same = [...parent.children].filter((c) => c.tagName === node.tagName);
        if (same.length > 1) part += `:nth-of-type(${same.indexOf(node) + 1})`;
      }
      parts.unshift(part);
      if (node === document.body || parts.length >= 10 || unique(parts.join(" > "))) break;
    }
    return parts.join(" > ");
  }

  const STYLES = [
    "display", "position", "width", "height", "margin", "padding", "color", "background-color",
    "border", "border-radius", "font-family", "font-size", "font-weight", "line-height", "text-align", "z-index",
  ];
  function styles(el) {
    const cs = getComputedStyle(el);
    const out = {};
    for (const p of STYLES) out[p] = cs.getPropertyValue(p);
    return out;
  }

  const oneLine = (s, n) => {
    const t = (s || "").replace(/\s+/g, " ").trim();
    return t.length > n ? t.slice(0, n - 1) + "…" : t;
  };

  /** Text on the elements beside it, nearest first. */
  function nearby(el) {
    const out = [];
    let prev = el.previousElementSibling;
    let next = el.nextElementSibling;
    for (let i = 0; i < 40 && out.length < 6 && (prev || next); i++) {
      for (const s of [prev, next]) {
        if (!s || ours(s)) continue;
        const t = oneLine(s.innerText, 120);
        if (t) out.push(t);
      }
      prev = prev && prev.previousElementSibling;
      next = next && next.nextElementSibling;
    }
    if (!out.length && el.parentElement && el.parentElement !== document.body) {
      const t = oneLine(el.parentElement.innerText, 120);
      if (t) out.push(t);
    }
    return out;
  }

  /** Its accessibility role and name, as a screen reader would read them. */
  function a11y(el) {
    const role = el.getAttribute("role") || el.tagName.toLowerCase();
    let name = el.getAttribute("aria-label") || "";
    const by = el.getAttribute("aria-labelledby");
    if (!name && by)
      name = by
        .split(/\s+/)
        .slice(0, 8)
        .map((id) => document.getElementById(id))
        .filter(Boolean)
        .map((n) => n.innerText)
        .join(" ");
    if (!name && /^(button|a|label|summary|option)$/i.test(el.tagName)) name = el.innerText || "";
    if (!name) name = el.getAttribute("title") || el.getAttribute("alt") || "";
    return { role, name: oneLine(name, 100) };
  }

  const ATTRS = /^(id|class|name|type|role|href|src|alt|title|placeholder|for|action|method|aria-[\w-]+)$/;
  /** Its attributes worth a look, values as they are; the app redacts. Never
   *  a field's value, or data-* attributes. */
  function attrs(el) {
    const out = {};
    for (const a of el.attributes) if (ATTRS.test(a.name)) out[a.name] = a.value.slice(0, 300);
    if (el.tagName === "INPUT" && /password/i.test(el.type || "")) out.type = "password";
    return out;
  }

  /** The React components it sits in, outermost first, and where it was
   *  made: `_debugSource` before React 19, `_debugStack` (a stack to parse,
   *  app side) from 19 on. Nothing when the page isn't a React app. */
  function react(el) {
    const key = Object.keys(el).find((k) => k.startsWith("__reactFiber$") || k.startsWith("__reactInternalInstance$"));
    if (!key) return null;
    const names = [];
    let source = null;
    let stack = null;
    for (let f = el[key], i = 0; f && i < 35 && names.length < 8; f = f.return, i++) {
      const t = f.type;
      if (t && typeof t !== "string") {
        const n = t.displayName || t.name || (t.render && (t.render.displayName || t.render.name)) || (t.type && (t.type.displayName || t.type.name));
        if (n && n.length > 2 && !names.includes(n)) names.push(n);
      }
      if (!source && f._debugSource) source = `${f._debugSource.fileName}:${f._debugSource.lineNumber}`;
      if (!stack && f._debugStack && f._debugStack.stack) stack = String(f._debugStack.stack).slice(0, 3000);
    }
    return { components: names.reverse(), source, stack };
  }

  /** What the element says: its text, a button's caption, or for a field
   *  its placeholder. Never what's typed into a field. */
  function label(el) {
    const caption = /^(submit|button|reset)$/i.test(el.type || "") ? el.value : "";
    const text = (el.innerText || caption || el.getAttribute("placeholder") || el.getAttribute("aria-label") || el.getAttribute("alt") || "")
      .replace(/\s+/g, " ")
      .trim();
    return text.length > 80 ? text.slice(0, 77) + "…" : text;
  }

  function place(node, el) {
    const r = el.getBoundingClientRect();
    node.style.left = r.left - 2 + "px";
    node.style.top = r.top - 2 + "px";
    node.style.width = r.width + 4 + "px";
    node.style.height = r.height + 4 + "px";
  }

  document.addEventListener(
    "mousemove",
    (e) => {
      mount();
      const el = e.target;
      if (!on || (app === window && e.buttons) || !el || ours(el) || el === document.documentElement) return (box.style.display = "none");
      box.style.display = "block";
      place(box, el);
    },
    true,
  );
  document.addEventListener("mouseleave", () => (box.style.display = "none"));

  // A click picks; nothing on the page acts on it.
  const swallow = (e) => {
    if (!on || ours(e.target)) return;
    e.preventDefault();
    e.stopPropagation();
  };
  for (const type of ["mousedown", "mouseup", "pointerdown", "pointerup", "dblclick", "submit"]) {
    document.addEventListener(type, swallow, true);
  }
  document.addEventListener(
    "click",
    (e) => {
      if (!on) return;
      swallow(e);
      const el = e.target;
      if (!el || ours(el) || el === document.documentElement) return;
      const r = el.getBoundingClientRect();
      // Hide the outline so the app's screenshot of the element is clean.
      box.style.display = "none";
      let extra = {};
      try {
        extra = { styles: styles(el), nearby: nearby(el), a11y: a11y(el), attrs: attrs(el), react: react(el) };
      } catch {
        // A page that breaks these still gets its pick.
      }
      send({
        type: "pick",
        selector: selector(el),
        tag: el.tagName.toLowerCase(),
        text: label(el),
        rect: { x: r.left, y: r.top, width: r.width, height: r.height },
        ...extra,
      });
    },
    true,
  );
  document.addEventListener("keydown", (e) => on && e.key === "Escape" && send({ type: "escape" }), true);

  // Pins for the comments made so far: numbered, where each element is.
  let pins = [];
  const drawn = [];
  function pinRect(pin) {
    const region = /^@region\((-?\d+),(-?\d+),(\d+),(\d+)\)$/.exec(pin.selector);
    if (region) {
      const [, x, y, w, h] = region.map(Number);
      const right = x + w - scrollX;
      const top = y - scrollY;
      if (right < 0 || right - w > innerWidth || top > innerHeight || top + h < 0) return null;
      return { right, top };
    }
    return document.querySelector(pin.selector)?.getBoundingClientRect();
  }
  function draw() {
    mount();
    drawn.splice(0).forEach((d) => d.remove());
    for (const pin of pins) {
      let r = null;
      try {
        r = pinRect(pin);
      } catch {}
      if (!r) continue;
      const dot = document.createElement("div");
      dot.textContent = String(pin.n);
      dot.style.cssText =
        "position:fixed;min-width:20px;height:20px;padding:0 5px;box-sizing:border-box;border-radius:10px;" +
        "font:600 11px/20px -apple-system,system-ui,sans-serif;text-align:center;color:#fff;box-shadow:0 1px 4px rgba(0,0,0,.3);" +
        `background:${pin.sent ? "#8a93a8" : "#3d5bd9"};left:${Math.min(innerWidth - 26, Math.max(2, r.right - 12))}px;top:${Math.min(innerHeight - 22, Math.max(2, r.top - 10))}px`;
      layer.appendChild(dot);
      drawn.push(dot);
    }
  }
  window.addEventListener("message", (e) => {
    if (e.source !== app || !e.data || e.data.observatory !== true) return;
    if (e.data.type === "mode") {
      on = !!e.data.on;
      if (!on) box.style.display = "none";
    } else if (e.data.type === "pins") {
      pins = e.data.pins || [];
      draw();
    }
  });
  window.addEventListener("scroll", draw, true);
  window.addEventListener("resize", draw);
  window.addEventListener("load", () => {
    mount();
    send({ type: "ready" });
  });
  if (document.readyState === "complete") send({ type: "ready" });
})();
