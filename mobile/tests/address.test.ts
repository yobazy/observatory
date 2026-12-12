import { describe, expect, it } from "vitest";
import { cleanCode, parseAddress, parsePairLink, pasted } from "@/api/address";

describe("addresses", () => {
  it("reads a host and port however it was typed", () => {
    expect(parseAddress("pc.taila3582d.ts.net:7443")).toEqual({ host: "pc.taila3582d.ts.net", port: 7443 });
    expect(parseAddress("  https://PC.example.ts.net:8443/ws?x=1 ")).toEqual({ host: "pc.example.ts.net", port: 8443 });
    expect(parseAddress("wss://mac.example.ts.net")).toEqual({ host: "mac.example.ts.net", port: 7443 });
  });

  it("keeps the old port when an edit leaves it out", () => {
    expect(parseAddress("100.66.1.2", 9443)).toEqual({ host: "100.66.1.2", port: 9443 });
  });

  it("refuses what isn't an address", () => {
    for (const bad of ["", "   ", "pc..example", "-pc", "pc:0", "pc:70000", "pc example", "user@pc", "pc:12ab"])
      expect(parseAddress(bad), bad).toBeNull();
  });
});

describe("pairing links and pastes", () => {
  it("reads the link observatory pair shows", () => {
    expect(parsePairLink("observatory://pair?host=pc.example.ts.net:7443&code=ABCD-EFGH")).toEqual({
      address: "pc.example.ts.net:7443",
      code: "ABCDEFGH",
    });
  });

  it("refuses a link without a host or a code", () => {
    expect(parsePairLink("observatory://pair?code=ABCD-EFGH")).toBeNull();
    expect(parsePairLink("observatory://pair?host=pc.example.ts.net:7443")).toBeNull();
    expect(parsePairLink("https://pc.example.ts.net/pair?host=a&code=b")).toBeNull();
  });

  it("a pasted link fills both fields and a pasted code only the code", () => {
    expect(pasted("observatory://pair?host=pc:7443&code=wxyz2345")).toEqual({ address: "pc:7443", code: "WXYZ2345" });
    expect(pasted(" abcd-efgh\n")).toEqual({ code: "ABCDEFGH" });
    expect(pasted("hello there, this is not a code")).toBeNull();
  });

  it("a code loses spaces and dashes and is uppercased", () => {
    expect(cleanCode(" ab cd-ef gh ")).toBe("ABCDEFGH");
  });
});
