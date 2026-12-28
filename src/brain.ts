// The app's brain: the runners that act on their own while the app is open
// (check-ins, reminders, auto close, leads, the triage and tagging passes, reviews,
// pushing after a turn, starting queued dispatch tasks), and what it writes
// into the machine's config for the agents' hooks (permissions, scopes). The Mac app runs
// them. The web build (a browser or a phone on the hub, S41) doesn't: a
// phone that sleeps would run them in fits, and two open pages would each
// send the same check-in. S43 moves them onto the hub itself.
import { usePushAfterTurn } from "./nebula/pushRunner";
import { useBatchRunner } from "./nebula/batchRunner";
import { useTaggingRunner } from "./nebula/taggingRunner";
import { useTriageRunner } from "./nebula/triageRunner";
import { useStuckWatch } from "./nebula/stuckRunner";
import { useLeadRunner } from "./nebula/leadRunner";
import { useHandNotes } from "./nebula/leadHandNote";
import { useLeadCallRunner } from "./nebula/leadCalls";
import { useThreadIndexRunner } from "./nebula/threadIndexRunner";
import { useLineageRunner } from "./nebula/lineageRunner";
import { useParkRunner } from "./nebula/parkRunner";
import { useReviewRunner } from "./nebula/reviewRunner";
import { useReviewFailedRunner } from "./nebula/reviewFailedRunner";
import { useAutoClose } from "./nebula/autocloseRunner";
import { useCheckInRunner } from "./nebula/checkinRunner";
import { useReminderRunner } from "./nebula/reminderRunner";
import { usePermissionsSync } from "./nebula/permissionsRunner";
import { useScopesSync } from "./nebula/scopesRunner";
import { useAutocleanRunner } from "./nebula/autocleanNote";
import { useSweepRunner } from "./nebula/sweepRunner";
import { useProjectFieldsSync } from "./nebula/projectFieldsRunner";
import { IS_WEB } from "./web/platform";

/** Mount once, in App. IS_WEB is fixed at build time, so the hooks are
 *  called the same way on every render. */
export function useBrain() {
  useAutocleanRunner();
  if (IS_WEB) return;
  usePushAfterTurn();
  useBatchRunner();
  useSweepRunner();
  useTaggingRunner();
  useTriageRunner();
  useStuckWatch();
  useLeadRunner();
  useLeadCallRunner();
  useHandNotes();
  useThreadIndexRunner();
  useLineageRunner();
  useParkRunner();
  useReviewRunner();
  // S203: a failed review goes to the thread that built the pull request.
  useReviewFailedRunner();
  useAutoClose();
  useCheckInRunner();
  // S120: a thread you asked to be reminded of, back in Follow up.
  useReminderRunner();
  usePermissionsSync();
  useScopesSync();
  // S95: a project's settings where the phone reaches them.
  useProjectFieldsSync();
}
