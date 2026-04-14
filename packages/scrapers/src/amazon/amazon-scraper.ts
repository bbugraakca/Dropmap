import type { ScrapingConfig } from "@repo/config";
import { chromium, type Page } from "playwright";
import { err, ok, type Result } from "@repo/utils";
import { attachPageByteTracking, type ByteBudget } from "../browser/byte-budget.js";
import { newStealthContext, pickRandomUserAgent } from "../browser/playwright-context.js";
import { scraperError, type ScraperError } from "../errors.js";
import { ErrorCodes } from "../errors.js";
import type { RotatingProxyPool } from "../proxy/rotating-proxy-pool.js";
import { withScraperRetry, type ScraperAttemptLogger } from "../retry/with-scraper-retry.js";
import type { AttemptContext } from "../retry/with-scraper-retry.js";
import type { ExternalListing } from "../types.js";
import { parsePriceFromText } from "../ebay/parse.js";

function buildAmazonSearchUrl(keywords: string): string {
  const k = encodeURIComponent(keywords);
  return `https://www.amazon.com/s?k=${k}`;
}

async function firstSearchResult(page: Page): Promise<ExternalListing | undefined> {
  const card = await page.$("[data-component-type='s-search-result']");
  if (!card) {
    return undefined;
  }

  const link = await card.$("h2 a");
  const href = (await link?.getAttribute("href")) ?? "";
  const title = (await link?.textContent())?.trim() ?? "";
  const priceWhole = await card.$(".a-price .a-offscreen");
  const priceText = (await priceWhole?.textContent()) ?? "";
  const price = parsePriceFromText(priceText) ?? 0;

  if (!href || !title) {
    return undefined;
  }

  const url = href.startsWith("http") ? href : `https://www.amazon.com${href}`;
  return { title, url, price };
}

export type AmazonScraperRunOptions = { byteBudget?: ByteBudget };

export class AmazonScraper {
  constructor(
    private readonly config: ScrapingConfig,
    private readonly pool: RotatingProxyPool,
    private readonly log: ScraperAttemptLogger,
  ) {}

  async findListingByKeywords(
    normalizedTitle: string,
    opts?: AmazonScraperRunOptions,
  ): Promise<Result<ExternalListing | undefined, ScraperError>> {
    const url = buildAmazonSearchUrl(normalizedTitle);
    return withScraperRetry(this.config, this.pool, this.log, "amazon_search", async (ctx: AttemptContext) => {
      const browser = await chromium.launch({ headless: this.config.headless });
      try {
        const ua = pickRandomUserAgent(this.config.userAgents);
        const context = await newStealthContext(browser, ctx.proxy, ua);
        const page = await context.newPage();
        if (opts?.byteBudget) {
          attachPageByteTracking(page, opts.byteBudget);
        }
        await page.goto(url, {
          waitUntil: "domcontentloaded",
          timeout: this.config.navigationTimeoutMs,
        });
        const listing = await firstSearchResult(page);
        return ok(listing);
      } catch (cause) {
        if (opts?.byteBudget && opts.byteBudget.usedBytes >= opts.byteBudget.limitBytes) {
          return err(
            scraperError(
              ErrorCodes.PROXY_BUDGET_EXCEEDED,
              "PROXY_BUDGET_EXCEEDED: seller proxy egress cap reached",
              cause,
            ),
          );
        }
        return err(
          scraperError(
            ErrorCodes.AMAZON_SCRAPER_FAILED,
            "AMAZON_SCRAPER_FAILED: Could not load or parse search results",
            cause,
          ),
        );
      } finally {
        await browser.close();
      }
    });
  }
}
