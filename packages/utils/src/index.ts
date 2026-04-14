export { ok, err, type Result, type Ok, type Err } from "./result.js";
export { ErrorCodes, type ErrorCode } from "./error-codes.js";
export { normalizeProductTitle } from "./normalize.js";
export { scoreDropshipLikelihood, type SellerHeuristicInput, type SellerHeuristicResult } from "./seller-heuristics.js";
export { bestFuzzyMatch, type FuzzyCandidate, type FuzzyMatchResult } from "./match/fuzzy.js";
export { keywordOverlapScore } from "./match/keywords.js";
export { crossPlatformTitleScore } from "./match/cross-platform.js";
