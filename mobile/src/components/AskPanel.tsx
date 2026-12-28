// What a thread's terminal asks, answered from the reader (S78), so the
// terminal is never needed for it: a question the desktop reads (question.ts,
// shared: a permission prompt, a numbered menu, plan approval,
// AskUserQuestion, an MCP server's row, the folder trust prompt) as its
// choices, with what it's about above; a y/n prompt as Yes and No; a menu it
// can't read with the arrow keys and ⏎; anything else with its last rows
// and a line to type. "Type into terminal" and the key row are under every
// one of them, and a choice that opens a line for your own answer opens it
// here. S83: the Decisions tab shows it under a thread's card, and takes
// the card away once it's answered (`onAnswered`). Round 3 review: a screen
// read before it came back in front shows dimmed, its buttons off, until
// it's read again (`fresh`): another question may be up by now. Decisions
// round 1: `compact` on a Decisions card: what it's about in a few lines,
// only the prompt's own last lines, Type into terminal as a quiet link
// (Terminal is in the card's ⋯). Calm-down round 1: no sentence saying
// what the panel is; the key row and the line to type on sit behind Keys
// (open at once only where typing is the answer, in the reader); a list
// ticked with space stays up after a tick; key hints are left out of the
// rows shown. An answered question says Sent on the choice you tapped and
// takes no more taps until another is up (answerGate.ts); only a card, which
// leaves, says it in a toast, as over the panel it covered the choices.
import { useEffect, useReducer, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { router } from "expo-router";
import type { Agent } from "@shared/nebula/types";
import { leavingProject, type Choice, type Question } from "@shared/nebula/question";
import { answer, readScreen } from "@/nebula/screen";
import { detailHead, readAsk, shownDetail, shownTail, type TerminalAsk } from "@/nebula/terminalAsk";
import { stepLine } from "@shared/nebula/claudeAsk";
import { conn, errText } from "@/nebula/client";
import { terminalHref } from "@/nebula/routes";
import { announce, toast } from "@/nebula/toast";
import { aboutOf, answersStill, stillShows, askId, gateOf } from "@/nebula/answerGate";
import { haptic } from "@/lib/haptics";
import { risky } from "@/lib/risky";
import { keepLine, lineOf } from "@/nebula/typedLine";
import { layoutNext } from "@/lib/motion";
import { useKeyboardUp } from "@/lib/keyboard";
import { C, LH, MONO, R, SLOP, T, TAP } from "@/theme";
import { KeyRow, TypeIn } from "./TypeIn";
import { Glyph } from "@/components/icons";

/** y or n, after checking the same prompt is still up. */
async function answerYesNo(hostId: string, agent: Agent, ask: TerminalAsk, word: string) {
  const lines = await readScreen(hostId, agent, undefined, true);
  const now = lines && readAsk(lines);
  if (!answersStill(ask, now)) throw new Error(`${agent.name} isn't asking that any more`);
  await conn(hostId).sendInput({ Agent: agent.id }, `${word}\r`);
}

/** `bottom`: the safe area under it, when it sits at the foot of the screen
 *  (dropped while the keyboard is up: it sits on the keyboard then).
 *  `fresh`: `ask` was read since its screen came back in front (useScreen). */
export function AskPanel({
  hostId,
  agent,
  ask,
  fresh,
  onAnswered,
  bottom = 0,
  compact = false,
}: {
  hostId: string;
  agent: Agent;
  ask: TerminalAsk;
  fresh: boolean;
  onAnswered?: () => void;
  bottom?: number;
  compact?: boolean;
}) {
  const gate = gateOf(hostId, agent.id);
  const id = askId(ask);
  // Not from a screen kept under another: that question may be long gone.
  if (fresh) gate.see(id);
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  // S84: the tapped choice says Sending… at once.
  const [going, setGoing] = useState<string | null>(null);
  const held = gate.held(id, Date.now());
  const done = gate.answered(id, Date.now());
  const busy = going !== null || held || !fresh;
  // Still up after its answer had time to land: it may be tried again.
  useEffect(() => {
    if (!held) return;
    const t = setTimeout(redraw, gate.left(Date.now()) + 20);
    return () => clearTimeout(t);
  }, [held, id, gate]);
  // The keys and the line to type on: open for a prompt only a typed line
  // answers (not on a card, where Keys opens them), or once you ask for
  // them, or once a choice opens a line.
  // A menu only the keys answer: open on a card too.
  const [typing, setTyping] = useState((ask.kind === "text" && !compact) || ask.kind === "menu" || !!lineOf(`${hostId}/${agent.id}`));
  /** A line a choice opened for your own answer, and whether its form is
   *  still asking after it (another tab), so the card stays. */
  const [ownAnswer, setOwnAnswer] = useState<{ stays: boolean; of: Question } | null>(null);
  /** Rows ticked or unticked here, shown at once until the screen is read
   *  again, so a second quick tap doesn't take the tick back. */
  const [ticked, setTicked] = useState<Record<string, boolean>>({});
  const tickedAt = useRef(0);
  useEffect(() => setTicked({}), [ask]);
  // A read since the tick is what counts, even one that says what the last
  // did and so hands over no new ask: unticked again, or a key that got lost.
  useEffect(() => gate.watch((asked) => asked >= tickedAt.current && setTicked((t) => (Object.keys(t).length ? {} : t))), [gate]);
  const input = useRef<React.ComponentRef<typeof TextInput>>(null);
  const keyboard = useKeyboardUp(true);
  useEffect(() => {
    if ((ask.kind === "text" && !compact) || ask.kind === "menu") setTyping(true);
  }, [ask.kind, compact]);
  // A prompt a typed line answers says so on its button.
  const reply = ask.kind === "text";

  // Another question: the line a choice opened was the last one's.
  // The same one with that line open doesn't read as a question any more.
  const gone = !!ownAnswer && (ask.kind === "question" ? aboutOf(ask.q) !== aboutOf(ownAnswer.of) : ask.kind === "yesno" || !stillShows(ask.tail, ownAnswer.of));
  useEffect(() => void (gone && setOwnAnswer(null)), [gone]);
  /** What the line was begun for, against what its screen asks now. Told it
   *  asks something else, you can send it to that. */
  const lineKey = `${hostId}/${agent.id}`;
  const [forAsk] = useState(() => ({ current: lineOf(lineKey) ?? { text: "", ask, own: false } }));
  const typed = (text: string) => {
    // Its first letter: it's for what's asked now.
    if (text && !forAsk.current.text) forAsk.current = { text, ask, own: !!ownAnswer };
    forAsk.current.text = text;
    keepLine(lineKey, forAsk.current);
  };
  const still = async (line: string) => {
    if (!line) forAsk.current = { text: "", ask, own: !!ownAnswer };
    const lines = await readScreen(hostId, agent, undefined, true);
    const now = lines && readAsk(lines);
    const ok = answersStill(forAsk.current.ask, now, forAsk.current.own);
    if (!ok && now) forAsk.current = { text: line, ask: now, own: false };
    return ok;
  };

  /** Answered: a card goes and leaves a toast; here the choice says Sent. */
  const leave = (label: string) => {
    if (!onAnswered) return announce(`Answered: ${label}`);
    toast(`Answered: ${label}`);
    onAnswered();
  };
  /** `stays`: the question is still up after it (a tick, a line to type on). */
  const run = async (label: string, go: () => Promise<void>, after: () => void, stays = false) => {
    if (!gate.begin(id, Date.now())) return;
    setGoing(label);
    haptic.press();
    try {
      await go();
      gate.went(id, label, Date.now(), stays);
      haptic.ok();
      after();
    } catch (e) {
      gate.failed();
      haptic.warn();
      toast(errText(e));
    } finally {
      setGoing(null);
    }
  };

  const pick = (q: Question, c: Choice) => {
    const to = !(ticked[c.label] ?? c.checked);
    return run(
      c.label,
      () => answer(hostId, agent, q, c),
      () => {
        // Its own answer goes on a line it opened: type it here.
        if (c.checked !== undefined) {
          tickedAt.current = Date.now();
          setTicked((t) => ({ ...t, [c.label]: to }));
        }
        if (c.typed) {
          setOwnAnswer({ stays: !!c.stays, of: q });
          setTyping(true);
          setTimeout(() => input.current?.focus(), 100);
          // A tick, or another step of the same form: it's still asking.
        } else if (c.stays) announce(`Answered: ${c.label}`);
        else leave(c.label);
      },
      c.checked !== undefined || !!c.typed,
    );
  };

  const asks = detailHead(ask.kind === "question" ? (ask.q.detail ?? []) : []);
  const detail = shownDetail(asks.rest, compact);
  // A card shows a prompt's last rows, unless what's above them can't be undone.
  const tail = ask.kind === "question" ? "" : shownTail(ask.tail, compact && !risky(ask.tail.join("\n")));
  // No answer to what can't be undone is lit as the one to give.
  const danger = risky(ask.kind === "question" ? `${detail}\n${ask.q.prompt}` : ask.tail.join("\n"));
  const leaving = ask.kind === "question" ? leavingProject(ask.q) : null;
  return (
    <View style={[styles.panel, compact && styles.compact, bottom && !keyboard ? { paddingBottom: bottom + 8 } : null]} accessibilityLabel={`${agent.name} asks`}>
      {ask.kind === "question" ? (
        <ScrollView style={styles.scroll} contentContainerStyle={styles.scrolled} keyboardShouldPersistTaps="handled">
          {leaving ? <Text style={styles.leaving}>Leaving {leaving}</Text> : null}
          {ask.q.steps ? (
            <Text style={styles.steps}>
              <Text style={styles.stepAt}>{stepLine(ask.q.steps)}</Text>
              {ask.q.steps.slice(0, -1).map((s) => `   ${s.answered ? "✓ " : ""}${s.label}`).join("")}
            </Text>
          ) : null}
          {asks.head.length ? (
            <View>
              <Text style={styles.what}>{asks.head[0]}</Text>
              {asks.head.length > 1 ? <Text style={styles.note}>{asks.head.slice(1).join(" ")}</Text> : null}
            </View>
          ) : null}
          {detail ? (
            // Another prompt's is another one: folded or whole by its own words.
            <Detail key={detail} text={detail} lines={compact ? 5 : 8} />
          ) : null}
          {ask.q.prompt ? <Text style={[styles.prompt, compact && styles.promptSmall]}>{ask.q.prompt}</Text> : null}
          {danger ? <Text style={styles.danger}>You may not be able to undo this.</Text> : null}
          <View style={styles.choices}>
            {ask.q.choices.map((c) => (
              <Pressable
                key={`${c.key}-${c.label}`}
                disabled={busy}
                onPress={() => void pick(ask.q, c)}
                accessibilityRole="button"
                accessibilityState={{ disabled: busy, checked: ticked[c.label] ?? c.checked }}
                style={({ pressed }) => [
                  styles.choice,
                  compact && styles.choiceSmall,
                  c.selected && (danger ? styles.careful : styles.current),
                  pressed && { backgroundColor: C.press },
                  busy && going !== c.label && done !== c.label && { opacity: 0.5 },
                ]}
              >
                {c.checked === undefined ? <Text style={styles.key}>{c.keys ? "" : c.key}</Text> : <Tick on={ticked[c.label] ?? c.checked} />}
                <View style={{ flex: 1 }}>
                  <Text style={styles.label}>{c.label.replace(/\s*\((?:esc|shift\+tab|ctrl\+\w)\)\s*$/i, "")}</Text>
                  {going === c.label ? <Text style={styles.note}>Sending…</Text> : done === c.label ? <Text style={[styles.note, styles.sent]}>✓ Sent</Text> : c.note ? <Text style={styles.note}>{c.note.replace(/\s*\((?:esc|shift\+tab|ctrl\+\w)\)/gi, "")}</Text> : null}
                </View>
              </Pressable>
            ))}
          </View>
        </ScrollView>
      ) : (
        <>
          {tail ? (
            <ScrollView style={styles.scroll}>
              <Text style={styles.tail}>{tail}</Text>
            </ScrollView>
          ) : null}
          {danger ? <Text style={styles.danger}>You may not be able to undo this.</Text> : null}
          {ask.kind === "yesno" ? (
            <View style={styles.row}>
              <Pressable
                disabled={busy}
                onPress={() => void run("Yes", () => answerYesNo(hostId, agent, ask, ask.yes), () => leave("Yes"))}
                accessibilityRole="button"
                style={({ pressed }) => [styles.btn, !danger && styles.yes, (busy || pressed) && { opacity: busy ? 0.5 : 0.75 }]}
              >
                <Text style={[styles.btnText, { color: danger ? C.error : C.accentInk }]}>{going === "Yes" ? "Sending…" : done === "Yes" ? "✓ Sent" : "Yes"}</Text>
              </Pressable>
              <Pressable
                disabled={busy}
                onPress={() => void run("No", () => answerYesNo(hostId, agent, ask, ask.no), () => leave("No"))}
                accessibilityRole="button"
                style={({ pressed }) => [styles.btn, pressed && { backgroundColor: C.press }, busy && { opacity: 0.5 }]}
              >
                <Text style={styles.btnText}>{going === "No" ? "Sending…" : done === "No" ? "✓ Sent" : "No"}</Text>
              </Pressable>
            </View>
          ) : null}
        </>
      )}
      {typing ? <KeyRow hostId={hostId} agent={agent} off={!fresh} /> : null}
      {typing ? (
        <TypeIn
          ref={input}
          hostId={hostId}
          agent={agent}
          placeholder={ownAnswer ? "Your answer" : undefined}
          begun={forAsk.current.text}
          onText={typed}
          still={still}
          onSent={() => {
            const stays = ownAnswer?.stays;
            setOwnAnswer(null);
            // Another tab follows: the form is still waiting, so the card stays.
            if (!stays) onAnswered?.();
          }}
        />
      ) : null}
      <View style={styles.foot}>
        <Pressable
          onPress={() => {
            haptic.tap();
            setTyping((t) => !t);
          }}
          hitSlop={SLOP}
          style={({ pressed }) => [styles.keysBtn, typing && styles.keysOn, pressed && { opacity: 0.7 }]}
          accessibilityRole="button"
          accessibilityState={{ expanded: typing }}
          accessibilityLabel={typing ? "Hide the keys" : reply ? "Type a reply into its terminal" : "Keys: type into its terminal, or press Esc, Tab, arrows"}
        >
          <View style={styles.keyCap} />
          <Text style={styles.keysText}>{reply && !typing ? "Type a reply" : "Keys"}</Text>
        </Pressable>
        {compact ? null : (
          <Pressable onPress={() => router.push(terminalHref(hostId, agent.id))} hitSlop={SLOP} accessibilityRole="button" style={{ marginLeft: "auto" }}>
            <Text style={styles.link}>Terminal</Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}

/** What a prompt is about, such as the command it would run: how it starts
 *  and how it ends, with how much is between, and all of it on a tap. One
 *  that does what can't be undone (risky.ts) is whole from the start. */
function Detail({ text, lines }: { text: string; lines: number }) {
  const [all, setAll] = useState(() => risky(text));
  /** Its lines as they wrap here, once they're too many. */
  const [cut, setCut] = useState<string[] | null>(null);
  const join = (of: string[]) => of.map((l) => l.replace(/\n$/, "")).join("\n");
  const between = cut ? cut.length - lines + 1 : 0;
  return (
    <Pressable
      disabled={!cut}
      onPress={() => {
        haptic.tap();
        layoutNext();
        setAll((a) => !a);
      }}
      accessibilityRole={cut ? "button" : "text"}
      accessibilityState={cut ? { expanded: all } : undefined}
      style={({ pressed }) => [styles.detail, pressed && { opacity: 0.8 }]}
    >
      {/* Drawn whole and unseen, to tell whether the lines shown are all of it. */}
      <Text
        style={[styles.detailText, styles.measure]}
        onTextLayout={(e) => {
          const now = e.nativeEvent.lines.map((l) => l.text);
          setCut(now.length > lines + 1 ? now : null);
        }}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        {text}
      </Text>
      {cut && !all ? (
        <>
          <Text style={styles.detailText}>{join(cut.slice(0, lines - TAIL))}</Text>
          <Text style={styles.more}>{`Show ${between} more ${between === 1 ? "line" : "lines"}`}</Text>
          <Text style={styles.detailText}>{join(cut.slice(-(TAIL - 1)))}</Text>
        </>
      ) : (
        <Text style={styles.detailText}>{text}</Text>
      )}
      {cut && all ? <Text style={styles.more}>Show less</Text> : null}
    </Pressable>
  );
}
/** Of a cut one's lines, the last two and the row that says how many are out. */
const TAIL = 3;

/** A box a list's row is ticked in. */
function Tick({ on }: { on: boolean }) {
  return <View style={[styles.tick, on && styles.tickOn]}>{on ? <Glyph id="check" color={C.accentInk} size={13} /> : null}</View>;
}

const styles = StyleSheet.create({
  panel: { flexShrink: 1, gap: 10, padding: 14, backgroundColor: C.panel, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line },
  // A long question scrolls; the key row and the line under it stay put.
  // It gives way to the keyboard, so what you type on stays over it.
  scroll: { maxHeight: 440, flexGrow: 0, flexShrink: 1 },
  scrolled: { gap: 10 },
  leaving: { color: C.amber, fontSize: T.label, fontWeight: "600" },
  steps: { color: C.muted, fontSize: T.note },
  stepAt: { color: C.text, fontWeight: "600" },
  detail: { backgroundColor: C.term, borderRadius: R.row, padding: 10, gap: 8, overflow: "hidden" },
  danger: { color: C.amber, fontSize: T.small, lineHeight: LH.small, fontWeight: "600" },
  what: { color: C.text, fontSize: T.label, lineHeight: LH.label, fontWeight: "600" },
  detailText: { fontFamily: MONO, fontSize: T.note, lineHeight: LH.note, color: C.text },
  measure: { position: "absolute", top: 0, left: 10, right: 10, opacity: 0 },
  more: { color: C.link, fontSize: T.small, fontWeight: "600" },
  prompt: { color: C.text, fontSize: T.body, lineHeight: LH.body, fontWeight: "600" },
  choices: { gap: 8 },
  choice: {
    flexDirection: "row",
    gap: 10,
    alignItems: "center",
    minHeight: 46,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: R.row,
    backgroundColor: C.raised,
    borderWidth: 1,
    borderColor: C.raised,
  },
  current: { borderColor: C.accent },
  careful: { borderColor: C.line },
  key: { color: C.faint, fontFamily: MONO, fontSize: T.small, width: 18 },
  label: { color: C.text, fontSize: T.body },
  note: { color: C.faint, fontSize: T.note, marginTop: 2 },
  sent: { color: C.done, fontWeight: "600" },
  tail: { fontFamily: MONO, fontSize: T.caption, color: C.text, backgroundColor: C.term, borderRadius: R.row, padding: 10, overflow: "hidden" },
  row: { flexDirection: "row", gap: 8 },
  btn: { borderRadius: R.pill, paddingHorizontal: 22, minHeight: TAP, justifyContent: "center", backgroundColor: C.raised },
  yes: { backgroundColor: C.accent },
  btnText: { color: C.text, fontSize: T.body, fontWeight: "700" },
  foot: { flexDirection: "row", alignItems: "center", minHeight: 32 },
  keysBtn: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 10, paddingVertical: 5, borderRadius: R.pill, borderWidth: 1, borderColor: C.line },
  keysOn: { backgroundColor: C.raised, borderColor: C.raised },
  keyCap: { width: 12, height: 9, borderRadius: 2, borderWidth: 1.4, borderColor: C.muted, borderBottomWidth: 2.4 },
  keysText: { color: C.muted, fontSize: T.note, fontWeight: "600" },
  tick: { width: 18, height: 18, borderRadius: 5, borderWidth: 1.6, borderColor: C.muted, alignItems: "center", justifyContent: "center" },
  tickOn: { backgroundColor: C.accent, borderColor: C.accent },
  link: { color: C.link, fontSize: T.label },
  compact: { gap: 8, paddingVertical: 12 },
  promptSmall: { fontSize: T.label },
  choiceSmall: { minHeight: TAP, paddingVertical: 8 },
});
