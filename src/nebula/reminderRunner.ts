// Remind me's clock (S120): once a minute, a reminder that has come due puts
// its thread at the top of Follow up, marked "Reminder", and a banner says
// so (none in quiet hours: notify.ts). The times and the store are
// reminders.ts's.
import { allLanded } from "./landed";
import { useEffect } from "react";
import { flagFollowUp } from "./organize";
import { notify } from "./notify";
import { getState, projectOfWorktree, subscribe } from "./store";
import { clearReminder, due, fired, pendingReminders, settleFired } from "./reminders";

let checking = false;

async function check() {
  if (checking || !getState().loaded) return;
  checking = true;
  try {
    const now = Date.now();
    for (const r of due(pendingReminders(), now)) {
      const agent = getState().agents[r.agent];
      // A thread that's gone has nothing to come back to.
      if (!agent) {
        if (!allLanded(getState())) continue;
        clearReminder(r.agent);
        continue;
      }
      // Tried again next minute when the flag can't be saved.
      if (!(await flagFollowUp(agent.id, now))) break;
      fired(agent.id, now);
      const project = projectOfWorktree(getState(), agent.worktree_id)?.name;
      void notify(`Reminder: ${agent.name}`, `${project ? `${project} · ` : ""}It's at the top of Follow up.`).catch(() => {});
    }
    settleFired(getState().prefs.followUps ?? {});
  } finally {
    checking = false;
  }
}

/** Mount once: looks once the threads are in, then each minute. */
export function useReminderRunner() {
  useEffect(() => {
    let started = false;
    const off = subscribe(() => {
      if (getState().loaded && !started) {
        started = true;
        void check();
      }
    });
    const tick = setInterval(() => void check(), 60_000);
    return () => {
      off();
      clearInterval(tick);
    };
  }, []);
}
