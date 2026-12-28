// The phone put away with a reply still going (woken, checked, or between
// its words and its Enter): the sockets stay for it as they do for Home's
// tasks (beforeAway.ts), for the few seconds iOS gives. One its machine is
// out of reach of waits, as ever.
import { beforeAway } from "./beforeAway";
import { goingNow, onOutbox } from "./outbox";

export function settled(): Promise<void> | null {
  if (!goingNow()) return null;
  return new Promise((done) => {
    const off = onOutbox(() => {
      if (goingNow()) return;
      off();
      done();
    });
  });
}

beforeAway(settled);
