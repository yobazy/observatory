// A video in a reply, played as Orca's media viewer plays one: it picks up
// where you left it at the speed you had, every video shares one volume and
// mute, and a screen recording's WebM that says it lasts forever is made to
// say how long it really is. Kept free of the app so its tests run under
// plain Node.
// Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
// src/renderer/src/components/editor/document-media/MediaViewer.tsx

export interface Place {
  /** Seconds in. */
  time: number;
  rate: number;
}

export interface Volume {
  volume: number;
  muted: boolean;
}

type Store = Pick<Storage, "getItem" | "setItem">;

const PLACES = "observatory.videoPlaces";
const VOLUME = "observatory.videoVolume";
/** Places kept, the latest; older ones are forgotten. */
const MAX_PLACES = 100;

/** Said on the window when one video's volume changes, for the rest. */
export const VOLUME_EVENT = "observatory-video-volume";

function read<T>(store: Store, key: string, fallback: T): T {
  try {
    return (JSON.parse(store.getItem(key) ?? "null") as T) ?? fallback;
  } catch {
    return fallback;
  }
}

function write(store: Store, key: string, value: unknown) {
  try {
    store.setItem(key, JSON.stringify(value));
  } catch {
    // Without storage, nothing is remembered.
  }
}

/** Where you left `path`, if anywhere. */
export function placeOf(path: string, store: Store): Place | null {
  const p = read<Record<string, Place>>(store, PLACES, {})[path];
  return p && Number.isFinite(p.time) && Number.isFinite(p.rate) && p.rate > 0 ? p : null;
}

/** Remember where you left `path`, as the latest. */
export function keepPlace(path: string, place: Place, store: Store) {
  const all = read<Record<string, Place>>(store, PLACES, {});
  delete all[path];
  all[path] = place;
  const keys = Object.keys(all);
  for (const k of keys.slice(0, Math.max(0, keys.length - MAX_PLACES))) delete all[k];
  write(store, PLACES, all);
}

/** The volume every video plays at. */
export function volumeOf(store: Store): Volume {
  const v = read<Partial<Volume>>(store, VOLUME, {});
  const volume = typeof v.volume === "number" && v.volume >= 0 && v.volume <= 1 ? v.volume : 1;
  return { volume, muted: v.muted === true };
}

export function keepVolume(v: Volume, store: Store) {
  write(store, VOLUME, { volume: v.volume, muted: v.muted });
}

/** Where to start a video you left at `saved`: there, unless that was its
 *  last second (it ended), or its length isn't known. */
export function resumeAt(saved: number, duration: number): number {
  if (!Number.isFinite(duration) || saved <= 0 || saved >= duration - 1) return 0;
  return saved;
}

/** What a <video> is to these: enough to seek it and hear it change. */
export interface MediaLike {
  duration: number;
  currentTime: number;
  addEventListener(type: string, fn: () => void): void;
  removeEventListener(type: string, fn: () => void): void;
}

/** A WebM from a screen recorder often has no length in its header, so the
 *  player says Infinity and its scrubber is useless. Seeking far past the
 *  end makes it read the file through and find the length; then it goes
 *  back to the start and `ready` runs. With a length already, `ready` runs
 *  at once. Returns a stop for leaving early. */
export function fixInfiniteDuration(media: MediaLike, ready: () => void): () => void {
  if (Number.isFinite(media.duration)) {
    ready();
    return () => {};
  }
  const stop = () => {
    media.removeEventListener("durationchange", settle);
    media.removeEventListener("timeupdate", settle);
  };
  const settle = () => {
    if (!Number.isFinite(media.duration)) return;
    stop();
    media.currentTime = 0;
    ready();
  };
  media.addEventListener("durationchange", settle);
  media.addEventListener("timeupdate", settle);
  media.currentTime = 1e101;
  return stop;
}
