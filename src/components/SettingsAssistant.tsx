// Settings › Assistant (S97): where it lives, or Off, and how it's doing
// there. Each machine's prefs say whether its serve keeps the assistant, so
// a pick turns it on in one and off in the others, as the phone's does.
import { useCallback, useEffect, useState } from "react";
import { ASSISTANT_NAME, assistantWhere } from "../nebula/assistantHere";
import { assistantLine, homeWrite, readAssistantStatus, type AssistantStatus } from "../nebula/assistantStatus";
import { request } from "../nebula/client";
import { invokeOn } from "../nebula/hubs";
import { openLeadChat } from "../nebula/leadCalls";
import { ASSISTANT_PET } from "../nebula/leadChat";
import { machineList } from "../nebula/machines";
import { flash, openSettings, useAppState } from "../nebula/store";
import { savePrefs } from "../nebula/theme";
import { LeadAvatar } from "./LeadAvatar";
import { Group, More, Setting } from "./SettingsKit";
import "./settingsAssistant.css";

/** This machine among the choices. */
const HERE = "This Mac";
const OFF = "Off";

export function AssistantSettings() {
  const s = useAppState();
  const { prefs, hubs } = s;
  const at = assistantWhere(s);
  const machines = machineList(prefs).map((p) => p.name);
  const up = machines.filter((m) => hubs[m]?.state === "connected");
  const [statuses, setStatuses] = useState<Record<string, AssistantStatus | null>>({});
  const [busy, setBusy] = useState<string | null>(null);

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
  const on = prefs.assistantOn ? HERE : (machines.find((m) => statuses[m]?.on) ?? at.machine ?? (at.state === "off" ? OFF : (machines.find((m) => m.toLowerCase() === prefs.assistantHome?.toLowerCase()) ?? OFF)));

  const pick = async (to: string) => {
    if (busy || to === on) return;
    setBusy(to);
    const home = to === OFF ? null : to === HERE ? prefs.machineName?.trim() || "Mac" : to;
    const missed: string[] = [];
    // The one it's leaving first, so two never run at once.
    for (const m of [...machines].sort((a, b) => Number(a === to) - Number(b === to))) {
      if (!up.includes(m)) missed.push(m);
      else await invokeOn(m, "write_desktop_prefs", homeWrite(m === to, home) as unknown as Record<string, unknown>).catch(() => missed.push(m));
    }
    if (to !== HERE && missed.includes(to)) {
      flash(`Couldn't reach ${to}, so the assistant stays where it was.`, 6000);
    } else {
      await savePrefs({ ...prefs, assistantOn: to === HERE, assistantHome: home ?? undefined }).catch(() => missed.push(HERE));
      flash(missed.length ? `Couldn't reach ${missed.join(" and ")}: it may still run there` : to === OFF ? "The assistant is off" : `The assistant lives on ${to === HERE ? "this Mac" : to} now`, missed.length ? 6000 : undefined);
    }
    await load();
    setBusy(null);
  };

  const line = on === OFF ? { text: "Off. Questions go to the top lead, when it runs", tone: "wait" as const } : assistantLine({ answering: at.state === "on", away: at.state === "away" ? at.machine : on !== HERE && !up.includes(on) ? on : null, status: statuses[on] });
  const text = on === HERE && at.state !== "on" ? "Starts once this Mac serves the phone, in Machines" : line.text;
  const agent = at.agent;
  const restart = () =>
    agent &&
    request("RestartAgent", { id: agent.id }).then(
      () => flash("Restarted the assistant"),
      (e: unknown) => flash(`Couldn't restart it: ${e instanceof Error ? e.message : String(e)}`, 6000),
    );

  return (
    <Group title="Assistant">
      <Setting id="assistant-home" stack>
        <div className="setting-text">
          <span className="setting-label" id="assistant-home-label">
            Lives on
          </span>
          <span className="setting-hint">
            Answers quick questions about every project, from the pet, Quick entry and the phone.{" "}
            <More>
              It keeps its answers short and starts longer work as a task of its own, so it's free for the next question. The top lead is
              the other one: it keeps notes, talks with each project's lead and helps you decide what to do. Pick a machine that stays on,
              and the phone can reach it while this Mac sleeps.
            </More>
          </span>
        </div>
        <div className="setting-inline">
          <div className="segmented segmented-sm" role="radiogroup" aria-labelledby="assistant-home-label" aria-busy={!!busy}>
            {[...machines, HERE, OFF].map((m) => (
              <button key={m} type="button" role="radio" aria-checked={on === m} className={on === m ? "is-on" : ""} disabled={!!busy} onClick={() => void pick(m)}>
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
              {busy ? "Moving it…" : text}
              {!busy && at.state === "on" && agent?.model ? ` on ${agent.model}` : ""}
            </span>
          </span>
          {on === HERE && at.state !== "on" && (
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
      </Setting>
    </Group>
  );
}
