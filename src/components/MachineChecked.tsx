// When a machine was last looked at (S135), so its state is never a guess:
// "Checked at 12:12 AM · Check again" under it in Settings › Machines and
// the status bar's Machines item, and the same words in a machine tag's
// tooltip. One that's been unreachable over a day says the day it was last
// seen first ("Seen Dec 14 · checked at 9:29 AM"). The words are
// machineHealth.ts checkedWords; the looks are machineWatch.ts's.
import { checkedWords, type Health } from "../nebula/machineHealth";
import { clock24 } from "../nebula/quietStrip";
import { checkNow } from "../web/machineWatch";
import "../web/machines.css";

const H24 = clock24();

/** The words alone, for a tooltip or a note; nothing before the first look. */
export const checkedLine = (h: Health | undefined) => checkedWords(h, Date.now(), H24);

/** The line, with Check again (a look by hand at each of `urls`). A look by
 *  hand shows Checking… in its place; the routine one every 30 seconds
 *  leaves the line alone. */
export function CheckedLine({ health, urls, label, className = "" }: { health: Health | undefined; urls: string[]; label: string; className?: string }) {
  const byHand = health?.busy && health.state === "checking";
  const words = byHand ? "Checking…" : checkedLine(health);
  return (
    <span className={`machine-checked ${className}`}>
      {words}
      {!byHand && (
        <>
          {words ? " · " : ""}
          <button
            type="button"
            className="link-btn"
            disabled={health?.busy}
            onClick={(e) => {
              e.stopPropagation();
              for (const url of urls) void checkNow(url, true);
            }}
            aria-label={label}
          >
            Check again
          </button>
        </>
      )}
    </span>
  );
}
