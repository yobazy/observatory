// The browser preview's leads: what was said to each, by you or by the app,
// and what it said. storefront's speaks the desk's lines (S149); marketing-
// site's is from before them, asleep, with a "Needs you" list; billing-api's
// has more questions than fit at once.
type Said = { you: string; ago: number } | { said: string; ago: number };

const LEADS_NOW = "[observatory] leads: Lead billing-api (/Users/dev/billing-api), Lead marketing-site (/Users/dev/marketing-site), Lead storefront (/Users/dev/storefront)";

/** Each mock lead's project and its chat, after its starting prompt. */
export const LEADS: Record<string, { project: string | null; said: string[]; chat?: Said[] }> = {
  lead0: {
    project: "p0",
    chat: [
      { you: "Add size and color facets to search, and open a PR when it's green.", ago: 60 * 7 },
      {
        said: "Starting that on a new branch. The brief points it at `src/search/facets.ts`, says what done looks like, and tells it to run `npm test` before it opens the PR.\n\nSTART search-facets: Add size and color facets to the search page. They live in src/search/facets.ts. Done is both facets filtering results, with tests. Run npm run build && npm test, then open a PR.",
        ago: 60 * 7,
      },
      { you: "[observatory] started search-facets (agent a12)", ago: 60 * 7 - 1 },
      { you: "[observatory] PR merged #121: Search Facets on search-facets (agent a12): merged", ago: 60 * 5 },
      { said: "Noted.", ago: 60 * 5 },
      { you: "Cart sync races when two tabs are open. Make it apply one update at a time.", ago: 40 },
      { said: "On it. The new thread is on `cart-sync`, and I'll keep an eye on its checks.\n\nSTART cart-sync: Make cart sync apply one update at a time; two tabs race in src/cart/sync.ts. Done is a test with two tabs. Run the checks, then open a PR.", ago: 40 },
      { you: "[observatory] started cart-sync (agent a2)\n[observatory] CI failed #128: Sequential Cart Sync on cart-sync (agent a2): e2e", ago: 20 },
      { said: "The two-tab test failed. I've told the thread to run the end-to-end suite and push the fix.\n\nNUDGE a2: CI failed on e2e. Run npm run e2e, fix the two-tab test and push.\n\nNOW: The cart fix is written; I'm waiting for its two-tab test to pass before asking you to merge.", ago: 19 },
      { you: "[observatory] nudged a2\n[observatory] finished: Sequential Cart Sync on cart-sync (agent a2): Needs review of the redirect", ago: 4 },
    ],
    said: [
      "NOW: The cart fix is ready to look at, and two things on it are yours to decide.\n\nQUESTION Cart retries: When a shopper's cart can't save three times in a row, should we stop and tell them? | about: cart-sync | why: It changes what shoppers see, and nothing in the notes says which you'd want. | wait: it keeps retrying silently, as it does today | A Stop and tell them (my pick): they see \"Your cart isn't saving\" with a Try again button | B Keep trying quietly: they see nothing, and may lose what they added\n\nQUESTION Refund emails: Who should refund emails come from? | why: The address is a promise to customers that someone reads it. | A Support: replies land in the support inbox | B A no-reply address: nobody sees replies\n\nASK merge #128: the two-tab fix is pushed, and you asked for this",
    ],
  },
  // Before the desk: a decision, then an update landing after it.
  lead1: {
    project: "p1",
    chat: [
      { you: "Why is the hero so slow to paint?", ago: 30 },
      {
        said: "The hero image is 2.4 MB and isn't lazy-loaded.\n\n**Needs you**\n\n1. Shrink it now?  A START a task to serve it as AVIF at 1600px · B later\n\n🟠 Keep open: decision 1 is waiting on you.",
        ago: 29,
      },
      { you: "[observatory] finished: Lighthouse Fixes on main", ago: 5 },
    ],
    said: ["Lighthouse Fixes finished and merged. The hero redesign is waiting on you for a permission prompt.\n\n🟠 Keep open: the hero image decision is waiting on you."],
  },
  lead4: {
    project: "p4",
    said: [
      [
        "NOW: Invoices are paused until we agree how to handle the rate limit; the rest can wait.",
        "QUESTION Invoice batches: Should the weekly invoices go out in smaller groups? | why: It makes the run take an hour longer. | wait: this week's invoices stay unsent | A Groups of 50 (my pick): slower, but none get refused | B One go, as now: it can stop partway again",
        "QUESTION Unsent invoices: Send the 212 invoices that didn't go out now, or with next week's? | why: Customers see the date they arrive. | A Now: they arrive today | B Next week: customers get two at once",
        "QUESTION Late fees: Should a late invoice still add a late fee? | why: It's money, and it was our mistake. | A Skip it this once (my pick): nobody pays for our delay | B Charge as usual: some customers will write in",
        "QUESTION Currency rounding: Round prices per item or on the total? | why: Finance has to live with it. | A Per item: matches the receipts | B On the total: matches the bank",
        "QUESTION Old webhooks: Turn off the old payment notifications? | why: One customer may still use them. | A Turn them off: that customer stops hearing from us until they switch | B Keep them a month: we look after both",
        "QUESTION Tax report: What should the tax report be called? | why: Your accountant reads it.",
        "QUESTION Test cards: Can the test suite charge a real card for one cent? | why: It's your card. | A Yes: we'd catch bank refusals before customers do | B No (my pick): we keep using the bank's pretend cards",
        "QUESTION Invoice footer: Keep the old address in the footer? | why: Only you know if the office has moved. | A Keep it | B Remove it",
      ].join("\n"),
    ],
  },
  // pc's own storefront lead (mockRemote.ts), beside this Mac's.
  "pc-lead": {
    project: null,
    said: ["NOW: The nightly search rebuild is running; I'll check it finished before morning.\n\nQUESTION Search rebuild: Should the nightly rebuild email you when it fails? | why: It's your inbox. | A Yes (my pick): one email, only on a failure | B No: it shows in the Inbox here"],
  },
  // The assistant on pc (S97), as you text it from the phone or the pet.
  "pc-assistant": {
    project: null,
    chat: [
      { you: "what's waiting on me?", ago: 60 * 26 },
      { said: "GPU Thumbnails in render-farm needs a yes to use the GPU queue. Nothing else is stuck.", ago: 60 * 26 },
      { you: "make the nightly reindex email me if it fails", ago: 60 * 3 },
      { said: "Started nightly-reindex in storefront.", ago: 60 * 3 },
      { you: "how's that one going?", ago: 19 },
    ],
    said: ["It's rebuilding the index now, 60% through. The email part is written and tested.\n\n**Needs you**\n1. Who should get it?  A You · B You and David"],
  },
  leadtop: {
    project: null,
    chat: [
      { you: "[observatory] leads: Lead storefront (/Users/dev/storefront), Lead marketing-site (/Users/dev/marketing-site), Lead billing-api (/Users/dev/billing-api)", ago: 60 * 9 },
      { said: "Morning. Three leads are running, six tasks are open, and two things are waiting on you. Sequential Cart Sync in storefront has a question about failed cart syncs.", ago: 60 * 9 - 1 },
      { you: "Spend tonight on billing-api: the weekly invoice job should retry in smaller batches.", ago: 50 },
      { said: "Passed to the billing-api lead. It will start a thread for it and ask you before anything merges.\n\nPASS billing-api: Make the weekly invoice job retry in batches of 50 when it hits a rate limit.", ago: 50 },
      { you: "[observatory] passed to Lead billing-api", ago: 49 },
      // Told the same leads again, as each reconnect to pc used to (its
      // replies say nothing new), then one that did stop.
      ...[44, 38, 33, 27].flatMap((ago) => [
        { you: LEADS_NOW, ago },
        { said: "The lead list hasn't changed, so there's nothing to update.\n\n🟠 Keep open: this is the Lead session, and decisions 1 and 2 are open.", ago },
      ]),
      { you: LEADS_NOW.replace("Lead marketing-site (/Users/dev/marketing-site), ", ""), ago: 21 },
      { said: "The marketing-site lead has stopped, and I've updated my notes. Two leads are still running: billing-api and storefront.\n\nUntil it's back, I'll answer its questions from the project's own files, and I can't pass work to it.\n\n🟠 Keep open: this is the Lead session, and decisions 1 and 2 are open.", ago: 21 },
      { you: "What should run tonight while I sleep?", ago: 16 },
    ],
    said: [
      "**Three jobs can run overnight without you.**\n\n✅ Nothing is blocked · 🟠 two choices are yours\n\n**Needs you**\n1. Let billing-api resend the 212 unsent invoices?  A Resend tonight — customers get them by morning · B Wait — they go with next week's\n2. How far may storefront go on cart sync?  A Open a PR — you merge it · B Merge when green — it ships while you sleep\n\n**Details**\n- storefront: the two-tab test, then the end-to-end suite\n- billing-api: smaller invoice batches, with a dry run first\n- marketing-site: hero images as AVIF\n\n🟠 Keep open: decisions 1 and 2 are waiting on you.",
    ],
  },
};

/** What a mock lead answers, in turn, to what you say to it. */
export const LEAD_ANSWERS = [
  "Got it. I've written that into my notes, so I won't ask again, and I'll tell the next task that runs into it.",
  "That's in the project's CLAUDE.md under Checks: npm run build, then npm test. Source: CLAUDE.md, line 12.",
  "Nothing new since this morning. Ask me where something lives and I'll find it.",
  // A card, so a lead's card reply can be seen landing in the chat.
  "**Cart sync is fixed in #61, and #128 waits on one e2e test.**\n\n✅ Sync fix merged · 🟠 e2e failing · ⚪ Search Facets idle\n\nThe two-tab test still races on a slow runner. I've asked Sequential Cart Sync to rerun it with the queue on.\n\n**Needs you**\n1. Merge #128 once e2e passes?  A Merge then — I merge it the moment the e2e run is green · B Wait for me — it stays open until you've looked at it\n\n**Details**\n- `src/cart/sync.ts` applies one update at a time\n- The e2e suite takes about 4 minutes",
];

/** What a mock lead says back: an answer to a question is noted, a question
 *  you didn't follow is worded again, and your own words get a reply. */
export function leadSays(you: string, n: number): string {
  if (/^\[observatory\] the user didn't follow "Cart retries"/m.test(you))
    return "QUESTION Cart retries: If someone's shopping cart won't save, should the shop tell them? | about: cart-sync | why: Shoppers will see it, so it's your call. | wait: nobody is told, as today | A Tell them (my pick): a message says the cart isn't saving, with a button to try again | B Say nothing: it keeps trying, and they may lose what they added";
  if (you.trimStart().startsWith("[observatory]")) return "Noted.";
  return LEAD_ANSWERS[n % LEAD_ANSWERS.length];
}

/** What the assistant answers, in turn. */
export const ASSISTANT_ANSWERS = [
  "Three threads need you:\n\n- **Sequential Cart Sync** in storefront: may it edit sync.ts?\n- **GPU Thumbnails** in render-farm: may it use the GPU queue?\n- **Hero Section Redesign** in marketing-site: a permission prompt\n\n**Needs you**\n1. Say yes to the cart edit?  A Yes · B Open it first",
  "Done. Sequential Cart Sync is carrying on, and I'll say when its tests pass.",
  "Nothing failed overnight. Two PRs merged in storefront.",
];
