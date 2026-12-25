// Live Browser only, alongside pick.js. Coordinates here are page CSS pixels,
// independent of the browser tab's zoom. Only a completed drag sends a pick.
(() => {
  let on = false;
  let target, anchor, start, frame;
  let suppressClick = false;
  const host = document.createElement("div");
  host.setAttribute("data-observatory", "measure");
  host.style.cssText = "all:initial!important;position:fixed!important;inset:0!important;pointer-events:none!important;z-index:2147483647!important";
  const root = host.attachShadow({ mode: "open" });

  function part(css) {
    const el = document.createElement("div");
    el.style.cssText = "position:fixed;box-sizing:border-box;" + css;
    root.append(el);
    return el;
  }
  const rose = "#d62a67";
  const outline = part("outline:2px solid " + rose);
  const horizontal = part("background:" + rose);
  const vertical = part("background:" + rose);
  const info = part(
    "color:white;background:#181b25;padding:6px 10px;border-radius:6px;white-space:pre-wrap;" +
    "overflow-wrap:anywhere;font:12px/1.5 ui-monospace,monospace;max-width:calc(100vw - 12px);box-shadow:0 2px 10px #0003",
  );
  const round = (n) => Math.round(n * 10) / 10;
  function place(el, left, top, width, height) {
    Object.assign(el.style, { display: "block", left: left + "px", top: top + "px", width: width + "px", height: height + "px" });
  }
  function show(r, lines) {
    if (!host.isConnected) document.body.append(host);
    info.textContent = lines.join("\n");
    info.style.left = Math.max(6, Math.min(innerWidth - info.offsetWidth - 6, r.left)) + "px";
    const below = r.top + r.height + 8;
    info.style.top = Math.max(6, below + info.offsetHeight + 6 <= innerHeight ? below : r.top - info.offsetHeight - 8) + "px";
  }
  function clear() {
    cancelAnimationFrame(frame);
    host.remove();
    start = target = anchor = null;
  }
  // Center the guide in the overlap. For diagonally separated boxes, join
  // their closest corners with a single right angle.
  function inspect() {
    if (!target?.isConnected || !document.body) return clear();
    const b = target.getBoundingClientRect();
    outline.style.display = horizontal.style.display = vertical.style.display = "none";
    if (!anchor?.isConnected) {
      const s = getComputedStyle(target);
      show(b, [
        target.localName + "   " + round(b.width) + " × " + round(b.height),
        s.fontSize + " / " + s.lineHeight + "   " + s.fontWeight + "   " + s.color,
        "Padding  " + s.padding,
      ]);
      return;
    }
    const a = anchor.getBoundingClientRect();
    place(outline, a.left, a.top, a.width, a.height);
    const left = Math.min(a.right, b.right);
    const right = Math.max(a.left, b.left);
    const top = Math.min(a.bottom, b.bottom);
    const bottom = Math.max(a.top, b.top);
    const x = Math.max(0, right - left);
    const y = Math.max(0, bottom - top);
    if (x) place(horizontal, left, y ? (a.bottom < b.top ? top : bottom) : (top + bottom) / 2, x, 2);
    if (y) place(vertical, x ? (a.right < b.left ? right : left) : (left + right) / 2, top, 2, y);
    show(b, ["Edge gaps   ↔ " + round(x) + " px   ↕ " + round(y) + " px"]);
  }
  function update() {
    cancelAnimationFrame(frame);
    if (target && !start) frame = requestAnimationFrame(inspect);
  }
  function region(e) {
    const x = Math.max(0, Math.min(innerWidth, e.clientX));
    const y = Math.max(0, Math.min(innerHeight, e.clientY));
    const width = Math.abs(x - start.x);
    const height = Math.abs(y - start.y);
    if (width < 5 || height < 5) return null;
    return { x: Math.min(start.x, x), y: Math.min(start.y, y), width, height };
  }
  window.addEventListener("message", (e) => {
    if (e.source !== window || !e.data?.observatory || e.data.type !== "mode") return;
    on = !!e.data.on;
    if (!on) clear();
  });
  window.addEventListener("keydown", (e) => {
    if (!on) return;
    if (e.key === "Escape") {
      if (start) suppressClick = true;
      clear();
    }
    if (e.key === "Alt" && !e.repeat) {
      anchor = target;
      update();
    }
  }, true);
  window.addEventListener("keyup", (e) => {
    if (anchor && e.key === "Alt") {
      anchor = null;
      update();
    }
  }, true);
  window.addEventListener("pointerdown", (e) => {
    suppressClick = false;
    if (!on || e.button !== 0 || !e.isPrimary) return;
    clear();
    start = { x: e.clientX, y: e.clientY, id: e.pointerId };
  }, true);
  window.addEventListener("pointermove", (e) => {
    if (!on || !e.isPrimary) return;
    if (start) {
      if (!(e.buttons & 1)) return clear();
      const r = region(e);
      if (!r) return host.remove();
      horizontal.style.display = vertical.style.display = "none";
      place(outline, r.x, r.y, r.width, r.height);
      show({ left: r.x, top: r.y, height: r.height }, [round(r.width) + " × " + round(r.height)]);
    } else {
      if (!e.altKey) anchor = null;
      target = e.target;
      update();
    }
  }, true);
  window.addEventListener("pointerup", (e) => {
    if (!start || start.id !== e.pointerId) return;
    const rect = region(e);
    clear();
    if (!rect) return;
    suppressClick = true;
    const x = Math.round(rect.x + scrollX);
    const y = Math.round(rect.y + scrollY);
    const w = Math.round(rect.width);
    const h = Math.round(rect.height);
    window.postMessage({
      observatory: true, type: "pick", tag: "region", rect,
      selector: "@region(" + [x, y, w, h].join(",") + ")",
      text: w + " × " + h + " CSS px at page " + x + ", " + y + " in a " + innerWidth + " × " + innerHeight + " viewport",
    }, "*");
  }, true);
  window.addEventListener("click", (e) => {
    if (on) clear();
    if (suppressClick && e.detail > 0) {
      suppressClick = false;
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  }, true);
  window.addEventListener("pointercancel", clear);
  document.addEventListener("mouseleave", clear);
  window.addEventListener("blur", clear);
  window.addEventListener("scroll", update, true);
  window.addEventListener("resize", update);
})();
