import { describe, expect, it } from "vitest";
import { waitingFrom } from "@shared/nebula/waiting";
import { packFound, unpackFound, type Found } from "@/nebula/foundCache";
import { agent } from "./fixtures";

const asks = agent("asks", "w1", { status_changed_at: 500 });
const reply = "**Ready.**\n\n**Needs you**\n1. Ship?  A today · B Monday (recommended)";

describe("what each thread waited on, kept between launches", () => {
  it("reads back as it was, each without its agent, and a thread that asks nothing stays known", () => {
    const found = new Map<string, Found>([
      ["pc/asks", { at: 500, status: "finished", got: waitingFrom(asks, [{ n: 3, kind: "claude", text: reply }]) }],
      ["mac/done", { at: 400, status: "finished", got: null }],
    ]);
    const raw = packFound(found);
    expect(raw).not.toContain('"agent"');
    const back = unpackFound(raw);
    expect([...back.keys()]).toEqual(["pc/asks", "mac/done"]);
    expect(back.get("mac/done")).toEqual({ at: 400, status: "finished", got: null });
    const got = back.get("pc/asks")!;
    expect(got.at).toBe(500);
    expect(got.got?.n).toBe(3);
    expect(got.got?.card?.asks[0].options.map((o) => o.letter)).toEqual(["A", "B"]);
  });

  it("keeps the newest past its cap", () => {
    const found = new Map<string, Found>([1, 2, 3, 4].map((i) => [`pc/t${i}`, { at: i * 100, status: "finished", got: null }]));
    expect([...unpackFound(packFound(found, 2)).keys()]).toEqual(["pc/t4", "pc/t3"]);
  });

  it("is empty when what's stored is unreadable, and skips rows it can't read", () => {
    expect(unpackFound(null).size).toBe(0);
    expect(unpackFound("{not json").size).toBe(0);
    expect(unpackFound('{"a":1}').size).toBe(0);
    expect([...unpackFound('[["pc/a", 1, "finished", null], ["pc/b", "x"], 7]').keys()]).toEqual(["pc/a"]);
  });
});
