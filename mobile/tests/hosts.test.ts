import { describe, expect, it, vi } from "vitest";

vi.mock("@/api/keychain", () => {
  const box = new Map<string, string>();
  return {
    keychain: {
      get: async (k: string) => box.get(k) ?? null,
      set: async (k: string, v: string) => void box.set(k, v),
      remove: async (k: string) => void box.delete(k),
      box,
    },
  };
});

import { addHost, currentHostId, loadHosts, readList, removeHost, updateHost, type Host } from "@/api/hosts";
import { keychain } from "@/api/keychain";

const box = (keychain as unknown as { box: Map<string, string> }).box;
const pc: Host = { id: "h1", name: "pc", address: "pc.example.ts.net:7443", token: "secret-1", deviceId: "d1", pairedAt: 1 };

describe("the hosts list", () => {
  it("keeps each token in its own keychain entry, never in the list", async () => {
    await addHost(pc);
    expect(box.get("observatory.hosts")).not.toContain("secret-1");
    expect(box.get("observatory.token.h1")).toBe("secret-1");
    expect(await loadHosts()).toEqual([pc]);
    expect(await currentHostId()).toBe("h1");
  });

  it("an address edit keeps the token and the pairing", async () => {
    const [h] = await updateHost("h1", { address: "100.64.0.2:7443", name: "home pc" });
    expect(h).toEqual({ ...pc, address: "100.64.0.2:7443", name: "home pc" });
  });

  it("removing a host forgets its token and stops it being the current one", async () => {
    expect(await removeHost("h1")).toEqual([]);
    expect(box.has("observatory.token.h1")).toBe(false);
    expect(await currentHostId()).toBeNull();
  });

  it("a damaged list reads as empty, and rows that aren't hosts are dropped", () => {
    expect(readList("{not json")).toEqual([]);
    expect(readList('{"id":"x"}')).toEqual([]);
    expect(readList('[{"id":"a","name":"pc","address":"pc:1"},{"id":3},null]')).toEqual([{ id: "a", name: "pc", address: "pc:1" }]);
  });
});
