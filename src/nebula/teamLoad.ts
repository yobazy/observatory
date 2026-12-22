// Reads a thread's team (team.ts) while its roster is on screen, and turns
// threads working together on or off (Settings › Agents).
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { isPreview } from "./client";
import { invokeOn } from "./hubs";
import { flash, getState } from "./store";
import { NO_TEAM, sameTeam, type Team } from "./team";
import { savePrefs } from "./theme";

/** How often an open thread's team is read again. */
const EVERY_MS = 4_000;

async function readTeam(agent: string): Promise<Team> {
  try {
    if (isPreview()) return (await import("./mockTeam")).mockTeam(agent);
    // On the machine the thread runs on (remoteRoute.ts).
    return await invoke<Team>("team_read", { agent });
  } catch {
    // A machine whose build has no teams yet: no roster.
    return NO_TEAM;
  }
}

/** `agent`'s team, read again every few seconds while the window shows;
 *  none for null (threads working together is off). */
export function useTeam(agent: string | null): Team {
  const [got, setGot] = useState<{ agent: string; team: Team } | null>(null);
  useEffect(() => {
    if (!agent) return;
    let live = true;
    const read = async () => {
      if (document.hidden) return;
      const team = await readTeam(agent);
      if (live) setGot((was) => (was?.agent === agent && sameTeam(was.team, team) ? was : { agent, team }));
    };
    void read();
    const timer = window.setInterval(read, EVERY_MS);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, [agent]);
  return agent && got?.agent === agent ? got.team : NO_TEAM;
}

/** Turn threads working together on or off: here, and on every connected
 *  machine, since each one's threads go by its own switch. One that wasn't
 *  reached is named. */
export async function setAgentTeams(on: boolean): Promise<void> {
  const s = getState();
  await savePrefs({ ...s.prefs, agentTeams: on || undefined });
  const machines = Object.keys(s.hubs).filter((m) => s.hubs[m].state === "connected");
  const write = on ? { prefs: { agentTeams: true }, removed: [] } : { prefs: {}, removed: ["agentTeams"] };
  const missed: string[] = [];
  await Promise.all(machines.map((m) => invokeOn(m, "write_desktop_prefs", write).catch(() => missed.push(m))));
  if (missed.length) flash(`${missed.join(" and ")} wasn't reached: its threads keep working ${on ? "alone" : "together"} until you change it there.`);
}
