// Attaching files to a reply or a task: from the + beside its box
// (AttachMenu.tsx) or a paste. Either way what goes in is a path, as a drop's
// is (dropfiles.ts), so a picture that isn't a file yet is saved as one first
// (attach.rs), or sent up from a page (web/uploads.ts).
import { invoke } from "@tauri-apps/api/core";
import { upload } from "../web/uploads";
import { IS_WEB, isPreview } from "./client";
import { attachToDraft } from "./drafts";
import { addToTask, attachTo } from "./dropfiles";
import { whilePicking } from "./nativeDialogs";
import { pastedFiles } from "./pastedFiles";
import { whileAttaching } from "./sendFiles";
import { flash } from "./store";

const why = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** `paths` into `agent`'s reply, or with none, the task being written. */
export async function addFiles(agent: string | null, paths: string[]) {
  if (!paths.length) return;
  // As a drop is refused: in a prompt it could end the paste early.
  if (paths.some((p) => /[\x00-\x1f\x7f]/.test(p))) return flash("A file's name has a control character in it, so it wasn't added");
  if (!agent) addToTask(paths);
  // A page's files are on the thread's machine already.
  else if (IS_WEB) attachToDraft(agent, paths);
  else await attachTo(agent, paths);
}

/** A page's file picker (a phone's photos, camera or files), each sent up. */
function pickOnPage(agent: string | null) {
  const input = document.createElement("input");
  input.type = "file";
  input.multiple = true;
  input.onchange = () => void whileAttaching(agent, () => keepAll([...(input.files ?? [])], agent));
  input.click();
}

/** Save `files` one after another, each added as it's there. */
async function keepAll(files: File[], agent: string | null) {
  for (const file of files) {
    try {
      await addFiles(agent, [await keep(file, agent)]);
    } catch (err) {
      flash(`Couldn't attach ${file.name || "the picture"}: ${why(err)}`, 6000);
    }
  }
}

/** The Mac's own file picker, for files or a folder. */
export async function pickFiles(agent: string | null, folder = false) {
  if (IS_WEB) return pickOnPage(agent);
  if (isPreview()) return addFiles(agent, [folder ? "/Users/dev/code/shop/assets/" : "/Users/dev/Documents/brief.pdf"]);
  return whileAttaching(agent, () => pickOnMac(agent, folder));
}

async function pickOnMac(agent: string | null, folder: boolean) {
  try {
    const { open } = await import("@tauri-apps/plugin-dialog");
    const got = await whilePicking(() => open({ multiple: true, directory: folder, title: folder ? "Add a folder" : "Add files or photos" }));
    const paths = got === null ? [] : Array.isArray(got) ? got : [got];
    // A folder says it's one by its slash.
    await addFiles(agent, folder ? paths.map((p) => p.replace(/\/*$/, "/")) : paths);
  } catch (e) {
    flash(`Couldn't add it: ${why(e)}`, 6000);
  }
}

/** A part of the screen you pick, or a window. */
export async function takeScreenshot(agent: string | null) {
  try {
    await whileAttaching(agent, async () => {
      const path = await whilePicking(() => invoke<string | null>("attach_screenshot", { thread: agent ?? "" }));
      if (path) await addFiles(agent, [path]);
    });
  } catch (e) {
    flash(`Couldn't take a screenshot: ${why(e)}`, 6000);
  }
}

/** Save a pasted file; its path. */
async function keep(file: File, agent: string | null): Promise<string> {
  if (IS_WEB) return upload(file);
  const name = file.name || "pasted.png";
  if (isPreview()) return `/tmp/observatory-uploads/${name}`;
  const headers = { "x-name": encodeURIComponent(name), "x-thread": encodeURIComponent(agent ?? "") };
  return invoke<string>("attach_save", new Uint8Array(await file.arrayBuffer()), { headers });
}

/** Take a paste of pictures or files, if it's one: false leaves it to the box. */
export function pasteFiles(e: ClipboardEvent, agent: string | null): boolean {
  const data = e.clipboardData;
  const files = pastedFiles([...(data?.files ?? [])], data?.getData("text/plain") ?? "");
  if (!files.length) return false;
  e.preventDefault();
  void whileAttaching(agent, async () => {
    // Copied in Finder: the files themselves, not copies of them.
    const there = IS_WEB || isPreview() ? [] : await invoke<string[]>("pasted_paths").catch(() => []);
    if (there.length) return addFiles(agent, there);
    await keepAll(files, agent);
  });
  return true;
}
