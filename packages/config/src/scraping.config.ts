import type { Env } from "./env.js";

export type ScrapingConfig = {
  navigationTimeoutMs: number;
  defaultTimeoutMs: number;
  maxRetries: number;
  userAgents: readonly string[];
  concurrency: number;
  headless: boolean;
  matchPriceBandPercent: number;
  fuzzyMatchThreshold: number;
  /** Min score vs source product before accepting a marketplace listing */
  minSourceListingScore: number;
  /** Min similarity between Amazon and eBay titles when both are present (same SKU) */
  minCrossPlatformListingScore: number;
  /** Top-N products by sales when onboarding a seller */
  sellerOnboardTopN: number;
  /** First-phase cap per seller (proxy egress, bytes) */
  maxProxyBytesPerSellerPhase1: number;
};

const DEFAULT_USER_AGENTS = [
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:121.0) Gecko/20100101 Firefox/121.0",
] as const;

export function createScrapingConfig(env: Env): ScrapingConfig {
  return {
    navigationTimeoutMs: 45_000,
    defaultTimeoutMs: 15_000,
    maxRetries: 3,
    userAgents: DEFAULT_USER_AGENTS,
    concurrency: 2,
    headless: env.SCRAPER_HEADLESS ?? true,
    matchPriceBandPercent: 0.35,
    fuzzyMatchThreshold: 0.42,
    minSourceListingScore: 0.52,
    minCrossPlatformListingScore: 0.45,
    sellerOnboardTopN: 10,
    maxProxyBytesPerSellerPhase1: 50 * 1024 * 1024,
  };
}
