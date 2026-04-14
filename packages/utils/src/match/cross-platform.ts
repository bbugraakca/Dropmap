import { bestFuzzyMatch } from "./fuzzy.js";
import { keywordOverlapScore } from "./keywords.js";
import { normalizeProductTitle } from "../normalize.js";

/**
 * How similar two marketplace listing titles are — both should describe the same SKU.
 */
export function crossPlatformTitleScore(titleA: string, titleB: string): number {
  const n1 = normalizeProductTitle(titleA);
  const n2 = normalizeProductTitle(titleB);
  if (!n1 || !n2) {
    return 0;
  }
  const kw = keywordOverlapScore(n1, n2);
  const fuzzy = bestFuzzyMatch(n1, [{ id: "b", title: n2 }], 0.52);
  const fuzzyPart = fuzzy?.score ?? 0;
  return kw * 0.55 + fuzzyPart * 0.45;
}
