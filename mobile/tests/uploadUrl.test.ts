import { describe, expect, it, vi } from "vitest";
import { uploadUrl } from "@/api/api";

vi.mock("react-native", () => ({ Platform: { OS: "ios" } }));

const host = { id: "pc", name: "pc", address: "pc.example.ts.net:7443", token: "t", deviceId: "d", pairedAt: 0 };

describe("the upload's address", () => {
  it("names the thread for a reply's file, and none for a bug report's screenshot", () => {
    expect(uploadUrl(host, "a b.jpg", "a-1")).toBe("https://pc.example.ts.net:7443/upload?name=a%20b.jpg&thread=a-1");
    expect(uploadUrl(host, "bug.jpg", null)).toBe("https://pc.example.ts.net:7443/upload?name=bug.jpg");
  });
});
