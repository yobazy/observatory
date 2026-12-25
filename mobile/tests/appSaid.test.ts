import { beforeEach, describe, expect, it, vi } from "vitest";

const told: { host: string; cmd: string; note: Record<string, { text?: string }> }[] = [];
let answers: () => Promise<unknown> = () => Promise.resolve(true);
vi.mock("@/nebula/conns", () => ({
  conn: (host: string) => ({ invoke: (cmd: string, a: { note: Record<string, { text?: string }> }) => (told.push({ host, cmd, note: a.note }), answers()) }),
}));
const { keepMover, lastWrote, tellSaid } = await import("@/nebula/appSaid");

describe("telling the assistant's serve what you send", () => {
  beforeEach(() => {
    told.length = 0;
    answers = () => Promise.resolve(true);
    keepMover({ at: { hostId: "pc", agentId: "it" }, path: "/chat", world: {} as never, machines: [], waiting: null });
  });
  it("tells it what goes to the assistant, and nothing of any other thread", async () => {
    expect(tellSaid("pc", "other", "open garden", 5)).toBeNull();
    expect(tellSaid("mac", "it", "open garden", 5)).toBeNull();
    expect(told).toHaveLength(0);
    await tellSaid("pc", "it", "open garden", 5);
    expect(told).toMatchObject([{ host: "pc", cmd: "assistant_app", note: { said: { text: "open garden" } } }]);
    expect(lastWrote()).toEqual({ at: 5, screen: "/chat" });
  });
  it("still sends when its serve is too old to be told, or slow", async () => {
    answers = () => Promise.reject(new Error("assistant_app is not available on the web yet."));
    await expect(tellSaid("pc", "it", "a", 1)).resolves.toBeUndefined();
    vi.useFakeTimers();
    answers = () => new Promise(() => {});
    const slow = tellSaid("pc", "it", "b", 1);
    await vi.advanceTimersByTimeAsync(1_500);
    await expect(slow).resolves.toBeUndefined();
    vi.useRealTimers();
  });
});
