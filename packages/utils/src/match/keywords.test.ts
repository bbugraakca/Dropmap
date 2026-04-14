import { describe, expect, it } from "vitest";
import { keywordOverlapScore } from "./keywords.js";

describe("keywordOverlapScore", () => {
  it("returns 1 for identical token sets", () => {
    expect(keywordOverlapScore("a b c", "c b a")).toBe(1);
  });

  it("returns 0 when there is no overlap", () => {
    expect(keywordOverlapScore("foo bar", "baz qux")).toBe(0);
  });
});
