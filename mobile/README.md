# Observatory for iPhone

The native phone app for Observatory, in React Native (Expo SDK 58, expo-router, the new
architecture). It pairs with `observatory serve` on each machine (docs/SERVE.md), over the
tailnet, and shows every paired machine's threads at once, by project: what needs you, the
conversation, the terminal, and New task.

## On the Mac: build and install on your iPhone

Xcode builds and signs it on the Mac; nothing goes through a cloud build.

Once, on the Mac:

1. Install Xcode from the App Store, open it once, and sign in under Xcode › Settings › Accounts
   with your Apple ID (a free account installs for 7 days; the paid program for a year and
   TestFlight).
2. On the iPhone: Settings › Privacy & Security › Developer Mode on (it restarts). Plug it in by
   USB once and tap Trust. After that Xcode also finds it over Wi-Fi on the same network.
3. Node 20 or newer.

Then, from a clone of this repo:

```sh
cd mobile
npm ci                 # also bundles xterm for the terminal (postinstall)
npm run ios            # scripts/ios.sh: makes ios/ if needed, builds, installs on the phone you pick
```

The first run asks which phone. It signs with the team of the Developer ID certificate in your
keychain (or `APPLE_TEAM_ID=…`), and Xcode registers the bundle id `dev.bazil.observatory.mobile`
with Push Notifications under that team. "No Accounts" means Xcode › Settings › Accounts has no
Apple ID yet. A free Personal Team can't have push: build with `scripts/ios.sh --no-push`. If Xcode
says the id is taken, change it in app.json and run `scripts/ios.sh --clean`. It installs a release build, which carries its JavaScript and runs without the Mac.
From Xcode, set Product › Scheme › Edit Scheme › Run › Build Configuration to Release for the
same. A debug build (`npm run ios:debug`) loads its JavaScript from Metro on the Mac instead:
keep that terminal open, phone and Mac on the same network.

`ios/` is generated from app.json and isn't committed. `scripts/ios.sh --clean` makes it afresh
(after changing app.json or adding a native module).

### Updates over the air

After one install from Xcode, the app takes its JavaScript and pictures from pc over the tailnet,
so a change that's only JavaScript reaches the phone without the Mac. No Expo account, no EAS: pc's
`observatory serve --updates DIR` serves them (docs/SERVE.md, "The iPhone app's updates").

Once, on the Mac (the install that puts expo-updates in), from this repo up to date:

```sh
cd mobile
npm ci
npm run ios   # a release build that updates itself from pc
```

`scripts/ios.sh` says "Updates over the air from …/updates/manifest" and makes `ios/` afresh for
it. It finds pc on the tailnet by itself; `OBSERVATORY_UPDATES_URL=https://…:7443` points it
elsewhere, and `OBSERVATORY_UPDATES_URL=` (empty) builds one that never looks. pc's server needs
`--updates`.

Then, on pc, after a change to the app's JavaScript:

```sh
cd mobile && scripts/publish-update.sh /data/observatory/updates
```

The app looks when it starts and whenever it comes to the front (at most once a minute), and
downloads in the background. Home then shows **Update ready · Restart** (✕ puts it away until the
next one), as does Settings › App; otherwise it starts the next time the app is opened from cold.
Settings › App says what's running (the update's
id and date, or the installed build) and the build's runtime version. A debug build and the web
build do none of this.

A native change still needs Xcode: a new native module, a plugin, an app.json field that goes into
the iOS project (permissions, entitlements, icon, bundle id), or an Expo SDK upgrade. The runtime
version is a fingerprint of all that (`fingerprint.config.js`), worked out the same way by the Xcode
build and by `publish-update.sh`, so an update made after such a change has another runtime
version and never reaches a build it doesn't fit. To check the two agree, compare `npx
expo-updates runtimeversion:resolve --platform ios` on the Mac with what `publish-update.sh`
printed, or with Settings › App on the phone. A `--no-push` build has its own runtime version: publish
for it with `OBSERVATORY_NO_PUSH=1 scripts/publish-update.sh …`.

If an update fails to start, expo-updates goes back to the one before it (or the installed build)
and looks for a newer one.

### TestFlight, through Xcode

Needs the paid Apple Developer Program.

1. `npm run ios:xcode` (makes ios/ if needed and opens `ios/Observatory.xcworkspace`).
2. In Xcode: the Observatory target › Signing & Capabilities › your team. Bump the version or build
   number in app.json (`version`, and `ios.buildNumber`) for each upload, then `--clean` again.
3. Choose "Any iOS Device (arm64)" as the destination, then Product › Archive.
4. In the Organizer that opens: Distribute App › App Store Connect › Upload.
5. In App Store Connect › TestFlight, add yourself as a tester once it's processed (a few
   minutes); install from the TestFlight app on the phone.

## Pairing

On the Mac, the usual way: the Mac app's Settings › Machines › This Mac › **Let my phone connect**
(it runs the Mac's server and puts it on the tailnet; docs/SERVE.md), then **Pair a phone**. Point
the iPhone's Camera at the QR code: it opens this app's Pair screen with the Mac's address and the
code filled in; tap Pair. The code works once, for 10 minutes. The same pane lists the paired
phones, with Revoke.

On pc, or any machine without the app: `observatory pair`. It shows a code and an
`observatory://pair?host=…&code=…` link, with a QR code of it for the iPhone's Camera. Or on the phone, open the link (or copy it and tap Paste link
or code on the Pair screen, or type the address and code). The app trades the code for a token at `POST /pair`, keeps it in the
iOS keychain, and sends it as `Authorization: Bearer …` from then on. Tailscale has to be on:
every machine is reached at its tailnet address (`pc.<tailnet>.ts.net:7443`).

Settings › Machines lists the paired machines, each with whether it's reached: ⋯ to open a terminal
on it, rename it, give it another address (the same machine, still paired), or remove it. The app
is connected to all of them at once; there's nothing to switch. If a machine revokes this phone,
Home and Settings say to pair it again.

## What's in it

- The shell is iOS's own: its tab bar (`(tabs)/_layout.tsx`, the router's native tabs), large titles
  and header (`components/TabPage.tsx` on a tab, the stack's on the rest), and the buttons and
  pull-down menus in it. A screen says its buttons once, as `Tool`s (`components/tools.tsx`): iOS
  draws them with SF Symbols, the web preview draws ours and opens a menu as a sheet. Lists under a
  tab's title take `UNDER_BAR` and `FOOT`. `lib/tabs.tsx` has the five and when each is first drawn.
  All of it is in the builds out there, so it goes over the air.
- `src/app/`: the screens (expo-router). `(tabs)/` is the tab bar's five (S75, S83): Home (S172: one
  box that works out which project a task is for, `nebula/homeGuess.ts` and `homeDesk.ts` over the
  desktop's `homeRoute.ts` and `homeOut.ts`, then what needs you and Recent), the assistant's chat a tap away on it (`app/chat.tsx`),
  Tasks,
  Decisions (every open decision on every machine, answered in place card after card: a reply's
  card with its buttons and Send, or a prompt in its terminal; swipe or ⋯ to put one away;
  `nebula/decisions.ts`, `components/DecisionCard.tsx`, the desktop's rules from the shared
  `src/nebula/waiting.ts`; each thread's newest messages only, then what came since,
  `nebula/decisionReads.ts`; round 1: each card folded to its questions and short option chips
  with the reply's pick starred, ★ Send its picks or a swipe right held 4 s with Undo, Waiting
  now and Older, machine and project chips, what each thread waits on kept between launches:
  `components/DecisionReply.tsx`, `DecisionChips.tsx`, `nebula/decisionView.ts`, `laterSend.ts`,
  `decisionSend.ts`, `foundCache.ts`; round 2: the question leads, the button says what it sends (`Send ★ 1 B · 2 A`, `Use its 2 ★ picks`), a tap answers a one-decision card with Undo, the badge counts Waiting now; the reader's card shares `Options` and `CardSend.tsx`), Projects (each project once, its threads from every machine it's on,
  `components/ProjectList.tsx`). `settings` is the last tab, which counts what wants you there (Machines, Notifications per machine, Appearance: the desktop's themes from
  `src/nebula/palettes.ts`, read once at launch from the keychain, `theme.ts`, so picking one restarts
  the app; Usage, App: version, updates). `usage` is the plan limits per machine, one card per account, opened from
  Settings › Usage or the usage line on Projects. A machine on an older Observatory says so on its
  Machines row, with how to update it (`nebula/olderServer.ts`). A machine's screens are under `h/[host]/`: `thread/[id]`, `terminal/[id]` (a
  thread's, or a terminal tab's with `?kind=terminal`, such as a shell from a project's or a
  machine's ⋯: `nebula/shell.ts`), `changes/[id]`, `files/[id]`, `file`. `thread/[id]` takes an
  old `observatory://thread/<id>` link to the machine with that thread. `new` (New task: the
  project, the task, the machine it runs on, a new worktree or a checkout, an agent or a terminal;
  each project's last choices and an unsent draft kept, `nebula/taskMemory.ts`), `add`
  (Add project: open a folder, clone, or a new one, on a paired machine), `pair`.
- `src/api/`: everything said to the server over HTTP: `api.ts` (/pair, /hello, /push/apns),
  `hosts.ts` and the keychain. `socket.ts` (the `/ws` protocol, backoff, ping, the 4401 revoked
  close) and `address.ts` are the repo's `src/hub/`, shared and tested at the root.
- `src/nebula/`: a connection to every paired machine (`conns.ts`: the shared Fleet,
  `src/hub/fleet.ts`, for the sockets and each machine's world, `src/hub/world.ts`; a
  `HostClient` per machine, `hostClient.ts`, for requests with Ack/Error, terminal input and
  output and transcripts; `conn(hostId)` reaches one). The store keeps each machine's world,
  hello and desktop prefs under its host id; thread ids only mean something on their own machine,
  so lists, drafts and questions key by `hostId/agentId`. Projects grouped across machines as Orca
  does (`src/nebula/projectGroups.ts`: GitHub owner/repo, else the canonical remote, else one per
  machine; `fleet.ts` asks each project's origin once) and their threads, a machine at a time when a project is on several (`machineBlocks.ts`), each in one order
  (`src/nebula/projectThreads.ts`); the screen reader for questions (xterm headless); New task's
  requests and steps (`newTask.ts`, `startTask.ts`, `worktrees.ts`).
- A lead's thread opens as its project's chat, as on the desktop (`components/LeadChat.tsx`;
  `nebula/leads.ts` finds each machine's leads, `leadFeed.ts` reads its tasks and asks from its
  transcript, `leadOutbox.ts` holds what you say until its turn ends). While a thread works, its live line says what
  it's doing and what its terminal last printed (`nebula/liveLine.ts`, `components/LiveLine.tsx`). What a thread's terminal
  asks is answered from the reader (`nebula/terminalAsk.ts`, `components/AskPanel.tsx`,
  `TypeIn.tsx`). All of it per machine, keyed by host id.
- A reply written as a card reads as one, its decisions' lettered options as buttons and one
  "Send 1 A · 2 B" for them all (`components/ReplyCard.tsx`, `AnswerBar.tsx`, `ReplyEntry.tsx`;
  `nebula/replyCards.ts`, `cardPicks.ts`, `useCards.ts`, the desktop's `replycard.ts` shared); a
  card that asks you waits on the Decisions tab, answered there.
- A comparison, checklist, chart, pictures or form in a reply is drawn with the phone's own
  controls (`components/blocks/`, read by the desktop's `replyBlocks.ts`; what they are:
  [docs/INTELLIGENT-UI.md](../docs/INTELLIGENT-UI.md)). What you fill in or tick is kept with your
  drafts and goes with your next answer, named on the line over Send; × leaves it out,
  and a one-tap answer (Go ahead) takes it too. In a message that didn't go it stays there, locked, until
  Retry or Edit
  (`nebula/replyBlocks.ts`, `answer.ts`). A card with a form is never answered by a swipe or one tap.
- What a thread made opens full screen at `h/[host]/preview` (`components/Previewer.tsx`,
  `PreviewBody.tsx`, `PageView.tsx`, `FileChips.tsx`): pictures with Before / After from git
  (`git_file_before`), Markdown, pages, PDFs and videos over `GET /preview/…`, CSV and text; it
  reloads when the file changes, and comments pinned on it go back to the thread as one prompt
  (`nebula/previewFiles.ts`, `previewComments.ts`, the desktop's `commentText.ts`).
- Motion and moments of joy (S82): `src/lib/joy.ts` (timings, the Reduce Motion switch, when a
  moment is earned and the once-per-event rule, a sheet's drag; tested), `lib/motion.ts` (Reduce
  Motion followed live, layout changes animated, Settings › App › Celebrations),
  `components/Motion.tsx` (press, pop, sparks, ripple, breathing, rolling counts, placeholders)
  and `Moments.tsx` (All clear on Decisions, a newly paired machine on Home). React Native's Animated on
  the native driver, and for what a finger drags react-native-reanimated with -gesture-handler
  (`lib/swipe.ts`, `lib/sheetDrag.ts`). Both came in with expo-router, so they're in the builds out
  there: package.json pins the exact versions those have, and another version is a native change.
- Swiping a thread's row (Home, Tasks, Projects): left archives it with Undo, right marks it read
  (`nebula/rowSwipes.ts`, `components/SwipeRow.tsx`); VoiceOver has both as actions.
- What you send a thread (S84): `src/nebula/outbox.ts` takes it at the tap and shows it at once
  (Sending…, Sent, Goes when its turn ends, Not sent with Retry and Edit;
  `components/Outgoing.tsx`), goes on if you leave the thread or the connection drops, never
  types it twice, and lets the transcript's copy take its bubble's place. Every step has a time
  limit and says itself (`nebula/outWords.ts`: checking, starting it, waiting for the machine);
  stuck before a key went, it offers Cancel and Retry. Per machine and thread;
  S77's lead outbox is a layer over it. Tested through the real connection to a fake socket
  (`tests/outbox.test.ts`, `tests/hostSim.ts`).
- Session health (S85): each machine's threads' context, idle compactions and auto-continue
  (`nebula/health.ts`, from `threads_health` and the `observatory://health` event), shown by
  `components/Health.tsx`: the meter under a thread's name (a mark on a row from 80% used), the
  "Context compacted while idle" divider, the "Auto-continue at …" card with Don't, and Settings ›
  Sessions (each machine's two switches). The words are the desktop's `src/nebula/sessionHealth.ts`.
- Chats as Duet has them (S105): your messages in a deep tint of the project's colour (its
  colour from any machine, else its name's hue; the assistant's and the top lead's keep the plain
  one), replies on neutral grey, and the time only where 30 minutes or a day have passed
  (`components/Bubble.tsx`, `lib/bubbles.ts`, `nebula/chatDividers.ts` over the desktop's
  `chatTime.ts`, `nebula/useProjectHue.ts`).
- A reply arriving (S106): a thread's conversation (`components/ThreadChat.tsx`) shows Seen
  under your message, a pill whose word changes in place while it works (a tap opens the
  terminal), Stop for Send, and the reply landing whole with its chips just behind and a light tap
  (`nebula/useArrival.ts` over the desktop's `arrival.ts`, `components/Arrival.tsx`).
- `src/theme.ts`: the palette, `TAP` (44 points, the least a thing you tap measures), `SLOP` (a
  text link's reach to it) and the type scale `T`; new and touched code uses them.
- `src/terminal/`: xterm's page for the WebView, inlined (`npm ci` writes
  `xterm.generated.ts`).
- `src/push/`: notifications: permission, the token to each machine, the category's actions,
  where a tap goes (`route.ts`, tested).
- `src/lib/updater.ts`, `appUpdate.ts`, `components/AppUpdate.tsx`: updates over the air;
  `scripts/publish-update.sh` and `update-manifest.mjs` publish them.

Code shared with the desktop is imported, not copied: `@shared/…` is the repo's `src/` (Metro
watches it; see metro.config.js). Only pure modules come that way: nebula's types, the thread
order, priorities, ages, the transcript helpers, the question reader, the terminal keys, branch
names and the harnesses Settings has on.

## Checks

```sh
npm run check          # tsc --noEmit, then the unit tests (vitest)
npx expo export -p ios # the iOS bundle builds
npx expo-doctor        # the dependencies fit the SDK
```

## Without a phone: the web build (dev only)

For working on it from Linux (no simulator), the same app runs in a browser:

```sh
EXPO_PUBLIC_DEV_SAME_ORIGIN=1 npx expo export -p web     # npm run export:web:dev
observatory serve --port 7480 --web mobile/dist --owner you@example.com   # against the sandbox daemon
```

behind a proxy that adds `Tailscale-User-Login` (docs/SERVE.md, "Trying it without tailscale
serve"). With `EXPO_PUBLIC_DEV_SAME_ORIGIN=1` the page talks to the server it came from, as the
web app does, and may pair with `localhost` over plain HTTP. Neither is ever on in a phone
build. Haptics, the keychain and the WebView are stand-ins there (localStorage, an iframe).
Only ever against the sandbox daemon.

## Notifications and dictation

Notifications need the machine to send them: run `observatory serve` there with an APNs key
(`--apns-key AuthKey_XXXX.p8 --apns-key-id XXXX --apns-team-id YYYY`; docs/SERVE.md), made in
the Apple Developer site under Keys with Apple Push Notifications on. A build installed from the
Mac is signed for development, so its notes go through APNs' sandbox; the app tells the machine
which when it registers. After the first pairing the home offers to turn them on; later, Settings ›
Notifications: a switch per machine, and Test.

The icon's number is the Decisions tab's badge: `push/icon.ts` sets it while the app is open, and tells
each machine that pushes what the others have; closed, the machine's serve sets it (docs/SERVE.md, "The
number on the icon"). What's put away is kept with each thread's machine too (`nebula/awaySync.ts`).

The mic shows when the machine was started with `--whisper` (docs/SERVE.md). It records m4a and
sends it to `/transcribe`; the words land in the reply box, unsent.

## Reporting a bug

Take a screenshot while the app is open (iOS, and Android 14 on) and a sheet slides up with the
app's own view of that moment, a comment box, Send and Dismiss. The picture is the app's window,
captured as the screenshot is taken (react-native-view-shot), so no photo access is asked for.
Settings › App › Report a bug opens the same sheet without a picture. Send puts the picture on the
machine (`POST /upload`, into `/tmp/observatory-uploads/`) and starts a new thread in the
observatory project, on a `bug-…` worktree, with the comment, the picture's path, the screen, the
app's version and update, and the time as its brief (src/nebula/bugReport.ts). It goes to the last
machine used when that one has the project and is reached, else the first that is.

## Photos and videos

+ by a reply box (a thread's, a card's answer, a lead's or the assistant's chat) and in New task
opens the photo library (several at once) or the camera; photos and videos dragged onto a thread
from Photos or Files go in the same way. Each goes up to the thread's machine (`POST /upload`, into
`/tmp/observatory-uploads/<thread>/`, where its agent may read it; New task's have no thread yet and
go in the folder itself), with "1.2 of 21 MB" on its thumbnail, and its path lands in the reply. All
of them go at once, as iOS background uploads, so they go on with the phone locked. One cut off is
sent again on its own up to five times; out of reach, it waits for the machine.

Sent before they're up, the message is handed to its machine (`hold_message`, `src/nebula/held.ts`
and the server's `serve/held.rs`), which types it in once they're there. You can lock the phone or
leave the app, but not swipe it away: iOS ends an app's uploads then. Anything sent to that thread
after it goes the same way, in order. New task starts its thread with nothing said and hands the
task over like that. A machine on an older Observatory can't hold messages, so there the app waits
for the uploads and sends it itself, when it's next open.

Pictures
go up as JPEG (HEIC converted), videos as H.264 at most 1080p, nothing over 1 GB. The drop and the
HEIC conversion are the app's own native module (`modules/observatory-media`), so they need a build
from Xcode; an update over the air can't add them.

## What needs the build of 2026-12-28

`modules/observatory-phone` is what iOS itself says and gives: whether it's light or dark (System in
Settings › Appearance), about half a minute to finish what was sent as the app is put away
(`src/nebula/beforeAway.ts`), and a screen that stays on while you dictate. The JavaScript asks
whether it's there (`src/lib/nativePhone.ts`), so an update runs in a build without it too, as it did.

The app's styles are built at launch, so when iOS changes it starts again to follow: by itself on
Home after ten minutes away with nothing on its way, else from a "Switch" it offers
(`src/lib/followSystem.ts`).
