// Page-local drafts. No filesystem or native API. Only send changes the user
// typed, never the original page copy, form values or arbitrary attributes.
(() => {
  const drafts = [null, new Map(), new Map(), new Map()];
  let index = 0, active = false, selected, inline;
  const valid = (n) => Number.isInteger(n) && n >= 1 && n <= 3;
  const host = document.createElement("div");
  host.dataset.observatory = "design";
  host.style.cssText = "all:initial!important;position:fixed!important;inset:0!important;pointer-events:none!important;z-index:2147483647!important";
  const root = host.attachShadow({ mode: "open" });
  // Keep typing in the inspector out of the page's bubbling shortcuts.
  root.addEventListener("keydown", event => event.stopPropagation());
  root.addEventListener("keyup", event => event.stopPropagation());
  const style = document.createElement("style");
  style.textContent = `
    * { box-sizing:border-box; font:13px/1.4 -apple-system,system-ui,sans-serif }
    aside, textarea { position:fixed; pointer-events:auto; background:white; color:#202434; border:1px solid #cbd0df; border-radius:12px; box-shadow:0 8px 32px #121a3930 }
    aside { width:min(260px,96vw); max-height:95vh; overflow:auto; padding:12px; top:2vh; right:2vw }
    header,footer,label { display:flex; align-items:center; justify-content:space-between; gap:6px }
    strong { font-weight:600; white-space:nowrap; overflow:hidden; text-overflow:ellipsis }
    label { margin:6px 0 }
    input,button,textarea { border:1px solid #d8dce4; border-radius:6px; padding:5px 7px; color:inherit; background:white }
    input { width:58%; min-width:0 }
    input:invalid { border-color:#cb3850 }
    button { background:#f6f7fa; cursor:pointer }
    button:hover { background:#e4e9ff }
    footer { padding-top:6px }
    small { display:block; color:#59657c; font-size:12px; margin:5px 0 10px }
    div { position:fixed; outline:2px solid #4661eb; background:#4661eb08 }
    textarea { color:#202434; outline:2px solid #4661eb; resize:none }
  `;
  const box = document.createElement("div");
  const panel = document.createElement("aside");
  root.append(style, box, panel);
  function selector(el) {
    const parts = [];
    for (let node = el; node && node !== document.body; node = node.parentElement) {
      if (/^[a-zA-Z][\w-]{0,36}$/.test(node.id) && !/token|auth|session|password|secret/i.test(node.id)
        && document.querySelectorAll("#" + node.id).length === 1) {
        parts.unshift("#" + node.id);
        break;
      }
      const siblings = [...node.parentElement.children].filter((other) => other.localName === node.localName);
      parts.unshift(node.localName + (siblings.length > 1 ? ":nth-of-type(" + (siblings.indexOf(node) + 1) + ")" : ""));
    }
    if (!parts[0]?.startsWith("#")) parts.unshift("body");
    return parts.join(" > ").slice(-400);
  }
  const describe = (n) => {
    const changes = [];
    for (const [el, edits] of drafts[n]) {
      const values = [...edits].map(([name, edit]) => name + ": " + JSON.stringify(edit.value));
      if (edits.size && el.isConnected) changes.push(selector(el) + " → " + values.join(", "));
    }
    return changes;
  };
  const announce = (n) => {
    window.postMessage({ observatory: true, type: "design-change", index: n, changes: describe(n) }, "*");
  };
  // A shorthand like "padding" may have replaced just one inline longhand.
  // Remember each side separately, including its priority.
  function longhands(name) {
    if (name === "padding" || name === "margin") return ["top","right","bottom","left"].map(side => name + "-" + side);
    if (name === "gap") return ["row-gap", "column-gap"];
    if (name === "border-radius") return ["top-left","top-right","bottom-left","bottom-right"].map(corner => "border-" + corner + "-radius");
    return [name];
  }
  // Revert only what we still own. A framework may have re-rendered a node.
  function restore(el, edits) {
    for (const [name, edit] of edits) {
      if (name === "text") {
        if (edit.node.data === edit.value) edit.node.data = edit.before;
      } else {
        for (const part of edit.parts) {
          if (el.style.getPropertyValue(part.name) === part.applied && el.style.getPropertyPriority(part.name) === "important") {
            el.style.setProperty(part.name, part.before, part.priority);
          }
        }
      }
    }
    if (!edits.hadStyle && el.style.length === 0) el.removeAttribute("style");
  }
  function apply(el, name, edit) {
    if (name === "text") {
      edit.before = edit.node.data;
      edit.node.data = edit.value;
    } else {
      edit.parts = longhands(name).map(key => ({
        name: key, before: el.style.getPropertyValue(key), priority: el.style.getPropertyPriority(key),
      }));
      el.style.setProperty(name, edit.value, "important");
      for (const part of edit.parts) part.applied = el.style.getPropertyValue(part.name);
    }
  }
  function change(el, name, value) {
    if (!active || el !== selected || !el.isConnected) return;
    if (name === "text" && (el.childNodes.length !== 1 || el.firstChild.nodeType !== Node.TEXT_NODE)) return;
    let edits = drafts[index].get(el);
    if (!edits) {
      if (drafts[index].size >= 30) {
        add(panel, "small", "Draft full. Reset an element to edit another.");
        return;
      }
      edits = new Map();
      edits.hadStyle = el.hasAttribute("style");
      drafts[index].set(el, edits);
    }
    const previous = edits.get(name);
    if (previous) restore(el, Object.assign(new Map([[name, previous]]), { hadStyle: edits.hadStyle }));
    if ((name === "text" && value !== el.textContent) || (name !== "text" && value)) {
      const edit = { value, node: el.firstChild };
      apply(el, name, edit);
      edits.set(name, edit);
    } else edits.delete(name);
    if (!edits.size) drafts[index].delete(el);
    announce(index);
    position();
  }
  function position() {
    if (!selected) return;
    const r = selected.getBoundingClientRect();
    Object.assign(box.style, { left:r.left+"px", top:r.top+"px", width:r.width+"px", height:r.height+"px" });
    if (inline) {
      const width = Math.min(innerWidth, Math.max(160, r.width));
      Object.assign(inline.style, { width:width+"px", height:Math.max(50, r.height)+"px",
        left:Math.max(0, Math.min(r.left, innerWidth-width))+"px", top:Math.max(0, Math.min(r.top, innerHeight-50))+"px" });
    }
  }
  function close() {
    selected = null;
    window.postMessage({ observatory: true, type: "design-target", target: "" }, "*");
    const old = inline;
    inline = null;
    old?.remove();
    panel.replaceChildren();
    host.remove();
  }
  function add(parent, tag, text) {
    const item = document.createElement(tag);
    item.textContent = text;
    parent.append(item);
    return item;
  }
  function replaceStyles(el, styles) {
      const current = index;
      for (const n of [1,2,3]) {
        const edits = drafts[n].get(el);
        if (edits && n === current) restore(el, edits);
        const next = new Map();
        next.hadStyle = el.hasAttribute("style");
        if (edits?.has("text")) next.set("text", edits.get("text"));
        Object.entries(styles[n - 1]).forEach(([name, value]) => {
          next.set(name, { value });
        });
        drafts[n].set(el, next);
        if (n === current) next.forEach((edit, name) => apply(el, name, edit));
        announce(n);
      }
      inspect(el);
  }
  function inspect(el, direct = false) {
    close();
    selected = el;
    document.body.append(host);
    const rect = el.getBoundingClientRect();
    panel.style.left = rect.left + rect.width/2 > innerWidth/2 ? "2vw" : "auto";
    const header = add(panel, "header", "");
    add(header, "strong", selector(el)).title = selector(el);
    add(header, "button", "Close").onclick = close;
    add(panel, "small", "Draft " + "ABC"[index - 1] + " · " + Math.round(rect.width) + " × " + Math.round(rect.height) + " px");
    const computed = getComputedStyle(el);
    const editable = canEditText(el);
    window.postMessage({ observatory: true, type: "design-target", target: selector(el) }, "*");
    if (editable) {
      const field = add(add(panel, "label", "Text"), "input", "");
      field.value = el.textContent;
      field.maxLength = 500;
      field.oninput = () => change(el, "text", field.value);
      if (direct) {
        panel.hidden = true;
        const start = field.value;
        inline = add(root, "textarea", "");
        inline.setAttribute("aria-label", "Edit text");
        inline.value = start;
        inline.maxLength = 500;
        inline.oninput = () => change(el, "text", inline.value);
        inline.onkeydown = (event) => {
          if (event.isComposing) return;
          if (event.key === "Escape") change(el, "text", start);
          if (event.key === "Enter" && event.shiftKey || !["Enter", "Escape"].includes(event.key)) return;
          event.preventDefault();
          close();
        };
        inline.onblur = close;
        position();
        inline.focus();
        inline.select();
        return;
      }
    }
    panel.hidden = false;
    for (const [title, name] of [
      ["Size", "font-size"], ["Weight", "font-weight"], ["Line height", "line-height"],
      ["Tracking", "letter-spacing"], ["Text color", "color"], ["Fill", "background-color"],
      ["Padding", "padding"], ["Margin", "margin"], ["Gap", "gap"], ["Radius", "border-radius"],
    ]) {
      const field = add(add(panel, "label", title), "input", "");
      field.maxLength = 96;
      field.value = drafts[index].get(el)?.get(name)?.value ?? computed.getPropertyValue(name);
      field.oninput = () => {
        let value = field.value.trim();
        if (/^-?\d+(\.\d+)?$/.test(value) && !["font-weight", "line-height"].includes(name)) value += "px";
        const valid = !value || safeStyle(name, value);
        field.setCustomValidity(valid ? "" : "Use a CSS value");
        if (valid) change(el, name, value);
      };
    }
    const generate = add(panel, "button", "Try 3 styles");
    generate.onclick = () => {
      const existing = drafts.slice(1).some((draft) => draft.has(el));
      if (existing && generate.textContent !== "Replace styles on this element?") {
        generate.textContent = "Replace styles on this element?";
        return;
      }
      if (drafts.slice(1).some((d) => d.size >= 30 && !d.has(el))) {
        generate.textContent = "A draft is full";
        return;
      }
      const styles = [
        ["#1b2443", "#f0f3ff", "6px", "500", "12px 18px"],
        ["#ffffff", "#174637", "24px", "650", "14px 22px"],
        ["#391833", "#ffd093", "0px", "800", "20px 24px"],
      ];
      const keys = ["color","background-color","border-radius","font-weight","padding"];
      replaceStyles(el, styles.map(row => Object.fromEntries(keys.map((key,i) => [key,row[i]]))));
    };
    const footer = add(panel, "footer", "");
    const parent = el.parentElement;
    if (parent && parent !== document.body) add(footer, "button", "Select parent").onclick = () => inspect(parent);
    add(footer, "button", "Reset element").onclick = () => {
      const edits = drafts[index].get(el);
      if (edits) restore(el, edits);
      drafts[index].delete(el);
      announce(index);
      inspect(el);
    };
    position();
  }
  function block(e) {
    if (!active || e.target === host) return false;
    e.preventDefault();
    e.stopImmediatePropagation();
    return true;
  }
  for (const type of ["pointerdown","pointerup","mousedown","mouseup","submit","dblclick"]) {
    window.addEventListener(type, block, true);
  }
  window.addEventListener("click", (e) => {
    if (!block(e)) return;
    const el = e.target;
    if (el instanceof HTMLElement && document.body.contains(el) && el !== document.body) inspect(el, e.detail === 2);
    else close();
  }, true);
  window.addEventListener("keydown", (e) => {
    if (selected && !inline && e.key === "Escape") close();
  }, true);
  window.addEventListener("scroll", position, true);
  window.addEventListener("resize", position);
  // A framework can update the same text node or rewrite only one side
  // of a shorthand. Drop that edit and restore only the sides still ours.
  function reconcile() {
    if (!index) return;
    for (const [el, edits] of drafts[index]) {
      for (const [name, edit] of edits) {
        const current = name === "text"
          ? el.firstChild === edit.node && edit.node.data === edit.value
          : edit.parts.every(p => el.style.getPropertyValue(p.name) === p.applied &&
              el.style.getPropertyPriority(p.name) === "important");
        if (!current) {
          restore(el, Object.assign(new Map([[name, edit]]), { hadStyle: edits.hadStyle }));
          edits.delete(name);
        }
      }
      if (!edits.size) drafts[index].delete(el);
    }
  }
  function control(d) {
    if (d.type === "design-clear") {
      for (const n of [1,2,3]) {
        if (d.index != null && n !== d.index) continue;
        if (n === index) { close(); drafts[n].forEach((edits, el) => restore(el, edits)); }
        drafts[n].clear();
        announce(n);
      }
    }
    if (d.type !== "design" || !(d.index === 0 || valid(d.index))) return;
    reconcile();
    if (d.index !== index) {
      close();
      drafts[index]?.forEach((edits, el) => restore(el, edits));
      index = d.index;
      drafts[index]?.forEach((edits, el) => {
        edits.hadStyle = el.hasAttribute("style");
        edits.forEach((edit, name) => apply(el, name, edit));
      });
    }
    active = !!d.on && index !== 0;
    if (!active) close();
    for (const n of [1,2,3]) announce(n);
  }
  // A single synchronous transaction lets the host read the final keystroke
  // without depending on the timing of the event drain.
  // Serialize only the edited properties. Resolve the entire set before
  // changing the preview so a stale page cannot receive a partial draft.
  const editableStyles = new Set(["font-size", "font-weight", "line-height", "letter-spacing",
    "color", "background-color", "padding", "margin", "gap", "border-radius"]);
  function canEditText(el) {
    return el.childNodes.length === 1 && el.firstChild.nodeType === Node.TEXT_NODE
      && el.textContent.length <= 500 && !el.closest("input,textarea,select,option,script,style,code,pre,[contenteditable]");
  }
  function safeStyle(key, value) {
    return editableStyles.has(key) && typeof value === "string" && value.length <= 96 &&
      !/[;{}\\]|url\s*\(/i.test(value) && CSS.supports(key, value);
  }
  function exportDrafts() {
    reconcile();
    return drafts.slice(1).map(draft => [...draft].map(([el, edits]) => ({
      selector: selector(el), tag: el.localName,
      fields: Object.fromEntries([...edits].map(([k, v]) => [k, v.value])),
    })));
  }
  function resolveEntry(entry) {
    const { selector: path, tag, fields } = entry;
    if (typeof path !== "string" || !path || path.length > 400) throw Error("Invalid target");
    const nodes = document.querySelectorAll(path);
    const el = nodes[0];
    if (nodes.length !== 1 || !(el instanceof HTMLElement) || el.localName !== tag ||
        !document.body.contains(el) || el === document.body || ours(el) || selector(el) !== path)
      throw Error("A saved target has changed. Open the same page and try again.");
    const changes = new Map();
    for (const [name, value] of Object.entries(fields)) {
      const ok = name === "text" ? canEditText(el) && typeof value === "string" && value.length <= 500 : safeStyle(name, value);
      if (!ok) throw Error("Unsupported draft value");
      changes.set(name, { value, node: el.firstChild });
    }
    if (!changes.size) throw Error("Empty edit");
    return [el, changes];
  }
  function ours(el) { return !!el.closest("[data-observatory]"); }
  function importDrafts(sets) {
    if (!Array.isArray(sets) || sets.length !== 3) throw Error("Invalid draft");
    const next = sets.map(entries => {
      if (!Array.isArray(entries) || entries.length > 30) throw Error("Invalid draft size");
      const draft = new Map(entries.map(resolveEntry));
      if (draft.size !== entries.length) throw Error("Duplicate draft target");
      return draft;
    });
    const state = { type: "design", index, on: active };
    control({ type: "design", index: 0, on: false });
    for (const n of [1,2,3]) drafts[n] = next[n - 1];
    control(state);
  }
  window.__observatoryDesignAction = (request) => {
    try {
      if (request.action === "save") return JSON.stringify({ drafts: exportDrafts() });
      if (request.action === "restore") importDrafts(request.drafts);
      else if (request.action === "styles") {
        if (!selected?.isConnected || selector(selected) !== request.target || !active)
          throw Error("Select the original element again.");
        if (!Array.isArray(request.styles) || request.styles.length !== 3 ||
            request.styles.some(style => !Object.keys(style).length ||
              !Object.entries(style).every(([k, v]) => safeStyle(k, v))))
          throw Error("Invalid generated styles");
        if (drafts.slice(1).some(d => d.size >= 30 && !d.has(selected))) throw Error("A draft is full");
        replaceStyles(selected, request.styles);
      } else throw Error("Unknown design action");
      return JSON.stringify({ ok: true });
    } catch (error) {
      return JSON.stringify({ error: String(error.message).slice(0, 160) });
    }
  };
  let route = location.href;
  window.__observatoryDraft = (on, n, clear) => {
    if (route !== location.href) {
      control({ type: "design-clear" });
      route = location.href;
    }
    if (clear) control({ type: "design-clear", index: n });
    control({ type: "design", on, index: n });
    return JSON.stringify(n ? describe(n) : []);
  };
  window.addEventListener("message", (e) => {
    if (e.source === window && e.data?.observatory === true) control(e.data);
  });
  new MutationObserver(() => {
    if (selected && !selected.isConnected) close();
    for (const n of [1,2,3]) {
      const before = drafts[n].size;
      for (const [el, edits] of drafts[n]) {
        if (!el.isConnected || (edits.has("text") && edits.get("text").node !== el.firstChild)) {
          if (n === index) restore(el, edits);
          drafts[n].delete(el);
        }
      }
      if (before !== drafts[n].size) announce(n);
    }
  }).observe(document, { childList:true, subtree:true });
  for (const n of [1,2,3]) announce(n);
})();
