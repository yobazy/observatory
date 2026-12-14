// The morning brief on the phone (S98): read from the assistant's home
// (`read_brief`) when Chat or Tasks comes to the front, shown as a card at
// the top until put away for the day (kept on the phone).
import { useCallback, useEffect, useState } from "react";
import { AppState } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { localDay } from "@shared/nebula/ideaList";
import { isOnline } from "@shared/hub/fleet";
import { conn } from "./conns";
import { useApp } from "./store";
import { briefShows, readBrief, type Brief } from "./briefView";

const PUT_AWAY = "observatory.briefPutAway";

let putAway: string | null = null;
void AsyncStorage.getItem(PUT_AWAY).then(
  (v) => (putAway = v),
  () => {},
);

/** The home's brief for today, while `on` (the tab on screen), and a way to put it away. */
export function useBrief(homeId: string | null, on: boolean): { brief: Brief | null; putAway(): void } {
  const [brief, setBrief] = useState<Brief | null>(null);
  const [gone, setGone] = useState(putAway);
  const reached = useApp((s) => !!homeId && isOnline(s.live[homeId]));
  useEffect(() => {
    if (!homeId || !on || !reached) return;
    let live = true;
    const read = () => {
      void conn(homeId)
        .invoke<unknown>("read_brief")
        .then((x) => live && setBrief(readBrief(x)))
        .catch(() => {});
    };
    read();
    const sub = AppState.addEventListener("change", (s) => s === "active" && read());
    return () => {
      live = false;
      sub.remove();
    };
  }, [homeId, on, reached]);
  const away = useCallback(() => {
    if (!brief) return;
    putAway = brief.day;
    setGone(brief.day);
    void AsyncStorage.setItem(PUT_AWAY, brief.day).catch(() => {});
  }, [brief]);
  return { brief: briefShows(brief, localDay(), gone ?? putAway) ? brief : null, putAway: away };
}
