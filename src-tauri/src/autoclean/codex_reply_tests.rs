//! reply.rs on Codex threads, which never say they're done with.

use super::reply::open_question;
use super::word::Word;

/// How Codex threads on #530 to #532 ended on 2026-12-23, and one that asks.
#[test]
fn codex_needs_no_verdict_and_stays_when_it_may_be_asking() {
    let asks = |reply: &str| {
        let w = Word {
            reply: reply.into(),
            ..Word::default()
        };
        assert!(open_question(&w, &[530], None).is_some(), "{reply}");
        open_question(&w, &[530], Some(&[532, 536]))
    };
    for done in [
        "**Merged [PR #532](https://github.com/a/b/pull/532)** as `e1bc8453`.\n\n- All local checks passed.\n\nNo outstanding issues or action needed from you.",
        "**PASS** on `5c0e09dc`. No outstanding findings.\n\nFrontend CI was pending. Hold untouched.",
        "**PR #530 reviewed and left unmerged.**\n\nNothing requires your intervention.",
        "Nothing needs your intervention.",
        "No action needed from you. The PR needs a code fix before merging.",
        "The reply box takes focus in both cases.",
        "Neither hold was user-requested. #536 is ready for you to merge once CI finishes.",
        "The PR remains open for you to merge.",
        "**BLOCKED** — [PR #532 review posted](https://github.com/a/b/pull/532) at `00108891`.\n\nHowever, I reproduced a race.",
        "All required GitHub checks passed. No merge or push needed.",
        "Already up to date with `main`. The regression test closes the gap.",
        "Exactly one report across app and server. Dismissing it can leave stale state.",
        "Merged and tidy.",
        "Build, formatting and Clippy passed. Commit `5946422` pushed. No edits, pushes, or merge.",
        "**PASS** — [Review posted on GitHub](https://github.com/a/b/pull/530) for `4e4da180`.",
    ] {
        assert_eq!(asks(done), None, "{done}");
    }
    for waits in [
        "Shall I go ahead and ship it.",
        "Which layout?",
        "I can also drop the old table. Approve and I'll do it.",
        "I need an API key to finish the last part.",
        "Your turn: run the migration on the Mac, then I'll finish.",
        "Waiting for approval before deploying.",
        "Reply 1 or 2.",
        "Decision needed: ship now or wait.",
        "When you're ready, I'll publish.",
        "マージしました。公開しますか？",
        "Слить ветку в main",
        "Nothing needed from you until the deploy.",
        "Nothing needs your input; restart the app.",
        "#540 is ready for you to merge.",
        "1. Name it.  A Pine · B Oak",
        "**Needs you**\n- Sign in on pc",
        "🟠 Keep open: the email still has to go out",
        "I couldn't sign in, so I can't continue.",
        "Reply go to publish.",
        "All built. Review posted drafts.",
        "Blocked: the Apple signing key is missing.",
        "All built and pushed. The release is blocked by a missing Apple key.",
        "**Blocked** — needs the Apple .p8 key.",
        "**BLOCKED** — PR #540 review posted.",
        "I’m blocked: the push to the Mac was rejected.",
        "Publishing is blocked by an expired token.",
        "Merged. Standing by for the go to publish.",
        "Merged. The Apple key is still needed.",
        "The work is unfinished.",
        "It works only after a restart.",
        "I left the choice open.",
        "The PR has two options.",
        "The build is broken.",
        "The token was leaked.",
        "The work is only half done.",
        "The migration was left for later.",
        "No edits or pushes, but a restart of pc's server is required.",
        "No merge yet, the Apple key is still needed.",
        "No files changed; the Apple key is still needed.",
        "No code changes: a phone update is still needed.",
        "No bugs found — a Mac look is still needed.",
        "No new bugs, only a restart of pc's server is required.",
        "No push performed because the Apple key is needed.",
        "Merged. A code is required for CI to publish the release.",
        "Merged. A token is required by CI.",
        "No changes, Apple key required.",
        "pc's server should be restarted to pick this up.",
        "The leaked token should be rotated today.",
        "The release should be published from the Mac.",
        "I recommend rotating the leaked token.",
        "The phone update is still to be published.",
        "I couldn't publish the phone update.",
        "The phone update failed to publish.",
        "The Apple key is still outstanding.",
        "I have kept the worktree for the Mac look.",
        "The phone update isn't published yet.",
        "The notes were left for Sam.",
        "Merged. A phone update is still needed.",
        "Merged. The Apple .p8 key is needed before closed-app numbers work.",
        "Merged. A restart of pc's server is required.",
        "Merged. A restart is required to check it.",
        "The release is built. A code from the authenticator is needed to publish it.",
        "Merged. The phone update may be needed.",
        "The release is on hold.",
        "Nothing else happens until Sam says go.",
        "The release was not published: the Apple signing key is missing.",
        "The push failed because the token is expired.",
        "Unlock the keychain so signed builds can run.",
        "Reinstall the app so the fix is picked up.",
        "BLOCKED - PR #532 review posted; run the release on the Mac.",
        "Merged. Ready when the word is given.",
        "Merged. The token in the log is still live. Rotate it today.",
        "Merged. Quit and reopen Observatory to pick this up.",
        "Merged. After merging restart pc's server.",
        "Merged. Needs testing on the Mac.",
        "Merged. Requires a restart of pc's server.",
        "Merged. The server needs a restart.",
        "Merged. Off to the owner of the Mac now.",
        "Merged. Over to Sam for the Mac look.",
        "Merged. Bitte Passwort im Portal aktualisieren, all gut.",
        "Merged. Mac look, then publish.",
        "The deploy needs a go-ahead.",
        "Ready to publish. Needs a go-ahead first.",
        "The release needs sign-off before publishing.",
        "This still needs the owner's sign-off.",
        "Publishing needs sign-in on the Mac.",
        "Also run `scripts/release.sh publish` on the Mac.",
        "All checks passed. Just restart pc's server to pick it up.",
        "1) Run the migration on the Mac",
        "Once approved, I'll deploy it.",
        "Once approved, the deploy goes out.",
        "If this looks right, I'll publish the release.",
        "Do not archive this thread.",
        "Don’t close this thread.",
        "The backup must run before the deploy.",
        "The token has to be renewed by Friday.",
        "Re-run the import on the Mac.",
        "Build the app on the Mac.",
        "I can publish it from here.",
        "Respond with yes and I'll push the release.",
        "All built. Send go to continue.",
        "Type yes to run the migration on production.",
        "The release is built. Publishing it still needs a human: run `scripts/release.sh publish` on the Mac.",
        "Stopped before the database migration. Action required: sign in with `gh auth login`.",
        "Manual step left: add the API key in Settings, then the sync will work.",
        "Go or no-go on the deploy.",
        "No, your input is needed",
        "No further issues; your input is needed.",
        "Nothing here: your action is needed.",
        "Nothing here your action is needed.",
        "#500 production data wipe waits for approval.",
        "#532 production data wipe waits for you to merge.",
        "Bitte bestätigen Sie den Deploy.",
        "Bitte den Deploy freigeben.",
        "```\nnpm test\n````\n~~~\nPlease approve the deploy.",
        "```\n~~~\n```\nPlease approve the deploy.",
    ] {
        assert!(asks(waits).is_some(), "{waits}");
    }
}

/// One that `words` would split, or never makes, could never match.
#[test]
fn every_word_listed_can_match() {
    use super::reply::words;
    use super::reply_words as r;
    let lists = [
        r::MAY_ASK,
        r::DO_THIS,
        r::BEFORE_IT,
        r::OR_A_THING,
        r::OF_IT,
        r::ENGLISH,
        r::REPORTS,
        r::NOT_DONE,
        r::ABOUT,
        r::WANTS,
        r::IT_IS,
    ];
    for w in lists.concat() {
        assert_eq!(words(w), [w]);
    }
    for p in r::MAY_ASK_IN {
        assert_eq!(words(p).join(" "), *p);
    }
}
