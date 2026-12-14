// Settings › Projects › Where new projects go (S88): the folder Add a
// project clones into and creates new projects in, on this machine. Unset,
// it's ~/Programming when there's one, else the home folder; the phone's Add
// reads it too (read_desktop_prefs).
import { useEffect, useState } from "react";
import { pickFolder } from "../nebula/client";
import { projectsFolderOn } from "../nebula/addProjectOps";
import { tildify } from "../nebula/addSource";
import { flash, getState, useAppState } from "../nebula/store";
import { savePrefs } from "../nebula/theme";
import { Setting } from "./SettingsKit";

export function ProjectsFolderRow() {
  const { prefs } = useAppState();
  const [shown, setShown] = useState<{ folder: string | null; home: string | null } | null>(null);
  useEffect(() => {
    let live = true;
    void projectsFolderOn(null).then((p) => live && setShown(p), () => {});
    return () => {
      live = false;
    };
  }, [prefs.projectsFolder]);
  const save = (folder: string | undefined) =>
    savePrefs({ ...getState().prefs, projectsFolder: folder }).then(
      () => flash(folder ? `New projects go in ${tildify(folder, shown?.home ?? null)}` : "New projects go in the default folder"),
      (e) => flash(`Couldn't save: ${e instanceof Error ? e.message : e}`),
    );
  return (
    <Setting id="projects-folder">
      <div className="setting-text">
        <span className="setting-label">Where new projects go</span>
        <span className="setting-hint is-shown">
          Add a project clones and creates them in{" "}
          <code>{shown?.folder ? tildify(shown.folder, shown.home) : "…"}</code>
          {prefs.projectsFolder ? "." : ", the default: ~/Programming when there's one, else your home folder."}
        </span>
      </div>
      <div className="setting-inline">
        {prefs.projectsFolder && (
          <button className="btn" onClick={() => void save(undefined)}>
            Use default
          </button>
        )}
        <button
          className="btn"
          onClick={() =>
            void pickFolder(shown?.folder ?? undefined, "Choose where new projects go").then((dir) => {
              if (dir) void save(dir);
            })
          }
        >
          Change…
        </button>
      </div>
    </Setting>
  );
}
