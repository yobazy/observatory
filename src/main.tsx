// First: the stores read storage as they load.
import "./nebula/ownStorage";
import React from "react";
import ReactDOM from "react-dom/client";
// The interface face, as in Orca: Geist (OFL 1.1, © Vercel), every weight in one file.
import "@fontsource-variable/geist/wght.css";
import "@fontsource/jetbrains-mono/400.css";
import "@fontsource/jetbrains-mono/700.css";
// The leads' chat rows (ProjectChat.tsx): a pixel face for their names. OFL.
import "@fontsource/pixelify-sans/latin-500.css";
import "@fontsource/pixelify-sans/latin-700.css";
// The other terminal faces (termfont.ts), Latin only: each loads on first use.
import "@fontsource/ibm-plex-mono/latin-400.css";
import "@fontsource/ibm-plex-mono/latin-700.css";
import "@fontsource/geist-mono/latin-400.css";
import "@fontsource/geist-mono/latin-700.css";
import "@fontsource/commit-mono/latin-400.css";
import "@fontsource/commit-mono/latin-700.css";
import "@fontsource/iosevka/latin-400.css";
import "@fontsource/iosevka/latin-700.css";
import "@fontsource/cascadia-code/latin-400.css";
import "@fontsource/cascadia-code/latin-700.css";
import "@fontsource/fira-code/latin-400.css";
import "@fontsource/fira-code/latin-700.css";
import "@fontsource/source-code-pro/latin-400.css";
import "@fontsource/source-code-pro/latin-700.css";
import "@fontsource/roboto-mono/latin-400.css";
import "@fontsource/roboto-mono/latin-700.css";
import "./styles.css";
import App from "./App";
import { LinkMenu } from "./components/LinkMenu";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { startUseLog } from "./nebula/uselog";
import { startMetrics } from "./nebula/metricsDesktop";
import { startMoments } from "./nebula/moments";
import { startLinks } from "./nebula/links";

import { MiniBoard } from "./components/MiniBoard";
import { QuickEntry } from "./components/QuickEntry";
import { ThreadWindow } from "./components/ThreadWindow";
import { OWN_THREAD } from "./nebula/ownThread";
import { startAnimationClock } from "./nebula/animationClock";
import { watchWindowFocus } from "./nebula/windowFocus";
import { IS_WEB } from "./web/platform";
import { OfflineBar } from "./web/OfflineBar";
import { registerServiceWorker } from "./web/sw";

// The pop-out mini board (miniBoard.ts) is this page in its own window: just
// the board, fed by the main window, with nothing else started. So is Quick
// entry's box (quickEntry.ts).
const view = new URLSearchParams(location.search).get("view");
const board = view === "board";
const quick = view === "quick";
// A thread in a window of its own (threadWindows.ts), over its own connection.
const thread = OWN_THREAD !== null;

// Status dots pulse in step, and stop out of sight (both windows).
startAnimationClock();

if (!board && !quick) {
  watchWindowFocus();
}
if (!board && !quick && !thread) {
  registerServiceWorker();
  startUseLog();
  startMetrics();
  startMoments();
  startLinks();
  // The control socket an agent drives the dev build with (control.ts); a
  // release build leaves it out.
  if (import.meta.env.DEV && "__TAURI_INTERNALS__" in globalThis) void import("./nebula/control").then((m) => m.startControl());
}

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <ErrorBoundary>{board ? <MiniBoard /> : quick ? <QuickEntry /> : thread ? <ThreadWindow /> : <App />}</ErrorBoundary>
    {IS_WEB ? <OfflineBar /> : !board && !quick && <LinkMenu />}
  </React.StrictMode>,
);
