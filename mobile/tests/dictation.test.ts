import { describe, expect, it } from "vitest";
import { audioType, recClock, withHeard } from "@/lib/dictation";

describe("dictation", () => {
  it("adds what was heard after what's typed, spaced once", () => {
    expect(withHeard("", " run the tests ")).toBe("run the tests");
    expect(withHeard("please", "run the tests")).toBe("please run the tests");
    expect(withHeard("please ", "run the tests")).toBe("please run the tests");
    expect(withHeard("keep", "   ")).toBe("keep");
  });

  it("sends an iPhone's m4a as audio/m4a, which transcribe.rs names audio.m4a", () => {
    expect(audioType("file:///var/mobile/Containers/Data/recording-1.m4a")).toBe("audio/m4a");
    expect(audioType("file:///x/rec.M4A?x=1", "application/octet-stream")).toBe("audio/m4a");
    expect(audioType("blob:http://localhost/abc", "audio/webm;codecs=opus")).toBe("audio/webm;codecs=opus");
    expect(audioType("blob:http://localhost/abc")).toBe("audio/webm");
  });

  it("counts the recording in minutes and seconds", () => {
    expect(recClock(7_900)).toBe("0:07");
    expect(recClock(65_000)).toBe("1:05");
  });
});
