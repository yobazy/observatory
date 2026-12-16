import { describe, expect, it } from "vitest";
import { carries, quotePath, uploadName, withPath, withoutPath } from "@/lib/attach";

describe("attach", () => {
  it("quotes a path only when a shell needs it", () => {
    expect(quotePath("/tmp/obs-upload-1/photo.jpg")).toBe("/tmp/obs-upload-1/photo.jpg");
    expect(quotePath("/tmp/a b/it's.jpg")).toBe(`'/tmp/a b/it'\\''s.jpg'`);
  });

  it("adds a path after what's typed, spaced once", () => {
    expect(withPath("", "/tmp/p.jpg")).toBe("/tmp/p.jpg");
    expect(withPath("look at", "/tmp/p.jpg")).toBe("look at /tmp/p.jpg");
    expect(withPath("look at ", "/tmp/p.jpg")).toBe("look at /tmp/p.jpg");
  });

  it("takes a path back out with the space it brought", () => {
    expect(withoutPath("look at /tmp/p.jpg", "/tmp/p.jpg")).toBe("look at");
    expect(withoutPath("/tmp/a.jpg /tmp/b.jpg and fix it", "/tmp/a.jpg")).toBe("/tmp/b.jpg and fix it");
    expect(withoutPath("see /tmp/a.jpg/tmp/b.jpg", "/tmp/a.jpg")).toBe("see /tmp/b.jpg");
    expect(withoutPath("nothing here", "/tmp/a.jpg")).toBe("nothing here");
    expect(carries("see '/tmp/a b.jpg'", "/tmp/a b.jpg")).toBe(true);
    expect(carries("sent", "/tmp/a.jpg")).toBe(false);
  });

  it("names a picked file by what it is, not what it was called", () => {
    expect(uploadName({ fileName: "IMG_0001.HEIC", mimeType: "image/jpeg", type: "image" })).toBe("IMG_0001.jpg");
    expect(uploadName({ fileName: "IMG_0002.MOV", mimeType: "video/quicktime", type: "video" })).toBe("IMG_0002.mov");
    expect(uploadName({ fileName: null, mimeType: null, type: "video" })).toBe("video.mov");
    expect(uploadName({ type: "image" })).toBe("photo.jpg");
    expect(uploadName({ fileName: "a/b.png", mimeType: "image/png" })).toBe("a_b.png");
  });
});
