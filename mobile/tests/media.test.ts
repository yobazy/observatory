import { describe, expect, it } from "vitest";
import { withCloseLine } from "@shared/nebula/closeLine";
import { kindOf, percent, refusal, sizeWords, uploadName, wordsOf } from "@/lib/media";

describe("a photo or video going into a reply", () => {
  it("goes up under its own name with the extension of the file it now is", () => {
    // A HEIC photo the picker made JPEG.
    expect(uploadName({ uri: "file:///c/ImagePicker/AB12.jpg", fileName: "IMG_0042.HEIC", kind: "image" })).toBe("IMG_0042.jpg");
    expect(uploadName({ uri: "file:///c/ImagePicker/CD34.mov", fileName: "IMG_0043.MOV", kind: "video" })).toBe("IMG_0043.mov");
    // No name (limited library access): its kind and place.
    expect(uploadName({ uri: "file:///c/ImagePicker/EF56.png", fileName: null, kind: "image" }, 3)).toBe("photo-3.png");
    // The web's blob: URL has no extension: its type says.
    expect(uploadName({ uri: "blob:https://pc/0b1c", fileName: "clip.webm", mimeType: "video/webm", kind: "video" })).toBe("clip.webm");
  });

  it("is a picture or a video by its name, else its type", () => {
    expect(kindOf("a.JPG")).toBe("image");
    expect(kindOf("a.mov")).toBe("video");
    expect(kindOf("a.bin", "video/mp4")).toBe("video");
    expect(kindOf("notes.txt", "text/plain")).toBeNull();
  });

  it("over 1 GB is refused before it goes", () => {
    expect(refusal({ name: "long.mov", size: 2 * 1024 ** 3 })).toBe("long.mov is over 1 GB");
    expect(refusal({ name: "a.jpg", size: 3_000_000 })).toBeNull();
    expect(refusal({ name: "a.jpg", size: null })).toBeNull();
  });

  it("says how far it's got and how big it is", () => {
    expect(percent(1, 4)).toBe("25%");
    expect(percent(5, 0)).toBe("0%");
    expect(percent(9, 4)).toBe("100%");
    expect(sizeWords(3_500_000)).toBe("3.3 MB");
    expect(sizeWords(2_000)).toBe("2 KB");
  });

  it("a sent message's bubble shows its words, its pictures and videos under it", () => {
    expect(wordsOf("the header overlaps /tmp/observatory-uploads/a1/x-IMG_1.jpg")).toBe("the header overlaps");
    expect(wordsOf("'/tmp/observatory-uploads/a1/x-my shot.png' and /tmp/u/b.mov too")).toBe("and too");
    expect(wordsOf("/tmp/observatory-uploads/a1/x-IMG_1.jpg")).toBe("");
    // Other paths stay: only pictures and videos show as such.
    expect(wordsOf("read /src/app.ts")).toBe("read /src/app.ts");
    // Held until its files came in, so their paths follow the line it was sent with (closeLine.ts).
    const sent = withCloseLine("fix this", "codex");
    expect(wordsOf(sent)).toBe("fix this");
    expect(wordsOf(`${sent} /tmp/observatory-uploads/a1/x-IMG_1.jpg '/tmp/u/b c.mov'`)).toBe("fix this");
  });
});
