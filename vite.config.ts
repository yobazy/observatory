import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
// @ts-expect-error type error without @types/node package
import process from "node:process";
// @ts-expect-error type error without @types/node package
import { cpSync } from "node:fs";
const host = process.env.TAURI_DEV_HOST;

/** What pdf.js fetches at run time (nebula/pdf.ts). `vite dev` serves these
 *  from node_modules; a build needs its own copy. */
function pdfjsAssets(out: string) {
  return {
    name: "pdfjs-assets",
    apply: "build" as const,
    closeBundle() {
      for (const dir of ["wasm", "standard_fonts", "cmaps", "iccs"]) {
        cpSync(`node_modules/pdfjs-dist/${dir}`, `${out}/pdfjs/${dir}`, {
          recursive: true,
          // Runs a PDF's scripts, which are off here.
          filter: (src: string) => !src.includes("quickjs"),
        });
      }
    },
  };
}

/** The web build (`npm run build:web`, S41): the same app for a browser or a
 *  phone, served by `observatory serve`. Tauri's modules become shims over
 *  its WebSocket (src/web/), and the page can be added to a home screen. */
const WEB = "web";
const tauriShims = [
  { find: /^@tauri-apps\/api\/(core|event|window|webview|app|path)$/, replacement: "/src/web/tauri.ts" },
  { find: /^@tauri-apps\/plugin-[a-z-]+$/, replacement: "/src/web/plugins.ts" },
];

/** The diff library's grammars: the languages listed in diffLangs.ts rather
 *  than all of Shiki's, which would add hundreds of files to the app; and
 *  none of what it can load but the Read view doesn't use (diffUnused.ts). */
const here = (path: string) => decodeURIComponent(new URL(path, import.meta.url).pathname);
const unused = here("./src/components/reader/diffUnused.ts");
const diffGrammars = [
  { find: /^shiki\/langs$/, replacement: here("./src/components/reader/diffLangs.ts") },
  { find: /^(@pierre\/theming\/themes|@pierre\/highlights\/themes\/loader|shiki\/wasm)$/, replacement: unused },
  // Its other highlighter, in the page and in its worker: diffs use Shiki.
  { find: /^\.\/(backends\/highlights|highlights-zyQja1qw)\.js$/, replacement: unused },
];

/** The Mac app's `@tauri-apps/api/core` is src/nebula/routedCore.ts, which
 *  sends a command about another machine's thread over that machine's
 *  connection (S44). Only routedCore.ts itself gets Tauri's own. */
const ROUTED_CORE = "/src/nebula/routedCore.ts";
function routedCore() {
  return {
    name: "routed-core",
    enforce: "pre" as const,
    resolveId(this: { resolve: (id: string, importer?: string, o?: { skipSelf: boolean }) => Promise<unknown> }, source: string, importer?: string) {
      if (source !== "@tauri-apps/api/core" || !importer || importer.includes(ROUTED_CORE)) return null;
      return this.resolve(ROUTED_CORE, importer, { skipSelf: true });
    },
  };
}

function homeScreen() {
  return {
    name: "home-screen",
    transformIndexHtml(html: string) {
      return html
        .replace('content="width=device-width, initial-scale=1.0"', 'content="width=device-width, initial-scale=1.0, viewport-fit=cover"')
        .replace(
          "</head>",
          `    <link rel="manifest" href="/manifest.webmanifest" />
    <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
    <meta name="theme-color" content="#131a2a" />
    <meta name="mobile-web-app-capable" content="yes" />
    <meta name="apple-mobile-web-app-capable" content="yes" />
    <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
    <meta name="apple-mobile-web-app-title" content="Observatory" />
  </head>`,
        );
    },
  };
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => ({
  plugins: [react(), pdfjsAssets(mode === WEB ? "dist-web" : "dist"), ...(mode === WEB ? [homeScreen()] : [routedCore()])],
  // The diff library's worker loads its grammars as they're needed, which
  // takes a module worker.
  worker: { format: "es" as const },
  ...(mode === WEB
    ? { resolve: { alias: [...tauriShims, ...diffGrammars] }, publicDir: "web/public", build: { outDir: "dist-web" } }
    : { resolve: { alias: diffGrammars } }),

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent Vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    // `scripts/sandbox.sh up` picks another, beside a dev build already running.
    port: Number(process.env.OBSERVATORY_DEV_PORT) || 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      // 3. tell Vite to ignore watching `src-tauri`
      ignored: ["**/src-tauri/**"],
    },
  },
}));
