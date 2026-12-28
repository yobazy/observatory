// Home's folder, picked or changed from the palette. It can be any folder, a
// project's or not. Picked, it's Home at once, and its page in Settings opens.
import { homeCard, homeKeyFor, isFolderKey, setHomeFolder } from "./cards";
import { pickFolder, readCardSources } from "./client";
import { flash, getState, openSettings } from "./store";

export async function pickHome() {
  const path = await pickFolder(homeCard()?.card.homeFolder ?? undefined, "Pick a folder as Home");
  if (!path) return;
  const key = homeKeyFor(path, Object.values(getState().projects));
  const project = getState().projects[key];
  const folder = project?.repo_path ?? path;
  const sources = await readCardSources(folder).catch(() => ({ files: [], isGitRepo: !isFolderKey(key) }));
  setHomeFolder(key, folder, sources);
  flash(`${project?.name ?? path.split("/").filter(Boolean).pop() ?? path} is Home`);
  openSettings({ tab: "Projects", row: "project-home", project: key });
}

export function editHome() {
  const home = homeCard();
  if (home) openSettings({ tab: "Projects", row: "project-home", project: home.key });
}
