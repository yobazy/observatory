// The lead rules without a window: the app's own runners, started by
// `observatory serve` (lead_hand/host.rs) so what a project's lead asks for
// is carried out with every app closed. Bundled into the binary by
// scripts/build-leads.mjs. Only what a lead's work goes by runs here, and, for
// the threads in its leads' projects, the check before "done"
// (reviewRunner.ts) and failed reviews (reviewFailedRunner.ts); the rest of the app's brain (brain.ts) stays with the app.
import { useAgentsOutWatch } from "../nebula/agentsOutWatch";
import { useBatchRunner } from "../nebula/batchRunner";
import { start } from "../nebula/client";
import { useCodexSessionWatch } from "../nebula/codexSessionWatch";
import { useGitPolling } from "../nebula/git";
import { notePrefsIn } from "../nebula/landed";
import { useLeadCallRunner } from "../nebula/leadCalls";
import { startHand } from "../nebula/leadHandCopy";
import { useLeadRunner } from "../nebula/leadRunner";
import { loadHealth } from "../nebula/healthLoad";
import { useLimitWatch } from "../nebula/limits";
import { useLineageRunner } from "../nebula/lineageRunner";
import { useProgramStatusWatch } from "../nebula/programStatusWatch";
import { usePrPolling } from "../nebula/prs";
import { useQueueRunner } from "../nebula/queue";
import { useReviewFailedRunner } from "../nebula/reviewFailedRunner";
import { useReviewRunner } from "../nebula/reviewRunner";
import { useStallWatch } from "../nebula/stallWatch";
import { useStatusHooks } from "../nebula/statusHooksRunner";
import { getState } from "../nebula/store";
import { runStuckCheck } from "../nebula/stuckRunner";
import { useUsagePolling } from "../nebula/usage";
import { useWaitWatch } from "../nebula/waitWatch";

const STUCK_MS = 2 * 60_000;
const HEALTH_MS = 10_000;

await startHand();
notePrefsIn();
// The threads as nebula and their screens have them, as in App.tsx.
useProgramStatusWatch();
useStatusHooks();
useLimitWatch();
useStallWatch();
useWaitWatch();
useAgentsOutWatch();
useCodexSessionWatch();
useGitPolling();
usePrPolling();
useUsagePolling();
useQueueRunner();
// And what's done about them (brain.ts).
useLineageRunner();
useLeadCallRunner();
useLeadRunner();
useBatchRunner();
useReviewRunner();
useReviewFailedRunner();
// In an app this comes with the triage pass.
setInterval(() => {
  if (getState().loaded && getState().prefs.triageOn === true) void runStuckCheck(() => false).catch(() => {});
}, STUCK_MS);
await start();
// Which threads are stopped at a usage limit (limits.ts). An app hears it.
void loadHealth();
setInterval(() => void loadHealth(), HEALTH_MS);
