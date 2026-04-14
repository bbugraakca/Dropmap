import { describe, expect, it } from "vitest";
import { scoreDropshipLikelihood } from "./seller-heuristics.js";

describe("scoreDropshipLikelihood", () => {
  it("scores higher when shipping from China", () => {
    const r = scoreDropshipLikelihood({
      shipsFromRegion: "CN",
      distinctCategoryCount: 2,
      listingCount: 10,
    });
    expect(r.score).toBeGreaterThan(0);
    expect(r.reasons).toContain("ships_from_china");
  });

  it("scores higher for long delivery estimates", () => {
    const r = scoreDropshipLikelihood({
      estimatedDeliveryDaysMax: 20,
      distinctCategoryCount: 2,
      listingCount: 10,
    });
    expect(r.reasons).toContain("long_delivery_window");
  });
});
