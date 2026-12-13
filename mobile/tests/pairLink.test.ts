// The desktop's QR code (S74) is the `observatory://pair?host=…&code=…` link
// `POST /pair/offer` makes. The iPhone's Camera hands it to the app, and
// expo-router turns it into the `pair` route with `host` and `code` as its
// params, which the Pair screen fills its fields from (src/app/pair.tsx).
import { describe, expect, it } from "vitest";
import { cleanCode, formatAddress, parseAddress, parsePairLink } from "@/api/address";

// Node's module loader, typed here: the phone's tsconfig has no Node types.
interface NodeModule {
  createRequire(path: string): (id: string) => unknown;
  _load: (req: string, ...rest: unknown[]) => unknown;
}
const node = (globalThis as unknown as { process: { getBuiltinModule(id: string): unknown; cwd(): string } }).process;
const Module = node.getBuiltinModule("node:module") as NodeModule;
const require = Module.createRequire(`${node.cwd()}/package.json`);

/** expo-router's own path for a link opened from outside, as it routes it
 *  on the phone (its expo-linking import, which needs the native app, left
 *  out: it only unwraps Expo dev-client links). */
function routedPath(url: string): string {
  const load = Module._load;
  Module._load = function (this: unknown, req: string, ...rest: unknown[]) {
    if (req === "expo-linking") return { unwrapDevLaunchURL: (u: string) => u };
    return load.call(this, req, ...rest);
  };
  try {
    const fork = require("expo-router/build/fork/extractPathFromURL") as { extractExpoPathFromURL(prefixes: string[], url: string): string };
    return fork.extractExpoPathFromURL([], url);
  } finally {
    Module._load = load;
  }
}

describe("the desktop's pairing QR code on the phone", () => {
  const link = "observatory://pair?host=bazils-macbook-pro.tail1234.ts.net:7443&code=WXYZ6789";

  it("opens the Pair screen with the host and code as its params", () => {
    const path = routedPath(link);
    expect(path).toBe("pair?host=bazils-macbook-pro.tail1234.ts.net:7443&code=WXYZ6789");
    const [route, query] = path.split("?");
    expect(route).toBe("pair");
    const params = new URLSearchParams(query);
    // What the Pair screen does with them.
    const addr = parseAddress(params.get("host") ?? "");
    expect(addr && formatAddress(addr)).toBe("bazils-macbook-pro.tail1234.ts.net:7443");
    expect(cleanCode(params.get("code") ?? "")).toBe("WXYZ6789");
  });

  it("is the same link a paste fills both fields from", () => {
    expect(parsePairLink(link)).toEqual({ address: "bazils-macbook-pro.tail1234.ts.net:7443", code: "WXYZ6789" });
  });
});
