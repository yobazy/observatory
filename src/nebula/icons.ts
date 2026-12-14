// Project icons: the one picked for a project, else the repo's own logo if
// it keeps one where projects usually do, else a monogram. Picks live in the
// desktop app's prefs (the TUI has no use for them), images as data URLs so
// moving the original file doesn't lose the icon.
import { useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { whilePicking } from "./nativeDialogs";
import { isPreview } from "./client";
import { getState, setState, subscribe } from "./store";
import { savePrefs, type ProjectIconChoice } from "./theme";

// The pure part lives in projectIcons.ts, shared with the phone.
export { PROJECT_COLORS, colorOf, iconFor, type ShownIcon } from "./projectIcons";

export async function setProjectColor(repo: string, name: string | null) {
  const prefs = getState().prefs;
  const projectColors = { ...(prefs.projectColors ?? {}) };
  if (name) projectColors[repo] = name;
  else delete projectColors[repo];
  await savePrefs({ ...prefs, projectColors });
}

export async function setProjectIcon(repo: string, choice: ProjectIconChoice | null) {
  const prefs = getState().prefs;
  const projectIcons = { ...(prefs.projectIcons ?? {}) };
  if (choice) projectIcons[repo] = choice;
  else delete projectIcons[repo];
  await savePrefs({ ...prefs, projectIcons });
}

/** Pick an image file for an icon, starting in the project's folder; null
 *  when the picker is cancelled. */
export async function pickIconImage(repo: string): Promise<string | null> {
  if (isPreview()) return previewLogo("#5fd4b0", "◆");
  const { open } = await import("@tauri-apps/plugin-dialog");
  const path = await whilePicking(() =>
    open({
      title: "Choose an icon",
      defaultPath: repo,
      filters: [{ name: "Images", extensions: ["png", "jpg", "jpeg", "gif", "webp", "svg", "ico"] }],
    }),
  );
  if (typeof path !== "string") return null;
  return invoke<string>("read_icon", { path });
}

function previewLogo(color: string, glyph: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="${color}"/><text x="16" y="22" font-size="16" text-anchor="middle" fill="white" font-family="sans-serif">${glyph}</text></svg>`;
  return `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(svg)))}`;
}

/** An image in a project that could be its icon, as a data URL. */
export type FoundImage = { path: string; url: string };

/** Images the project keeps that look like icons, for the picker to offer. */
export async function findProjectImages(repo: string): Promise<FoundImage[]> {
  if (isPreview()) {
    return [
      { path: "public/favicon.svg", url: previewLogo("#7c5cff", "S") },
      { path: "src-tauri/icons/icon.png", url: previewLogo("#f2804b", "▲") },
      { path: "assets/brand/mark.svg", url: previewLogo("#3b82f6", "●") },
    ];
  }
  return invoke<FoundImage[]>("project_images", { repo });
}

async function findLogo(repo: string): Promise<string | null> {
  if (isPreview()) {
    // A couple of the demo projects "keep" a logo, to show the mix.
    if (repo.endsWith("/storefront")) return previewLogo("#7c5cff", "S");
    if (repo.endsWith("/mobile-app")) return previewLogo("#f2804b", "▲");
    return null;
  }
  return invoke<string | null>("project_logo", { repo });
}

/** Mount once: looks for each project's own logo as projects appear. */
export function useProjectLogos() {
  useEffect(() => {
    const asked = new Set<string>();
    const check = () => {
      for (const p of Object.values(getState().projects)) {
        if (asked.has(p.repo_path)) continue;
        asked.add(p.repo_path);
        void findLogo(p.repo_path).then((logo) =>
          setState((s) => ({ logos: { ...s.logos, [p.repo_path]: logo } })),
        );
      }
    };
    check();
    return subscribe(check);
  }, []);
}
