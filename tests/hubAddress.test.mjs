import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { cleanCode, parseAddress, parsePairLink, pasted } from "../src/hub/address.ts";

describe("addresses", () => {
  it("reads a host and port however it was typed", () => {
    assert.deepEqual(parseAddress("pc.taila3582d.ts.net:7443"), { host: "pc.taila3582d.ts.net", port: 7443 });
    assert.deepEqual(parseAddress("  https://PC.example.ts.net:8443/ws?x=1 "), { host: "pc.example.ts.net", port: 8443 });
    assert.deepEqual(parseAddress("wss://mac.example.ts.net"), { host: "mac.example.ts.net", port: 7443 });
  });

  it("keeps the old port when an edit leaves it out", () => {
    assert.deepEqual(parseAddress("100.66.1.2", 9443), { host: "100.66.1.2", port: 9443 });
  });

  it("refuses what isn't an address", () => {
    for (const bad of ["", "   ", "pc..example", "-pc", "pc:0", "pc:70000", "pc example", "user@pc", "pc:12ab"])
      assert.equal(parseAddress(bad), null, bad);
  });
});

describe("pairing links and pastes", () => {
  it("reads the link observatory pair shows", () => {
    assert.deepEqual(parsePairLink("observatory://pair?host=pc.example.ts.net:7443&code=ABCD-EFGH"), {
      address: "pc.example.ts.net:7443",
      code: "ABCDEFGH",
    });
  });

  it("refuses a link without a host or a code", () => {
    assert.equal(parsePairLink("observatory://pair?code=ABCD-EFGH"), null);
    assert.equal(parsePairLink("observatory://pair?host=pc.example.ts.net:7443"), null);
    assert.equal(parsePairLink("https://pc.example.ts.net/pair?host=a&code=b"), null);
  });

  it("a pasted link fills both fields and a pasted code only the code", () => {
    assert.deepEqual(pasted("observatory://pair?host=pc:7443&code=wxyz2345"), { address: "pc:7443", code: "WXYZ2345" });
    assert.deepEqual(pasted(" abcd-efgh\n"), { code: "ABCDEFGH" });
    assert.equal(pasted("hello there, this is not a code"), null);
  });

  it("a code loses spaces and dashes and is uppercased", () => {
    assert.equal(cleanCode(" ab cd-ef gh "), "ABCDEFGH");
  });
});
