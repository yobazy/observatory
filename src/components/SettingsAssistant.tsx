// Settings › Assistant (S97): where it lives, or Off, and how it's doing
// there. Each machine's prefs say whether its serve keeps the assistant, so
// a pick turns it on in one and off in the others, as the phone's does.
import { useCallback, useEffect, useState, type KeyboardEvent } from "react";
import { ASSISTANT_NAME, assistantWhere } from "../nebula/assistantHere";
import { assistantLine, homeWrite, readAssistantStatus, type AssistantStatus } from "../nebula/assistantStatus";
import { request } from "../nebula/client";
import { invokeOn, retryHub } from "../nebula/hubs";
import { openLeadChat } from "../nebula/leadCalls";
import { ASSISTANT_PET } from "../nebula/leadChat";
import { machineList } from "../nebula/machines";
import { flash, getState, openSettings, useAppState } from "../nebula/store";
import { savePrefs } from "../nebula/theme";
import { LeadAvatar } from "./LeadAvatar";
import { Group, More, Setting } from "./SettingsKit";
import "./settingsAssistant.css";

/** This machine among the choices. */
const HERE = "This Mac";
const OFF = "Off";

/** A machine it was moved off while that one couldn't be reached, so it may
 *  still run there; kept until that machine answers. */
const LEFT_KEY = "observatory.assistant.leftOn";
const leftOn = () => {
  try {
    return localStorage.getItem(LEFT_KEY);
  } catch {
    return null;
  }
};
const keepLeft = (m: string | null) => {
  try {
    if (m) localStorage.setItem(LEFT_KEY, m);
    else localStorage.removeItem(LEFT_KEY);
  } catch {
    // Shown while this page is open.
  }
};

export function AssistantSettings() {
  const s = useAppState();
  const { prefs, hubs } = s;
  const at = assistantWhere(s);
  const machines = machineList(prefs).map((p) => p.name);
  const up = machines.filter((m) => hubs[m]?.state === "connected");
  const [statuses, setStatuses] = useState<Record<string, AssistantStatus | null>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [left, setLeft] = useState(leftOn);

  const key = up.join("\n");
  const load = useCallback(async () => {
    const got = await Promise.all((key ? key.split("\n") : []).map(async (m) => [m, readAssistantStatus(await invokeOn(m, "assistant_status").catch(() => null))] as const));
    setStatuses(Object.fromEntries(got));
  }, [key]);
  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 5_000);
    return () => clearInterval(t);
  }, [load]);

  // What each machine says of itself, over what this one was last told.
  const on = prefs.assistantOn ? HERE : (machines.find((m) => statuses[m]?.on) ?? (at.machine && statuses[at.machine]?.on === false ? OFF : at.machine) ?? (at.state === "off" ? OFF : (machines.find((m) => m.toLowerCase() === prefs.assistantHome?.toLowerCase()) ?? OFF)));

  const offline = (m: string) => m !== HERE && m !== OFF && !up.includes(m);
  const here = prefs.machineName?.trim() || "Mac";
  /** Say it lives on `to`, the machines it leaves first so two never run at once; who couldn't be told. */
  const tell = async (to: string) => {
    const home = to === OFF ? null : to === HERE ? here : to;
    const missed: string[] = [];
    for (const m of [...machines].sort((a, b) => Number(a === to) - Number(b === to))) {
      if (!up.includes(m)) missed.push(m);
      else await invokeOn(m, "write_desktop_prefs", homeWrite(m === to, home) as unknown as Record<string, unknown>).catch(() => missed.push(m));
    }
    return missed;
  };
  const pick = async (to: string) => {
    if (busy || to === on || offline(to)) return;
    setBusy(to);
    const missed = await tell(to);
    if (missed.includes(to)) {
      // It didn't get there, so the one it left has it back.
      await tell(on);
      flash(`Couldn't reach ${to}, so the assistant stays ${on === OFF ? "off" : `on ${on}`}.`, 6000);
    } else {
      // The prefs as they are now: another setting may have changed meanwhile.
      const home = to === OFF ? undefined : to === HERE ? here : to;
      await savePrefs({ ...getState().prefs, assistantOn: to === HERE, assistantHome: home }).catch(() => missed.push(HERE));
      const left = missed.includes(on) ? on : null;
      keepLeft(left);
      setLeft(left);
      if (!left) flash(missed.includes(HERE) ? "Couldn't save it on this Mac" : to === OFF ? "The assistant is off" : `The assistant lives on ${to === HERE ? "this Mac" : to} now`);
    }
    await load();
    setBusy(null);
  };
  // One it was moved off while out of reach: back, it says for itself.
  useEffect(() => {
    if (!left || !statuses[left]) return;
    keepLeft(null);
    setLeft(null);
  }, [left, statuses]);

  const away = at.state === "away" ? at.machine : offline(on) ? on : null;
  const line =
    on === OFF
      ? { text: "Off. Questions go to the top lead, when it runs", tone: "wait" as const }
      : on === HERE && !at.agent
        ? { text: "Starts once this Mac serves the phone, in Machines", tone: "wait" as const }
        : assistantLine({ thread: at.state === "on" ? at.agent.status : null, away, status: statuses[on] });
  const agent = at.agent;
  const restart = () =>
    agent &&
    request("RestartAgent", { id: agent.id }).then(
      () => flash("Restarted the assistant"),
      (e: unknown) => flash(`Couldn't restart it: ${e instanceof Error ? e.message : String(e)}`, 6000),
    );

  // The arrows move between the choices; Space or Enter picks, as a pick moves it at once.
  const arrows = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const all = [...e.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
    all[(all.indexOf(document.activeElement as HTMLButtonElement) + step + all.length) % all.length]?.focus();
  };

  return (
    <Group title="Assistant">
      <Setting id="assistant-home" stack>
        <div className="setting-text">
          <span className="setting-label" id="assistant-home-label">
            Lives on
          </span>
          <span className="setting-hint">
            Answers quick questions about every project, from the pet, Quick entry and the phone. The top lead, All projects in the
            sidebar, is the one that keeps notes and plans with you.{" "}
            <More>
              It keeps its answers short and starts longer work as a task of its own, so it's free for the next question. Pick a machine
              that stays on, and the phone can reach it while this Mac sleeps.
            </More>
          </span>
        </div>
        <div className="setting-inline">
          <div className="segmented segmented-sm" role="radiogroup" aria-labelledby="assistant-home-label" aria-busy={!!busy} onKeyDown={arrows}>
            {[...machines, HERE, OFF].map((m) => (
              <button key={m} type="button" role="radio" aria-checked={on === m} tabIndex={on === m ? 0 : -1} className={on === m ? "is-on" : ""} disabled={!!busy || (offline(m) && on !== m)} title={offline(m) ? `${m} can't be reached now` : undefined} onClick={() => void pick(m)}>
                {m}
              </button>
            ))}
          </div>
        </div>
        <div className="assistant-now">
          <LeadAvatar pet={ASSISTANT_PET} size={32} />
          <span className="assistant-now-text">
            <b>{ASSISTANT_NAME}</b>
            <span role="status" className={`is-${line.tone}`}>
              {busy ? "Moving it…" : line.text}
              {!busy && at.state === "on" && agent?.model ? ` on ${agent.model}` : ""}
            </span>
          </span>
          {away && (
            <button type="button" className="btn btn-sm" onClick={() => retryHub(away)}>
              Check again
            </button>
          )}
          {(away || (on === HERE && at.state !== "on")) && (
            <button type="button" className="btn btn-sm" onClick={() => openSettings({ tab: "Machines" })}>
              Machines
            </button>
          )}
          {agent && on !== OFF && (
            <>
              {at.state === "on" && (
                <button type="button" className="btn btn-sm" onClick={() => void restart()} title="Start its session again, with its conversation">
                  Restart
                </button>
              )}
              <button type="button" className="btn btn-sm" onClick={() => openLeadChat(agent.id)}>
                Open its chat
              </button>
            </>
          )}
        </div>
        {left && on !== left && (
          <p className="assistant-left" role="status">
            {left} couldn't be told, so it may still run there. This says so until {left} is back.
          </p>
        )}
      </Setting>
    </Group>
  );
}
