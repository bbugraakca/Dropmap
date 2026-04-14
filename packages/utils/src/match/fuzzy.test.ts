import { describe, expect, it } from "vitest";
import { bestFuzzyMatch } from "./fuzzy.js";

describe("bestFuzzyMatch", () => {
  it("finds the closest title", () => {
    const r = bestFuzzyMatch(
      "wireless earbuds",
      [
        { id: "1", title: "completely different product" },
        { id: "2", title: "wireless bluetooth earbuds case" },
      ],
      0.6,
    );
    expect(r?.candidateId).toBe("2");
    expect(r?.score).toBeGreaterThan(0.3);
  });
});
