// The phone app's own updates (S72), in words for Settings › App: what it's
// running, and where the latest look for an update got to; whether Home's
// "Update ready" card shows (S75); how often coming to the front looks
// again. Pure, so its tests run under Node.

/** Coming to the front looks for an update at most this often. */
export const CHECK_EVERY_MS = 60_000;

export function shouldCheck(lastCheck: number | null, now: number): boolean {
  return lastCheck === null || now - lastCheck >= CHECK_EVERY_MS;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const two = (n: number) => String(n).padStart(2, "0");

/** `Dec 12, 14:03`, in the phone's time. */
export const when = (d: Date) => `${MONTHS[d.getMonth()]} ${d.getDate()}, ${two(d.getHours())}:${two(d.getMinutes())}`;

/** A runtime version is a 40-character fingerprint; its start tells builds apart. */
const short = (s: string) => s.slice(0, 8);

export interface Running {
  updateId?: string | null;
  createdAt?: Date | null;
  isEmbeddedLaunch: boolean;
  isEmergencyLaunch?: boolean;
  runtimeVersion?: string | null;
}

/** `Update 3f2a91c0 from Dec 12, 14:03 · runtime 8a2506fb`, or the
 *  installed build's own code when no update has been applied. */
export function describeRunning(r: Running): string {
  const runtime = r.runtimeVersion ? ` · runtime ${short(r.runtimeVersion)}` : "";
  if (r.isEmergencyLaunch) return `The installed build, after an update failed to start${runtime}`;
  if (r.isEmbeddedLaunch || !r.updateId) {
    return `The installed build${r.createdAt ? ` from ${when(r.createdAt)}` : ""}${runtime}`;
  }
  return `Update ${short(r.updateId)}${r.createdAt ? ` from ${when(r.createdAt)}` : ""}${runtime}`;
}

export interface Progress {
  isUpdatePending: boolean;
  isDownloading: boolean;
  isChecking: boolean;
  checkError?: Error;
  downloadError?: Error;
  lastCheckForUpdateTimeSinceRestart?: Date;
}

/** Where looking for an update got to, for the line under the button. Empty
 *  before the first look. */
export function describeProgress(p: Progress): string {
  if (p.isUpdatePending) return "Downloaded. It starts when you restart the app, or next time it opens.";
  if (p.isDownloading) return "Downloading an update…";
  if (p.isChecking) return "Looking for an update…";
  if (p.downloadError) return `Couldn't download the update: ${p.downloadError.message}`;
  if (p.checkError) return `Couldn't look for an update: ${p.checkError.message}`;
  if (p.lastCheckForUpdateTimeSinceRestart) return `Up to date · looked at ${when(p.lastCheckForUpdateTimeSinceRestart).split(", ")[1]}`;
  return "";
}

/** The downloaded update Home's card is for: its id while one is waiting
 *  to start and it wasn't dismissed; a newer one shows again. */
export function readyCard(p: { isUpdatePending: boolean; downloadedUpdate?: { updateId?: string | null } | null }, dismissed: string | null): string | null {
  if (!p.isUpdatePending) return null;
  const id = p.downloadedUpdate?.updateId ?? "pending";
  return id === dismissed ? null : id;
}

/** Where looking for an update got to, in a word or two, for Check for
 *  updates' row (calm-down round 1): the whole of it is under Version. */
export function progressWord(p: Progress): string {
  if (p.isUpdatePending) return "Ready";
  if (p.isDownloading) return "Downloading…";
  if (p.isChecking) return "Looking…";
  if (p.downloadError || p.checkError) return "Couldn't look";
  if (p.lastCheckForUpdateTimeSinceRestart) return "Up to date";
  return "";
}
