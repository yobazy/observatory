// Settings › Machines: each machine carrying out its own project leads'
// instructions (S165), with a switch apiece. The machine keeps the switch and
// does the work (src-tauri lead_hand/).
import { useEffect } from "react";
import type { Hand } from "../nebula/leadHand";
import { readHands, setHandOn, useHands } from "../nebula/leadHandNote";
import { useAppState } from "../nebula/store";
import { More, Setting, Switch } from "./SettingsKit";

const ONLY_OPEN = "Leads here are acted for only while Observatory is open";

function hint(h: Hand): string {
  if (!h.on) return ONLY_OPEN;
  if (!h.running) return `${ONLY_OPEN}: ${h.why ?? "its server isn't running"}`;
  const n = h.leads.length;
  return n ? `Acting for ${n} ${n === 1 ? "lead" : "leads"}, with every app closed too` : "Ready, with no project lead here to act for";
}

export function LeadHands() {
  const { prefs } = useAppState();
  const all = useHands();
  useEffect(() => void readHands(), []);
  const machines = Object.keys(all).sort();
  return (
    <Setting id="lead-hands" stack>
      <div className="setting-text">
        <span className="setting-label">Act for project leads with this app closed</span>
        <span className="setting-hint">
          A machine&apos;s server starts tasks, nudges, merges and archives for the project leads on it while your Mac sleeps.{" "}
          <More>
            By the same limits as here: each lead&apos;s level, its tasks at once, nudges per hour, your budgets, and what GitHub says of the exact commit. What
            needs you still waits for you. Releases wait for the Mac. Turned off, an open Observatory does it instead.
          </More>
        </span>
      </div>
      <div className="autoclean-machines">
        {machines.map((m) => {
          const id = `set-lead-hands-${m || "here"}`;
          return (
            <div key={m} className="autoclean-machine">
              <div className="autoclean-row">
                <div className="setting-text">
                  <label className="setting-label" htmlFor={id}>
                    {m || prefs.machineName?.trim() || "This machine"}
                  </label>
                  <span className="setting-hint">{hint(all[m])}</span>
                </div>
                <Switch id={id} on={all[m].on} onChange={(on) => void setHandOn(m, on)} />
              </div>
            </div>
          );
        })}
        {!machines.length && <span className="setting-hint">No machine has said yet.</span>}
      </div>
    </Setting>
  );
}
