import Fuse from "fuse.js";

export type FuzzyCandidate = {
  id: string;
  title: string;
};

export type FuzzyMatchResult = {
  candidateId: string;
  score: number;
};

/**
 * Returns best fuzzy match score in 0–1 (1 = identical per Fuse ratio).
 */
export function bestFuzzyMatch(
  query: string,
  candidates: FuzzyCandidate[],
  threshold: number,
): FuzzyMatchResult | undefined {
  if (candidates.length === 0) {
    return undefined;
  }

  const fuse = new Fuse(candidates, {
    keys: ["title"],
    includeScore: true,
    threshold,
    ignoreLocation: true,
  });

  const results = fuse.search(query);
  const top = results[0];
  if (!top || top.score === undefined) {
    return undefined;
  }

  const score = 1 - top.score;
  return { candidateId: top.item.id, score };
}
