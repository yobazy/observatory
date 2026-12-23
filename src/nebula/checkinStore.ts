// What you chose about each thread's check-ins (checkin.ts) and how many
// were sent, in localStorage across launches. A thread's window turns them
// on and off; the main window's sweep (checkinRunner.ts) sends them.
import { onOtherWindow } from "./ownStorage.ts";
import type { CheckIn, CheckIns } from "./checkin.ts";

const KEY = "observatory.checkins";
const listeners = new Set<() => void>();
let all: CheckIns = load();

function load(): CheckIns {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return raw && typeof raw === "object" ? raw : {};
  } catch {
    return {};
  }
}

const changed = () => listeners.forEach((l) => l());

onOtherWindow(KEY, () => {
  all = load();
  changed();
});

export const checkIns = () => all;

export function watchCheckIns(l: () => void) {
  listeners.add(l);
  return () => void listeners.delete(l);
}

export function writeCheckIns(next: CheckIns) {
  all = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // Without storage, choices last until the app quits.
  }
  changed();
}

export function putCheckIn(id: string, c: CheckIn | null) {
  const next = { ...all };
  if (c && Object.keys(c).length) next[id] = c;
  else delete next[id];
  writeCheckIns(next);
}
