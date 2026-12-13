import { describe, expect, it } from "vitest";
import { buildUpdate } from "../scripts/update-manifest.mjs";

// `expo export -p ios`'s layout, as small as it gets: tests/exports/ios.
describe("update.json, what observatory serve --updates reads", () => {
  it("lists the bundle and each asset with its SHA-256, key and content type", () => {
    const update = buildUpdate("tests/exports/ios", {
      runtimeVersion: "8a2506fb",
      id: "3f2a91c0-1111-4111-8111-111111111111",
      createdAt: "2026-12-12T14:03:00.000Z",
      expoClient: { name: "Observatory" },
    });
    expect(update).toEqual({
      id: "3f2a91c0-1111-4111-8111-111111111111",
      createdAt: "2026-12-12T14:03:00.000Z",
      runtimeVersion: "8a2506fb",
      platform: "ios",
      launchAsset: {
        path: "_expo/static/js/ios/entry-b218.hbc",
        // sha256("bundle") base64url without padding, and md5("bundle") in hex (openssl, md5sum)
        hash: "Hm7WXXfWNk7q7Vp0W6XEmFritwDdhdfPfwJ73ylKM_w",
        key: "94377c156735b39dfa4ac607234cb87c",
        contentType: "application/javascript",
      },
      assets: [
        {
          path: "assets/0a32",
          hash: "0BNhTcFKN-4g_pIAVzerfTQn5-k1gK1W74pCIF5_ek4",
          key: "847bee05ce221ee20516f48581e44313",
          contentType: "image/png",
          fileExtension: ".png",
        },
      ],
      extra: { expoClient: { name: "Observatory" } },
    });
  });

  it("refuses an export with no iOS bundle", () => {
    expect(() => buildUpdate("tests/exports/web", { runtimeVersion: "8a2506fb" })).toThrow(/No ios bundle/);
  });
});
