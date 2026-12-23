use super::rules::{compaction_verdict, Due, IdleFacts, Screen, Verdict, MINUTE};
use super::screen::{limit_line, prompt_now, Tail, TAIL_BYTES};

/// Claude Code 2.1.354's own bytes, from a terminal of 120 by 40 with
/// nothing else in it: opened, a draft typed and taken back, `/mod` typed,
/// the model menu opened and closed, a long draft, one short turn. The
/// folder and the status line's names are changed, and the slash menu's
/// other rows are x's.
const TRUE_COLOUR: &[u8] = include_bytes!("fixtures/claude-2.1.354.screen");
/// The same CLI under tmux, where it uses 256 colours: asked to trust the
/// folder, opened, a draft typed and taken back.
const COLOUR_256: &[u8] = include_bytes!("fixtures/claude-2.1.354-256.screen");

/// Codex 0.178.0 under tmux, 120 by 40: opened, a draft typed and rubbed
/// out, `/mo` typed and rubbed out. Nothing was sent.
const CODEX: &[u8] = include_bytes!("fixtures/codex-0.178.0.screen");

/// The same on a terminal that answers for its background, where Codex shades
/// its box: two empty lines and words on the third, then all rubbed out.
const SHADED: &[u8] = include_bytes!("fixtures/codex-shaded.raw");

/// Read as nebula hands it over, at the size these were recorded at.
fn read(bytes: &[u8]) -> Screen {
    let from = bytes.len().saturating_sub(TAIL_BYTES as usize);
    prompt_now(&Tail {
        cols: 120,
        rows: 40,
        data: bytes[from..].to_vec(),
    })
}

#[test]
fn a_colours_own_numbers_dont_dim_what_follows() {
    for (bytes, want) in [
        // Claude Code 2.1.353's grey, ended with 39: the box under it shows.
        (
            "\x1b[38;2;168;168;168m──\x1b[39m\r\n❯\u{a0}\r\n──",
            Screen::Idle,
        ),
        ("\x1b[38;5;2m──\x1b[39m\r\n> typed", Screen::Draft),
        ("\x1b[48;2;2;2;2m──\x1b[49m\r\n> typed", Screen::Draft),
        ("\x1b[58;2;2;2;2m──\x1b[59m\r\n> typed", Screen::Draft),
        ("\x1b[38:2::2:2:2m──\x1b[39m\r\n> typed", Screen::Draft),
        ("\x1b[38;2:2:2:2m──\x1b[39m\r\n> typed", Screen::Draft),
        // The sent prompt's row, as 2.1.354 draws it.
        (
            "\x1b[48;2;50;50;50;38;2;168;168;168m❯ \x1b[38;2;255;255;255m/model\x1b[39m",
            Screen::Draft,
        ),
        // A key mode (`>`) isn't a style at all.
        ("\x1b[>4;2m> typed", Screen::Draft),
        // `ESC ( B` picks a character set: its B isn't typed in the box.
        ("❯\u{a0}\x1b(B\x0f", Screen::Idle),
    ] {
        assert_eq!(read(bytes.as_bytes()), want, "{bytes:?}");
    }
}

#[test]
fn faint_text_is_still_left_out_until_something_ends_it() {
    for (bytes, want) in [
        ("> \x1b[2mTry \"fix lint\"\x1b[22m", Screen::Idle),
        ("> \x1b[2mTry \"fix lint\"\x1b[0m", Screen::Idle),
        ("> \x1b[2mTry \"fix lint\"\x1b[m", Screen::Idle),
        // Faint after a colour, in one sequence.
        (
            "> \x1b[1;38;2;10;20;30;2mTry \"fix lint\"\x1b[22m",
            Screen::Idle,
        ),
        ("> \x1b[38:2::10:20:30;2mTry \"fix lint\"", Screen::Idle),
        // A colour doesn't end it; 22, 0 and nothing do.
        ("> \x1b[2mTry\x1b[38;2;1;2;3m this\x1b[39m", Screen::Idle),
        ("> \x1b[2mTry\x1b[22mtyped", Screen::Draft),
        ("> \x1b[2mTry\x1b[1;0mtyped", Screen::Draft),
        ("> \x1b[2mTry\x1b[;1mtyped", Screen::Draft),
    ] {
        assert_eq!(read(bytes.as_bytes()), want, "{bytes:?}");
    }
}

#[test]
fn a_draft_written_apart_from_its_mark_is_still_a_draft() {
    // The box, then three letters put at its third column from below.
    let typed = "──\r\n❯\u{a0}\r\n──\r\n  ? for shortcuts\r\n\x1b[3G\x1b[3A\x1b[?25h\x1b[3B\x1b[3G\x1b[3Afix\x1b[K";
    assert_eq!(read(typed.as_bytes()), Screen::Draft);
    // Taken back: the placeholder is drawn over it, faint.
    let cleared = format!("{typed}\x1b[3G\x1b[2mTry \"fix lint\"\x1b[m");
    assert_eq!(read(cleared.as_bytes()), Screen::Idle);
    // The letters alone, their box drawn before the read began: no box.
    assert_eq!(
        read("\x1b[3B\x1b[3G\x1b[3Afix\x1b[K".as_bytes()),
        Screen::Unknown
    );
}

#[test]
fn a_box_in_doubt_is_never_read_as_empty() {
    // Another screen over the box (a pager, a full-screen view).
    let over = "──\r\n❯\u{a0}\r\n──\x1b[?1049h\x1b[HAll the output";
    assert_eq!(read(over.as_bytes()), Screen::Unknown);
    assert_eq!(read(format!("{over}\x1b[?1049l").as_bytes()), Screen::Idle);
    // Words moved under the box, or written there, may be its own.
    assert_eq!(
        read("\x1b[5;1H❯\u{a0}\x1b[8;1H  and then".as_bytes()),
        Screen::Draft
    );
    assert_eq!(
        read("\x1b[5;1H❯\u{a0}\x1b[8;1H  and then\x1b[5;3H".as_bytes()),
        Screen::Draft
    );
    // One empty line and then words, in a box with its border.
    assert_eq!(
        read("\x1b[4;1H───\x1b[5;1H❯\u{a0}\x1b[6;1H  words\x1b[7;1H───\x1b[5;3H".as_bytes()),
        Screen::Draft
    );
    // The same in a shaded one that has lost its spare row.
    assert_eq!(
        read("\x1b[5;1H\x1b[48;5;8m›  \x1b[6;1H  words\x1b[m\x1b[5;3H".as_bytes()),
        Screen::Draft
    );
    // The cursor stands further down in it, its words drawn before the read.
    assert_eq!(read("\x1b[5;1H❯\u{a0}\x1b[8;5H".as_bytes()), Screen::Draft);
    // A line of dashes typed in the box isn't its border.
    assert_eq!(
        read("\x1b[5;1H❯\u{a0}\x1b[6;1H  ───\x1b[7;1H  words\x1b[8;1H───".as_bytes()),
        Screen::Draft
    );
    assert_eq!(
        read("\x1b[2J\x1b[H──\x1b[2;1H❯\u{a0}\x1b[3;1H──\x1b[2;3Hfix".as_bytes()),
        Screen::Draft
    );
    // Working, by its own word, under an empty box and over one.
    let footer = "❯\u{a0}\r\n──\r\n  ⏵⏵ auto mode on · esc to interrupt";
    assert_eq!(read(footer.as_bytes()), Screen::Unknown);
    let spinner = "✻ Thinking… (esc to interrupt)\r\n╭──╮\r\n│ > │\r\n╰──╯";
    assert_eq!(read(spinner.as_bytes()), Screen::Unknown);
    // The words further up, in what a thread wrote, don't count.
    let said = "Press esc to interrupt it.\r\n\r\none\r\ntwo\r\nthree\r\n❯\u{a0}";
    assert_eq!(read(said.as_bytes()), Screen::Idle);
}

/// Where the true-colour screen stood at each byte count.
const STAGES: [(usize, &str, Screen); 11] = [
    (1805, "just opened", Screen::Idle),
    (1870, "\"half a thou\" typed", Screen::Draft),
    (2029, "taken back", Screen::Idle),
    (
        4562,
        "\"/mod\" typed, the slash menu under it",
        Screen::Draft,
    ),
    (6247, "the model menu, its ❯ on a row", Screen::Draft),
    (7402, "the menu closed", Screen::Idle),
    (8097, "a draft of two rows", Screen::Draft),
    (8739, "its first row left", Screen::Draft),
    (10293, "sent: working, the box empty", Screen::Unknown),
    (13032, "its reply written, still working", Screen::Unknown),
    (13344, "the turn over", Screen::Idle),
];

#[test]
fn claude_codes_own_screen_reads_right_at_every_stage() {
    for (at, what, want) in STAGES {
        assert_eq!(read(&TRUE_COLOUR[..at]), want, "{what}");
    }
    for (at, what, want) in [
        (841, "asked to trust the folder", Screen::Draft),
        (2799, "opened", Screen::Idle),
        (3054, "\"half a thou\" typed", Screen::Draft),
        (3251, "taken back", Screen::Idle),
    ] {
        assert_eq!(read(&COLOUR_256[..at]), want, "{what}");
    }
}

/// The read starts wherever the last 64 KB do. Wherever that is, a
/// box with something in it, or a menu, is never read as empty.
#[test]
fn a_draft_or_a_menu_never_reads_as_empty_wherever_the_read_starts() {
    let drafts = STAGES.iter().filter(|s| s.2 == Screen::Draft);
    let all = drafts
        .map(|s| (TRUE_COLOUR, s.0, s.1))
        .chain([(COLOUR_256, 841, "trust"), (COLOUR_256, 3054, "draft")])
        .chain([(SHADED, 4276, "empty lines"), (SHADED, 4425, "third line")]);
    // A thread each: a few thousand screens are drawn.
    std::thread::scope(|s| {
        for (bytes, at, what) in all {
            s.spawn(move || {
                let wrong = (0..at)
                    .step_by(5)
                    .filter(|from| read(&bytes[*from..at]) == Screen::Idle);
                assert_eq!(
                    wrong.collect::<Vec<usize>>(),
                    [0; 0],
                    "{what}, read from these"
                );
            });
        }
    });
}

fn quiet_thread(screen: &[u8]) -> IdleFacts {
    IdleFacts {
        enabled: true,
        auto_compact_on: true,
        alive: true,
        status: "finished".into(),
        screen: Some(read(screen)),
        ..IdleFacts::default()
    }
}

/// What idle compaction does with each of those screens, an hour-old cache
/// due and the thread quiet since the clock began.
#[test]
fn compact_is_typed_only_into_an_empty_box_of_a_thread_at_rest() {
    let due = Some(Due {
        due_at: 54 * MINUTE,
        expires_at: 60 * MINUTE,
    });
    let now = 55 * MINUTE;
    for (at, what, screen) in STAGES {
        let want = match screen {
            Screen::Idle => Verdict::Send,
            Screen::Draft => Verdict::Skip("something typed in its input"),
            Screen::Unknown => Verdict::Wait,
        };
        let facts = quiet_thread(&TRUE_COLOUR[..at]);
        assert_eq!(compaction_verdict(due, &facts, now), want, "{what}");
    }
    assert_eq!(
        compaction_verdict(due, &quiet_thread(&COLOUR_256[..841]), now),
        Verdict::Skip("something typed in its input"),
        "asked to trust the folder"
    );
    // The box empty and on screen, and still not typed into:
    let idle = || quiet_thread(TRUE_COLOUR);
    assert_eq!(compaction_verdict(due, &idle(), now), Verdict::Send);
    type Change = Box<dyn Fn(&mut IdleFacts)>;
    let cases: [(&str, Change, Verdict); 9] = [
        (
            "working",
            Box::new(|f| f.status = "running".into()),
            Verdict::Wait,
        ),
        (
            "asking permission",
            Box::new(|f| f.status = "needs_feedback".into()),
            Verdict::Skip("waiting on you"),
        ),
        (
            "written to four minutes ago",
            Box::new(|f| f.last_prompt_at = 51 * MINUTE),
            Verdict::Wait,
        ),
        (
            "finished four minutes ago",
            Box::new(|f| f.status_changed_at = 51 * MINUTE),
            Verdict::Wait,
        ),
        (
            "logged four minutes ago",
            Box::new(|f| f.last_logged_at = 51 * MINUTE),
            Verdict::Wait,
        ),
        (
            "asleep",
            Box::new(|f| f.alive = false),
            Verdict::Skip("asleep"),
        ),
        (
            "compacted for this cache",
            Box::new(|f| f.sent = true),
            Verdict::Skip("already compacted"),
        ),
        (
            "switched off",
            Box::new(|f| f.enabled = false),
            Verdict::Skip("off"),
        ),
        (
            "off for this thread",
            Box::new(|f| f.opted_out = true),
            Verdict::Skip("off"),
        ),
    ];
    for (what, change, want) in cases {
        let mut facts = idle();
        change(&mut facts);
        assert_eq!(compaction_verdict(due, &facts, now), want, "{what}");
    }
}

/// Built by hand: no Codex screen at a limit was to be had.
#[test]
fn codexs_limit_line_is_read_past_a_true_colour() {
    let stopped = "\x1b[38;2;120;120;120m• Ran cargo test\x1b[39m\r\n\x1b[1m■ You've hit your usage limit. Upgrade to Pro, or try again in 2 hours.\x1b[0m\r\n\r\n› \x1b[2mAsk Codex\x1b[0m\r\n";
    assert_eq!(
        limit_line(stopped.as_bytes()).map(|l| l.text).as_deref(),
        Some("You've hit your usage limit. Upgrade to Pro, or try again in 2 hours.")
    );
    // Working again, in grey: seen now, so it isn't continued.
    let retrying = "\x1b[1m■ You've hit your usage limit. Try again in 2 hours.\x1b[22m\r\n\x1b[38;2;120;120;120m• Working (12s • esc to interrupt)\x1b[39m\r\n› ";
    assert_eq!(limit_line(retrying.as_bytes()).map(|l| l.text), None);
}

#[test]
fn codexs_box_is_read_off_its_screen_while_the_read_holds_it() {
    for (at, what, want) in [
        (10511, "opened", Screen::Idle),
        (10651, "\"half a thou\" typed", Screen::Draft),
        (12085, "rubbed out", Screen::Idle),
        (12385, "\"/mo\" typed, its menu over the box", Screen::Draft),
        (13550, "rubbed out", Screen::Idle),
    ] {
        assert_eq!(read(&CODEX[..at]), want, "{what}");
    }
    // The box drawn before the read began: its `›` isn't in the bytes, and
    // nor is the draft's. Nothing to go on.
    assert_eq!(read(&CODEX[10511..10651]), Screen::Unknown);
    // History moved by a scroll region is followed.
    let scrolled = "\x1b[1;30r\x1b[30;1H\r\n\x1b[r\x1b[37;1H› \x1b[2mAsk Codex\x1b[0m";
    assert_eq!(read(scrolled.as_bytes()), Screen::Idle);
}

/// `<div`, `id="x"` and `>` on lines of their own: the last one looks like an
/// empty input line. Then twelve empty lines and words on a terminal of ten
/// rows, the cursor moved back to the top: only empty rows are in sight.
#[test]
fn a_draft_that_ends_in_a_bare_mark_or_below_the_screen_is_still_a_draft() {
    assert_eq!(
        read(include_bytes!("fixtures/claude-quote.raw")),
        Screen::Draft
    );
    assert_eq!(
        read(include_bytes!("fixtures/codex-quote.raw")),
        Screen::Draft
    );
    let cut_off = Tail {
        cols: 120,
        rows: 10,
        data: include_bytes!("fixtures/claude-cut-off.raw").to_vec(),
    };
    assert_eq!(prompt_now(&cut_off), Screen::Draft);
}

/// The shaded box has no border, and the footer under it isn't faint.
#[test]
fn a_shaded_box_with_no_border_shows_a_draft_below_its_empty_lines() {
    for (at, what, want) in [
        (3673, "opened", Screen::Idle),
        (3997, "one empty line", Screen::Draft),
        (4276, "two empty lines", Screen::Draft),
        (4425, "words on the third", Screen::Draft),
        (5415, "the words rubbed out", Screen::Draft),
        (5584, "a line rubbed out", Screen::Draft),
        (5944, "all of it", Screen::Idle),
    ] {
        assert_eq!(read(&SHADED[..at]), want, "{what}");
    }
    // Five empty lines, `a`, ten more: on a short screen the `a` is out of
    // sight and the box shows nothing but its `›`.
    let scrolled = Tail {
        cols: 120,
        rows: 14,
        data: include_bytes!("fixtures/codex-scrolled.raw").to_vec(),
    };
    assert_eq!(prompt_now(&scrolled), Screen::Draft);
}
