import { describe, expect, it } from "vitest";
import { onItsWay, replyHint, restWord } from "@/nebula/threadWords";

describe("a thread's foot while your message is on its way", () => {
  it("doesn't call the last turn Done, from the tap until the turn starts", () => {
    expect(restWord("finished", onItsWay("finished", "sending", [{ state: "sending" }]))).toBeNull();
    // In its log, and the machine hasn't said running yet.
    expect(restWord("finished", onItsWay("finished", "seen", []))).toBeNull();
    expect(restWord("finished", onItsWay("finished", "landed", []))).toBe("Done");
  });

  it("says so again when the message failed, and never hides that it needs you", () => {
    expect(restWord("finished", onItsWay("finished", "sending", [{ state: "failed" }]))).toBe("Done");
    expect(restWord("needs_feedback", onItsWay("needs_feedback", "sending", [{ state: "sending" }]))).toBe("Needs you");
  });

  it("the box offers to queue as soon as one is on its way", () => {
    expect([replyHint(false, false), replyHint(false, true), replyHint(true, true)]).toEqual(["Reply…", "Queue a follow-up…", "Archived"]);
  });
});
