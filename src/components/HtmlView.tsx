// A mockup (an HTML file) in the preview. In the app it's a webview of its
// own laid over the pane (mockup.rs), so the frames a mockup embeds, a map
// or a video, load there and not in the app's window. The web build and the
// browser preview have no second webview and use a sandboxed frame, as do a
// thread's own window (the webview is the main one's) and
// a mockup on another machine (remotePage.ts). Either way, in comment mode the page comes with pick.js, which reports what's
// clicked and draws the pins sent to it.
import { useCallback, useEffect, useMemo, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { isPreview, IS_WEB } from "../nebula/client";
import { OWN_THREAD } from "../nebula/ownThread";
import { flash, useAppState } from "../nebula/store";
import { baseName, DEMO_HTML, previewUrl, type PreviewFile } from "../nebula/preview";
import { clipRect, pickTarget, sanitizePick } from "../nebula/pickPayload";
import { remotePage } from "../nebula/remotePage";
import { FRAME_SCALE, overScale, pickSpot, stageFor, toPoints } from "../nebula/appSize";
import { appZoom } from "../nebula/appZoom";
import { useAppZoom } from "./useAppZoom";
import { useNativeView } from "./nativeView";
import { useText } from "./PreviewText";
import type { ScreenSize } from "./Browser";
import type { Picking } from "./Preview";
// The browser preview has no preview.rs to add comment mode's script, so
// it puts it into the demo page itself.
import PICK_JS from "../../src-tauri/src/pick.js?raw";
import LINKS_JS from "../../src-tauri/src/links.js?raw";

type Props = { file: PreviewFile; rev: number; size: ScreenSize } & Picking;

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function HtmlView(props: Props) {
  if (props.file.machine && !isPreview()) return <RemoteView {...props} machine={props.file.machine} />;
  return IS_WEB || OWN_THREAD || isPreview() ? <FramedView {...props} /> : <MockupView {...props} />;
}

/** The folder another machine's page is in, at that machine's address. */
export const folderUrl = (path: string, machine: string) => previewUrl(path.slice(0, path.lastIndexOf("/") + 1), 0, false, machine);

/** A mockup on another machine: its text read there, framed here. */
function RemoteView({ machine, ...props }: Props & { machine: string }) {
  const { file, rev, commenting } = props;
  const { text, error } = useText(file.path, rev, machine);
  const page = useMemo(
    () => (text === null ? null : remotePage(text, folderUrl(file.path, machine), commenting ? [LINKS_JS, PICK_JS] : [LINKS_JS])),
    [text, file.path, machine, commenting],
  );
  if (error) return <p className="fpv-empty">{error}</p>;
  if (page === null) return <p className="fpv-empty">Reading…</p>;
  return <FramedView {...props} page={page} />;
}

/** The pins of the file's comments, as pick.js draws them (JSON). */
function usePins(path: string): string {
  const comments = useAppState().comments[path];
  return JSON.stringify((comments ?? []).map((c, i) => ({ n: i + 1, selector: c.target.selector })));
}

/** A pick from pick.js, checked again here (pickPayload.ts), with where it
 *  is in the window given the page's own place (`at`) and `scale`
 *  (appSize.ts pickSpot), and a screenshot of it for the agent before the
 *  comment box opens over it (at most 2 s). */
function takePick(data: Record<string, unknown>, at: DOMRect, scale: number, onPick: Picking["onPick"]) {
  const pick = sanitizePick(data);
  const spot = pickSpot(pick.rect ?? { x: 0, y: 0, width: 0, height: 0 }, at, scale);
  const done = (shot?: string) => onPick({ ...pickTarget(data), pick: shot ? { ...pick, shot } : pick }, spot);
  // Only what's inside the page's own area.
  const crop = clipRect(spot, at);
  if (isPreview() || !crop) return done();
  void Promise.race([
    new Promise((r) => setTimeout(r, 60)).then(() => invoke<string>("pick_shot", { ...toPoints(crop, appZoom()) })),
    new Promise<undefined>((r) => setTimeout(() => r(undefined), 2_000)),
  ])
    .catch(() => undefined)
    .then((shot) => done(shot ?? undefined));
}

/** The mockup in its own webview. */
function MockupView({ file, rev, size, commenting, onPick, onEscape }: Props) {
  const stage = useRef<HTMLDivElement>(null);
  const shown = useAppState().view === "sessions";
  const screen = stageFor(size, useAppZoom());
  const pins = usePins(file.path);
  const query = [rev ? `rev=${rev}` : "", commenting ? "pick=1" : ""].filter(Boolean).join("&");
  const frozen = useNativeView(stage, {
    label: "mockup",
    place: "mockup_place",
    shown,
    nav: `${file.path}?${query}`,
    open: (bounds) =>
      invoke("mockup_open", { path: file.path, query, bounds }).catch((e) =>
        flash(`Couldn't show ${baseName(file.path)}: ${errText(e)}`, 6000),
      ),
  });

  const sendPins = useCallback(() => invoke("mockup_pins", { pins: JSON.parse(pins) }).catch(() => {}), [pins]);
  useEffect(() => {
    if (commenting) void sendPins();
  }, [commenting, sendPins]);

  // What pick.js says, drained a few times a second while commenting.
  const handlers = useRef({ onPick, onEscape, sendPins });
  handlers.current = { onPick, onEscape, sendPins };
  useEffect(() => {
    if (!commenting) return;
    let live = true;
    const tick = async () => {
      while (live) {
        const got = await invoke<{ events: Record<string, unknown>[] }>("mockup_poll").catch(() => ({ events: [] }));
        for (const e of got.events) {
          // Only the shapes pick.js sends: the page could post these itself.
          if (!live || e.observatory !== true) continue;
          if (e.type === "ready") void handlers.current.sendPins();
          else if (e.type === "escape") handlers.current.onEscape();
          else if (e.type === "pick" && stage.current) {
            try {
              takePick(e, stage.current.getBoundingClientRect(), overScale(appZoom()), handlers.current.onPick);
            } catch {
              // One odd pick doesn't stop the rest.
            }
          }
        }
        await new Promise((r) => setTimeout(r, 300));
      }
    };
    void tick();
    return () => {
      live = false;
    };
  }, [commenting]);

  return (
    <div className="fpv-stage">
      <div
        ref={stage}
        className="fpv-frame fpv-mockup"
        style={screen}
        title={baseName(file.path)}
      >
        {frozen && <img className="browser-frozen" src={frozen} alt="" draggable={false} />}
      </div>
    </div>
  );
}

/** The mockup in a sandboxed frame: `page`'s HTML, or the file's address. */
function FramedView({ file, rev, size, commenting, onPick, onEscape, page: html }: Props & { page?: string }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const pins = usePins(file.path);
  const post = useCallback(
    () => frame.current?.contentWindow?.postMessage({ observatory: true, type: "pins", pins: JSON.parse(pins) }, "*"),
    [pins],
  );
  useEffect(() => {
    if (!commenting) return;
    post();
    const onMessage = (e: MessageEvent) => {
      // Only the page in this frame, and only what pick.js says.
      if (e.source !== frame.current?.contentWindow || e.data?.observatory !== true) return;
      if (e.data.type === "ready") post();
      else if (e.data.type === "escape") onEscape();
      else if (e.data.type === "pick") takePick(e.data, frame.current!.getBoundingClientRect(), FRAME_SCALE, onPick);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [commenting, post, onPick, onEscape]);

  const page = html !== undefined
    ? { srcDoc: html }
    : isPreview()
    ? { srcDoc: commenting ? DEMO_HTML.replace("</body>", `<script>${PICK_JS}</script></body>`) : DEMO_HTML }
    : { src: previewUrl(file.path, rev, commenting) };
  return (
    <div className="fpv-stage">
      <iframe
        ref={frame}
        key={`${rev}:${commenting}`}
        className="fpv-frame"
        style={size}
        title={baseName(file.path)}
        // Scripts run, as a mockup's would in a browser, but in an
        // opaque origin: nothing of this app, its storage or its API.
        sandbox="allow-scripts allow-forms allow-modals allow-popups"
        {...page}
      />
    </div>
  );
}
