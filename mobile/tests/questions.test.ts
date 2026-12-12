import { describe, expect, it, vi } from "vitest";

vi.mock("react-native", () => ({ AppState: { currentState: "active" } }));
vi.mock("@/nebula/screen", () => ({ readScreen: async () => null }));

import { whyLine } from "@/nebula/useQuestions";

describe("why a thread needs you, from its screen", () => {
  it("a permission prompt says what it's about, then the question", () => {
    const screen = [
      "› menu deploy to staging",
      "────────────────────────────",
      " Bash command",
      "",
      "   gh pr checks 114 --watch",
      "",
      " Do you want to proceed?",
      " ❯ 1. Yes",
      "   2. No, and tell Claude what to do differently",
    ];
    expect(whyLine(screen)).toBe("Bash command · gh pr checks 114 --watch · Do you want to proceed?");
  });

  it("anything else gives its last line", () => {
    expect(whyLine(["working on it", "Allow me to edit README.md? (reply y)", ""])).toBe("Allow me to edit README.md? (reply y)");
  });
});
