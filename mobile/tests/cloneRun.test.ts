import { describe, expect, it } from "vitest";
import { runClone, type Progress } from "@/nebula/cloneRun";

type Answer = unknown | Error;
const state = (o: object) => ({ phase: null, percent: null, done: false, path: null, error: null, ...o });
const tick = () => new Promise<void>((r) => setTimeout(r, 0));

/** A machine that answers each command from its list, in order, the last again and again. */
function machine(answers: Record<string, Answer[]>) {
  const asked: [string, Record<string, unknown>][] = [];
  const invoke = async <T,>(cmd: string, args: Record<string, unknown>): Promise<T> => {
    asked.push([cmd, args]);
    const list = answers[cmd] ?? [null];
    const a = list.length > 1 ? list.shift() : list[0];
    if (a instanceof Error) throw a;
    return a as T;
  };
  return { invoke, asked, count: (cmd: string) => asked.filter(([c]) => c === cmd).length };
}

describe("Clone from URL on a machine", () => {
  it("says how far git is, and ends with the checkout", async () => {
    const m = machine({
      clone_start: ["clone-1"],
      clone_poll: [state({ phase: "Receiving objects", percent: 40 }), state({ phase: "Resolving deltas", percent: 90 }), state({ done: true, path: "/home/me/code/shop" })],
    });
    const said: Progress[] = [];
    expect(await runClone(m.invoke, " acme/shop ", "/home/me/code", (p) => said.push(p), tick).path).toBe("/home/me/code/shop");
    expect(m.asked[0]).toEqual(["clone_start", { url: "https://github.com/acme/shop.git", parent: "/home/me/code", name: "shop" }]);
    expect(said.map((p) => p.line)).toEqual(["Starting the clone…", "Receiving objects · 40%", "Resolving deltas · 90%"]);
  });

  it("Cancel stops it on the machine, and isn't a failure", async () => {
    const answers: Record<string, Answer[]> = { clone_start: ["clone-1"], clone_poll: [state({ phase: "Receiving objects", percent: 10 })] };
    const m = machine(answers);
    const run = runClone(m.invoke, "acme/shop", "/code", (p) => {
      if (p.percent !== 10 || m.count("clone_cancel")) return;
      run.cancel();
      run.cancel();
      answers.clone_poll = [state({ done: true, error: "Clone cancelled." })];
    }, tick);
    expect(await run.path).toBeNull();
    expect(m.asked.filter(([c]) => c === "clone_cancel")).toEqual([["clone_cancel", { id: "clone-1" }]]);
  });

  it("Cancel pressed before the machine has answered the start still stops it", async () => {
    const m = machine({ clone_start: ["clone-1"], clone_poll: [state({ done: true, error: "Clone cancelled." })] });
    const run = runClone(m.invoke, "acme/shop", "/code", () => {}, tick);
    run.cancel();
    expect(await run.path).toBeNull();
    expect(m.count("clone_cancel")).toBe(1);
  });

  it("a dropped connection doesn't end it: it asks again, and sends a Cancel that was lost again", async () => {
    const gone = new Error("Disconnected.");
    const m = machine({ clone_start: ["clone-1"], clone_poll: [gone, gone, state({ percent: 60, phase: "Receiving objects" }), state({ done: true, path: "/code/shop" })] });
    expect(await runClone(m.invoke, "acme/shop", "/code", () => {}, tick).path).toBe("/code/shop");

    const answers: Record<string, Answer[]> = { clone_start: ["clone-2"], clone_poll: [state({ percent: 5 }), gone, state({ percent: 9 }), state({ done: true, error: "Clone cancelled." })], clone_cancel: [gone, null] };
    const lost = machine(answers);
    const run = runClone(lost.invoke, "acme/shop", "/code", (p) => p.percent === 5 && run.cancel(), tick);
    expect(await run.path).toBeNull();
    expect(lost.count("clone_cancel")).toBe(2);
  });

  it("gives up on a machine that stays away, and says when its clone was forgotten", async () => {
    const away = machine({ clone_start: ["clone-1"], clone_poll: [new Error("Disconnected.")] });
    await expect(runClone(away.invoke, "acme/shop", "/code", () => {}, tick).path).rejects.toThrow("Lost touch while it cloned: Disconnected.");
    const forgot = machine({ clone_start: ["clone-1"], clone_poll: [new Error("No clone clone-1.")] });
    await expect(runClone(forgot.invoke, "acme/shop", "/code/", () => {}, tick).path).rejects.toThrow("If /code/shop is there, add it with Open folder.");
  });

  it("git's own refusal comes through, and what isn't a repository never leaves the phone", async () => {
    const m = machine({ clone_start: ["clone-1"], clone_poll: [state({ done: true, error: "Repository not found." })] });
    await expect(runClone(m.invoke, "acme/shop", "/code", () => {}, tick).path).rejects.toThrow("Repository not found.");
    const none = machine({});
    await expect(runClone(none.invoke, "--upload-pack=x", "/code", () => {}, tick).path).rejects.toThrow();
    expect(none.asked).toEqual([]);
  });

  it("a machine on an older Observatory clones as before, with nothing to cancel", async () => {
    const m = machine({ clone_start: [new Error("clone_start is not available on the web yet.")], git_clone: ["/code/shop"] });
    const said: Progress[] = [];
    expect(await runClone(m.invoke, "acme/shop", "/code", (p) => said.push(p), tick).path).toBe("/code/shop");
    expect(m.asked[1]).toEqual(["git_clone", { url: "acme/shop", parent: "/code" }]);
    expect(said).toEqual([]);
  });
});
