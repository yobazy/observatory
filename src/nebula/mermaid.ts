// Mermaid diagrams in a previewed Markdown doc: each ```mermaid block drawn
// as SVG. Mermaid loads only when a doc has one (it's big), runs in strict
// mode, and its SVG is sanitized the way Orca's mermaid-sanitize.ts does it
// (MIT, Lovecast Inc.; THIRD_PARTY_NOTICES.md): HTML labels kept, form
// controls and scripts out.
import DOMPurify, { type Config } from "dompurify";

const SVG_SANITIZE: Config = {
  USE_PROFILES: { html: true, svg: true, mathMl: true },
  FORBID_TAGS: ["form", "input", "button", "select", "textarea", "datalist", "option", "optgroup", "fieldset", "legend", "label", "output"],
  ADD_TAGS: ["foreignobject"],
  ADD_ATTR: ["dominant-baseline"],
  HTML_INTEGRATION_POINTS: { foreignobject: true },
};

let loaded: Promise<typeof import("mermaid").default> | null = null;
let seq = 0;

function mermaid(dark: boolean) {
  loaded ??= import("mermaid").then((m) => m.default);
  return loaded.then((m) => {
    // The app's own colours, so a diagram sits in the doc like the rest of it.
    const css = getComputedStyle(document.documentElement);
    const v = (name: string, or: string) => css.getPropertyValue(name).trim() || or;
    m.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      suppressErrorRendering: true,
      // What a diagram's text may not set, in a directive or its front matter:
      // Mermaid's own list, and all that ends up in a stylesheet.
      secure: ["secure", "securityLevel", "startOnLoad", "maxTextSize", "suppressErrorRendering", "maxEdges", "themeCSS", "themeVariables", "fontFamily", "altFontFamily", "dompurifyConfig"],
      theme: "base",
      fontFamily: "inherit",
      themeVariables: {
        darkMode: dark,
        background: v("--panel", dark ? "#121726" : "#f6f5f1"),
        primaryColor: v("--raised", dark ? "#1e2538" : "#e2e0d8"),
        primaryTextColor: v("--text", dark ? "#efeadf" : "#121726"),
        primaryBorderColor: v("--muted", "#b7b3a8"),
        secondaryColor: v("--night", dark ? "#0f1320" : "#eceae4"),
        tertiaryColor: v("--panel", dark ? "#121726" : "#f6f5f1"),
        lineColor: v("--muted", "#b7b3a8"),
        edgeLabelBackground: v("--panel", dark ? "#121726" : "#f6f5f1"),
        fontSize: "13px",
      },
    });
    return m;
  });
}

/** How long a picture in a label has to load, before it's drawn without. */
const PICTURE_MS = 4000;

/** Mermaid draws in the page to measure, stylesheet and all, and leaves it
 *  there when a diagram is broken: drawn in a box that always goes, as wide
 *  as the doc, which a Gantt chart fills. It waits on the pictures in labels,
 *  for good if one never answers, and every diagram after with it. */
async function svgOf(m: Awaited<ReturnType<typeof mermaid>>, text: string, width: number): Promise<string> {
  const box = document.createElement("div");
  box.style.cssText = `position:fixed;left:-9999px;top:0;width:${width}px;visibility:hidden;contain:paint`;
  document.body.append(box);
  const late = window.setTimeout(() => box.querySelectorAll("img").forEach((i) => i.complete || (i.src = "data:,")), PICTURE_MS);
  try {
    return (await m.render(`obs-mermaid-${++seq}`, text, box)).svg;
  } finally {
    window.clearTimeout(late);
    box.remove();
  }
}

/** Draw every ```mermaid block under `root`. A block that doesn't parse
 *  stays as its code, with the error under it. */
export async function drawDiagrams(root: HTMLElement, dark: boolean): Promise<void> {
  const blocks = [...root.querySelectorAll<HTMLElement>("pre > code.language-mermaid")];
  if (!blocks.length) return;
  const m = await mermaid(dark);
  // A doc that isn't laid out yet has no width to go by.
  const width = root.clientWidth ? Math.max(480, root.clientWidth) : 1200;
  for (const code of blocks) {
    const pre = code.parentElement!;
    if (!pre.isConnected) continue;
    try {
      const svg = await svgOf(m, code.textContent ?? "", width);
      const fig = document.createElement("section");
      fig.className = "md-diagram";
      // A diagram has a stylesheet of its own, which its text can add to: in
      // here it styles the diagram and nothing else in the app.
      fig.attachShadow({ mode: "open" }).innerHTML = `<style>svg{max-width:100%;height:auto}</style>${DOMPurify.sanitize(svg, SVG_SANITIZE)}`;
      pre.replaceWith(fig);
    } catch (e) {
      const why = document.createElement("p");
      why.className = "md-diagram-error";
      why.textContent = `This diagram didn't draw: ${e instanceof Error ? e.message.split("\n")[0] : String(e)}`;
      pre.after(why);
    }
  }
}
