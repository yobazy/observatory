// What a reply carries, over its box: the pictures and videos its text
// names, and any other file attached to it, by name. The + beside the box
// adds one (AttachMenu.tsx). On the web (a phone, say) it sends a file from
// this device to the machine the thread runs on, and its path goes in the
// reply the same way; a mic beside it dictates (web/Dictation.tsx).
import { AttachMenu } from "./AttachMenu";
import { PreviewImage } from "./PreviewImage";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { IS_WEB, isPreview } from "../nebula/client";
import { fileName } from "../nebula/carryFiles";
import { VIDEO, attachToDraft, pathOf, picturesIn } from "../nebula/drafts";
import { baseName, describe, openPreview, previewUrl, type PreviewFile } from "../nebula/preview";
import { copyingBlock, copyingFor, dropCopying, onCopying, whileAttaching } from "../nebula/sendFiles";
import { flash, useStore } from "../nebula/store";
import { resolve } from "../nebula/termpaths";
import { upload } from "../web/uploads";
import { MicButton } from "../web/Dictation";
import "../web/attach.css";

/** A lead needs to know before it treats a single letter as an answer. */
export function useFileWait(id: string) {
  return useSyncExternalStore(onCopying, () => copyingBlock(id));
}

/** A file that's there to show: as the text named it, and as the preview has it. */
export interface Showable {
  path: string;
  file: PreviewFile;
}

/** Those of `paths` that are there to show, on the machine `from`'s thread
 *  runs on: the preview serves a file once it's been described. One that
 *  isn't absolute is found from `root`, the thread's checkout. Asked again
 *  when that machine comes back. */
export function useShowable(paths: string[], from: string, root: string | null = null): Showable[] {
  return useShown(paths, from, root).ready;
}

/** useShowable's, and whether the asking is done: until it is, one not
 *  among `ready` may still come. */
export function useShown(paths: string[], from: string, root: string | null = null): { ready: Showable[]; settled: boolean } {
  const key = paths.join("\n");
  const [got, setGot] = useState<{ key: string; ready: Showable[] }>({ key: "", ready: [] });
  const link = useStore((s) => s.hubs[s.machineOf[from] ?? ""]?.state);
  useEffect(() => {
    let live = true;
    void resolveNamed(paths, root)
      .then((abs) =>
        Promise.all(
          paths.map((path, i) => {
            const at = abs[i];
            return at ? describe(at, from).then((file) => ({ path, file }), () => null) : null;
          }),
        ),
      )
      .then((found) => {
        if (live) setGot({ key, ready: found.filter((p): p is Showable => !!p) });
      });
    return () => {
      live = false;
    };
  }, [key, from, root, link]);
  return { ready: got.ready, settled: got.key === key };
}

/** Each path as an absolute one; null for a relative one that isn't there. */
async function resolveNamed(paths: string[], root: string | null): Promise<(string | null)[]> {
  const loose = paths.filter((p) => !p.startsWith("/"));
  if (!loose.length) return paths;
  const found = await resolve(loose, root);
  return paths.map((p) => (p.startsWith("/") ? p : found[loose.indexOf(p)]));
}

/** The pictures and videos your reply names, shown over the box as
 *  attached. × takes one out. The box doesn't show the path of one in
 *  `files` (drafts.ts), so one that can't be shown is named here instead,
 *  and one its machine doesn't have says so: the agent only gets a path.
 *  Files on their way to that machine (sendFiles.ts) are named until they land. */
export function Attached({ draft, files, from, onRemove }: { draft: string; files: string[]; from: string; onRemove: (token: string) => void }) {
  const named = [...picturesIn(draft), ...picturesIn(draft, VIDEO)];
  const { ready, settled } = useShown(named.map((p) => p.path), from);
  const machine = useStore((s) => s.machineOf[from] ?? null);
  const connected = useStore((s) => s.hubs[s.machineOf[from] ?? ""]?.state === "connected");
  const found = named.map((p) => ({ ...p, file: ready.find((r) => r.path === p.path)?.file }));
  const shown = found.flatMap((p) => (p.file ? [{ ...p, src: previewUrl(p.file.path, 0, false, p.file.machine) }] : []));
  const unseen = settled ? found.filter((p) => !p.file && files.includes(p.token)) : [];
  const copying = useSyncExternalStore(onCopying, () => copyingFor(from));
  const others = files.map((token) => ({ token, path: pathOf(token) })).filter((f) => !named.some((n) => n.token === f.token));
  const elsewhere = machine && connected && !isPreview() ? shown.filter((p) => p.file?.machine !== machine) : [];
  return (
    <>
      {IS_WEB && <AttachButton agent={from} />}
      {IS_WEB && <MicButton key={from} />}
      {shown.length + unseen.length + others.length + copying.length > 0 && (
        <div className="rd-attached" aria-label="Attached files">
          {shown.map((p) => (
            <span key={p.path} className="rd-attached-pic">
              <button type="button" className="rd-pic" onClick={() => void openPreview(shown.map((x) => x.path), from, p.path)} title={`Open ${p.path}`}>
                {VIDEO.test(p.path) ? (
                  // A frame from its start stands in for a thumbnail.
                  <video src={`${p.src}#t=0.1`} muted playsInline preload="metadata" aria-label={baseName(p.path)} />
                ) : (
                  <PreviewImage src={p.src} alt={baseName(p.path)} />
                )}
              </button>
              <button type="button" className="rd-attached-x" onClick={() => onRemove(p.token)} aria-label={`Take ${baseName(p.path)} out of the reply`}>
                ×
              </button>
            </span>
          ))}
          {unseen.map((p) => (
            <span key={p.path} className="rd-picked rd-attached-name" title={p.path}>
              <span className="rd-quote">{baseName(p.path)}</span>
              <button type="button" className="link-btn" onClick={() => onRemove(p.token)} aria-label={`Take ${baseName(p.path)} out of the reply`}>
                ×
              </button>
            </span>
          ))}
          {others.map((f) => (
            <span key={f.path} className="rd-picked rd-attached-name" title={f.path}>
              {f.path.endsWith("/") ? (
                <span className="rd-quote">{fileName(f.path)}</span>
              ) : (
                <button type="button" className="rd-attached-open rd-quote" onClick={() => void openPreview([f.path], from)}>
                  {fileName(f.path)}
                </button>
              )}
              <button type="button" className="link-btn" onClick={() => onRemove(f.token)} aria-label={`Take ${fileName(f.path)} out of the reply`}>
                ×
              </button>
            </span>
          ))}
          {copying.map((c) => (
            <span key={c.id} className="rd-picked rd-attached-name rd-attached-going" role="status">
              <span className="rd-quote">
                Copying {c.name} to {c.machine}…
              </span>
              <button type="button" className="link-btn" onClick={() => dropCopying(from, c.id)} aria-label={`Don't add ${c.name}`}>
                ×
              </button>
            </span>
          ))}
        </div>
      )}
      {elsewhere.length > 0 && (
        <p className="rd-attached-note" role="status">
          {elsewhere.length === 1 ? `${baseName(elsewhere[0].path)} isn't` : `${elsewhere.length} of these aren't`} on {machine}, so {elsewhere.length === 1 ? "it" : "they"} may not open for the agent there.
        </p>
      )}
      {!IS_WEB && <AttachMenu agent={from} />}
    </>
  );
}

/** + in the box's corner: the device's photos, camera or files, each one
 *  sent up and its path added to the reply. */
function AttachButton({ agent }: { agent: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [sending, setSending] = useState(0);
  const send = async (files: File[]) => {
    setSending(files.length);
    let sent = 0;
    for (const file of files) {
      try {
        attachToDraft(agent, [await upload(file)]);
        sent++;
      } catch (err) {
        flash(`Couldn't attach ${file.name}: ${err instanceof Error ? err.message : String(err)}`);
      }
      setSending((n) => n - 1);
    }
    if (sent) flash(sent === 1 ? "Attached it to your reply" : `Attached ${sent} files to your reply`);
  };
  return (
    <>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = "";
          if (files.length) void whileAttaching(agent, () => send(files));
        }}
      />
      <button
        type="button"
        className={`rd-attach${sending ? " is-sending" : ""}`}
        onClick={() => input.current?.click()}
        disabled={sending > 0}
        aria-label={sending ? "Attaching…" : "Attach files or photos"}
        title="Attach files or photos"
      >
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <path d="M8 3v10M3 8h10" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" fill="none" />
        </svg>
      </button>
    </>
  );
}
