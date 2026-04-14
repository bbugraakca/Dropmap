export type SellerHeuristicInput = {
  shipsFromRegion?: string;
  estimatedDeliveryDaysMax?: number;
  distinctCategoryCount: number;
  listingCount: number;
};

export type SellerHeuristicResult = {
  score: number;
  reasons: string[];
};

/**
 * Heuristic score for "likely dropshipper" — used for discovery ranking.
 * Score is 0–1; higher suggests stronger dropshipping signals.
 */
export function scoreDropshipLikelihood(input: SellerHeuristicInput): SellerHeuristicResult {
  const reasons: string[] = [];
  let score = 0;

  const region = input.shipsFromRegion?.toLowerCase() ?? "";
  if (region.includes("cn") || region.includes("china")) {
    score += 0.35;
    reasons.push("ships_from_china");
  }

  const days = input.estimatedDeliveryDaysMax;
  if (days !== undefined && days >= 14) {
    score += 0.2;
    reasons.push("long_delivery_window");
  }

  if (input.distinctCategoryCount >= 8 && input.listingCount >= 50) {
    score += 0.25;
    reasons.push("high_category_entropy_and_volume");
  } else if (input.listingCount >= 200) {
    score += 0.15;
    reasons.push("very_high_listing_volume");
  }

  return { score: Math.min(1, score), reasons };
}
