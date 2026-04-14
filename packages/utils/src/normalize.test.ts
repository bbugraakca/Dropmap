import { describe, expect, it } from "vitest";
import { normalizeProductTitle } from "./normalize.js";

describe("normalizeProductTitle", () => {
  it("lowercases and removes punctuation noise", () => {
    expect(normalizeProductTitle("Wireless Earbuds — Bluetooth 5.0!!!")).toContain("wireless");
    expect(normalizeProductTitle("Wireless Earbuds — Bluetooth 5.0!!!")).toContain("earbuds");
  });

  it("drops generic noise tokens", () => {
    const out = normalizeProductTitle("NEW Official Brand FREE Shipping Widget");
    expect(out).not.toMatch(/\bnew\b/);
    expect(out).not.toMatch(/\bfree\b/);
  });
});
