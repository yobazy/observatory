import { describe, expect, it } from "vitest";
import { describeProgress, describeRunning, progressWord, readyCard, shouldCheck } from "@/lib/appUpdate";
import { updatesBase } from "../scripts/updates-url.cjs";

const runtime = "8a2506fba62b2495415deda710624aa87f3ffcc9";

describe("what the Machines screen says about the app's code", () => {
  it("names a downloaded update by id and date, with the build's runtime version", () => {
    expect(
      describeRunning({
        updateId: "3f2a91c0-1111-4111-8111-111111111111",
        createdAt: new Date(2026, 11, 12, 14, 3),
        isEmbeddedLaunch: false,
        runtimeVersion: runtime,
      }),
    ).toBe("Update 3f2a91c0 from Dec 12, 14:03 · runtime 8a2506fb");
  });

  it("says when it's running the build installed from Xcode, or fell back to it", () => {
    const embedded = { updateId: "aa", createdAt: new Date(2026, 0, 5, 9, 7), isEmbeddedLaunch: true, runtimeVersion: runtime };
    expect(describeRunning(embedded)).toBe("The installed build from Jan 5, 09:07 · runtime 8a2506fb");
    expect(describeRunning({ ...embedded, isEmergencyLaunch: true })).toBe("The installed build, after an update failed to start · runtime 8a2506fb");
  });

  it("says where looking for an update got to, a ready update first", () => {
    const idle = { isUpdatePending: false, isDownloading: false, isChecking: false };
    expect(describeProgress(idle)).toBe("");
    expect(describeProgress({ ...idle, lastCheckForUpdateTimeSinceRestart: new Date(2026, 11, 12, 8, 30) })).toBe("Up to date · looked at 08:30");
    expect(describeProgress({ ...idle, isChecking: true })).toBe("Looking for an update…");
    expect(describeProgress({ ...idle, isDownloading: true })).toBe("Downloading an update…");
    expect(describeProgress({ ...idle, checkError: new Error("The network connection was lost.") })).toBe("Couldn't look for an update: The network connection was lost.");
    expect(describeProgress({ ...idle, isUpdatePending: true, checkError: new Error("later") })).toBe("Downloaded. It starts when you restart the app, or next time it opens.");
  });

  it("says it in a word or two beside Check for updates, a ready update first", () => {
    const idle = { isUpdatePending: false, isDownloading: false, isChecking: false };
    expect(progressWord(idle)).toBe("");
    expect(progressWord({ ...idle, lastCheckForUpdateTimeSinceRestart: new Date(2026, 11, 12, 8, 30) })).toBe("Up to date");
    expect(progressWord({ ...idle, isChecking: true })).toBe("Looking…");
    expect(progressWord({ ...idle, isDownloading: true })).toBe("Downloading…");
    expect(progressWord({ ...idle, downloadError: new Error("gone") })).toBe("Couldn't look");
    expect(progressWord({ ...idle, isUpdatePending: true, checkError: new Error("later") })).toBe("Ready");
  });
});

describe("looking again when the app comes to the front", () => {
  it("looks the first time, then not again within a minute", () => {
    expect(shouldCheck(null, 1_000)).toBe(true);
    expect(shouldCheck(1_000, 60_999)).toBe(false);
    expect(shouldCheck(1_000, 61_000)).toBe(true);
  });
});

describe("where a build looks for updates (OBSERVATORY_UPDATES_URL)", () => {
  it("takes the machine's address with or without https, and nothing else", () => {
    expect(updatesBase("pc.example.ts.net:7443")).toBe("https://pc.example.ts.net:7443");
    expect(updatesBase(" https://pc.example.ts.net:7443/updates/manifest ")).toBe("https://pc.example.ts.net:7443");
    expect(updatesBase("")).toBe("");
    expect(updatesBase(undefined)).toBe("");
    expect(() => updatesBase("http://pc.example.ts.net:7443")).toThrow(/must be https/);
    expect(() => updatesBase("https://")).toThrow(/isn't an address/);
  });
});

describe("Home's Update ready card", () => {
  it("shows for a downloaded update until it's dismissed, and again for the next one", () => {
    const pending = (updateId: string) => ({ isUpdatePending: true, downloadedUpdate: { updateId } });
    expect(readyCard({ isUpdatePending: false }, null)).toBeNull();
    expect(readyCard(pending("u1"), null)).toBe("u1");
    expect(readyCard(pending("u1"), "u1")).toBeNull();
    expect(readyCard(pending("u2"), "u1")).toBe("u2");
  });
});
