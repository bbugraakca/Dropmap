#!/usr/bin/env node
/**
 * Usage (after build): node dist/seller-insights-cli.js <sellerPageUrl> [budgetBytes]
 * Env: PROXY_LIST (same as API), SCRAPER_HEADLESS optional.
 * Prints clean JSON to stdout on success.
 */
import { createScrapingConfig, loadEnv, parseProxyList } from "@repo/config";
import { SellerInsightsScraper } from "./ebay/seller-insights-scraper.js";
import { RotatingProxyPool } from "./proxy/rotating-proxy-pool.js";

const log = {
  warn: (o: Record<string, unknown>, msg: string) => {
    console.error(JSON.stringify({ level: "warn", msg, ...o }));
  },
};

async function main(): Promise<void> {
  const url = process.argv[2];
  const budgetArg = process.argv[3];
  if (!url) {
    console.error("Usage: seller-insights-cli <sellerPageUrl> [budgetBytes default 52428800]");
    process.exit(2);
    return;
  }
  const env = loadEnv();
  const budgetBytes = budgetArg ? Number.parseInt(budgetArg, 10) : 50 * 1024 * 1024;
  const scraping = createScrapingConfig(env);
  const { proxies } = parseProxyList(env.PROXY_LIST);
  const pool = new RotatingProxyPool(proxies);
  const scraper = new SellerInsightsScraper(scraping, pool, log);
  const result = await scraper.analyze(url, budgetBytes);
  if (!result.ok) {
    console.error(JSON.stringify({ error: result.error }));
    process.exit(1);
    return;
  }
  console.log(JSON.stringify(result.value, null, 2));
}

main().catch((e) => {
  console.error(JSON.stringify({ error: String(e) }));
  process.exit(1);
});
