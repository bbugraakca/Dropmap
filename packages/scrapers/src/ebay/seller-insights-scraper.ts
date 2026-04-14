import type { ScrapingConfig } from "@repo/config";
import { chromium, type Page } from "playwright";
import { err, ok, type Result } from "@repo/utils";
import { blockHeavyResources } from "../browser/block-heavy-resources.js";
import { attachPageByteTracking, createByteBudget, type ByteBudget } from "../browser/byte-budget.js";
import { newStealthContext, pickRandomUserAgent } from "../browser/playwright-context.js";
import { scraperError, type ScraperError, ErrorCodes } from "../errors.js";
import type { RotatingProxyPool } from "../proxy/rotating-proxy-pool.js";
import { withScraperRetry, type ScraperAttemptLogger } from "../retry/with-scraper-retry.js";
import type { AttemptContext } from "../retry/with-scraper-retry.js";

const MAX_LISTING_PAGES = 10;
const MAX_PRODUCT_URLS = 30;
const MIN_SOLD_FILTER = 2;
/** Stop detail fetches if fewer than this many bytes left (rough guard). */
const MIN_BYTES_FOR_PRODUCT_FETCH = 180 * 1024;

export type SellerInsightsSeller = {
  total_sold: number;
  active_listings: number;
  rating: number;
};

export type SellerInsightsProduct = {
  title: string;
  sold_count: number;
  last_sold: string | null;
};

export type SellerInsightsResult = {
  seller: SellerInsightsSeller;
  products: SellerInsightsProduct[];
};

function normalizeSellerInputUrl(storeUrl: string): string {
  const t = storeUrl.trim();
  return t.startsWith("http") ? t : `https://${t}`;
}

function needsSellerSearchResolution(absoluteUrl: string): boolean {
  try {
    const u = new URL(absoluteUrl);
    return !u.pathname.includes("/sch/");
  } catch {
    return true;
  }
}

function applySellerSearchDefaults(href: string): string {
  const u = new URL(href);
  if (!u.searchParams.has("_ipg")) {
    u.searchParams.set("_ipg", "48");
  }
  u.searchParams.set("LH_All", "1");
  return u.toString();
}

async function resolveSellerSearchUrlFromDom(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    const anchors = Array.from(document.querySelectorAll("a[href*='sch/i.html']")) as HTMLAnchorElement[];
    const withSeller = anchors
      .map((a) => a.href)
      .filter((h) => /[?&]_ssn=/i.test(h) || /[?&]_sid=/i.test(h));
    return withSeller[0] ?? null;
  });
}

function buildFallbackSellerSearchUrl(storeUrl: string): string | null {
  try {
    const u = new URL(normalizeSellerInputUrl(storeUrl));
    const host = u.hostname || "www.ebay.com";
    const strM = u.pathname.match(/\/str\/([^/?#]+)/i);
    if (strM?.[1]) {
      return `https://${host}/sch/i.html?_ssn=${encodeURIComponent(decodeURIComponent(strM[1]))}`;
    }
    const usrM = u.pathname.match(/\/usr\/([^/?#]+)/i);
    if (usrM?.[1]) {
      return `https://${host}/sch/i.html?_ssn=${encodeURIComponent(decodeURIComponent(usrM[1]))}`;
    }
  } catch {
    return null;
  }
  return null;
}

function listingPageUrl(baseSearchUrl: string, pageNum: number): string {
  const u = new URL(baseSearchUrl);
  if (pageNum <= 1) {
    u.searchParams.delete("_pgn");
  } else {
    u.searchParams.set("_pgn", String(pageNum));
  }
  return u.toString();
}

function mergeSellerSnapshots(
  store: SellerInsightsSeller,
  search: SellerInsightsSeller,
): SellerInsightsSeller {
  return {
    total_sold: store.total_sold || search.total_sold,
    active_listings: search.active_listings || store.active_listings,
    rating: store.rating || search.rating,
  };
}

function budgetHeadroom(b: ByteBudget, minBytes: number): boolean {
  return b.limitBytes - b.usedBytes > minBytes;
}

async function extractSellerSnapshot(page: Page): Promise<SellerInsightsSeller> {
  return page.evaluate(() => {
    const text = document.body?.innerText ?? "";
    let total_sold = 0;
    let active_listings = 0;
    let rating = 0;

    const soldM = text.match(/([\d,]+)\s+items?\s+sold/i);
    if (soldM) {
      total_sold = Number.parseInt(soldM[1].replace(/,/g, ""), 10) || 0;
    }

    const resultsM = text.match(/([\d,]+)\s+results?/i);
    if (resultsM) {
      active_listings = Number.parseInt(resultsM[1].replace(/,/g, ""), 10) || 0;
    }

    const rateM = text.match(/([\d.]+)\s*%\s*positive/i);
    if (rateM) {
      rating = Number.parseFloat(rateM[1]) || 0;
    }

    return { total_sold, active_listings, rating };
  });
}

async function collectItmUrlsOnPage(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    const seen = new Set<string>();
    for (const a of Array.from(document.querySelectorAll('a[href*="/itm/"]')) as HTMLAnchorElement[]) {
      let href = a.href.split("#")[0];
      const m = href.match(/\/itm\/(\d+)/);
      const id = m?.[1];
      if (!id || seen.has(id)) {
        continue;
      }
      seen.add(id);
      if (!href.startsWith("http")) {
        href = `https://www.ebay.com${href}`;
      }
      out.push(href);
    }
    return out;
  });
}

async function extractProductInsight(page: Page): Promise<Pick<SellerInsightsProduct, "title" | "sold_count" | "last_sold">> {
  return page.evaluate(() => {
    const title =
      document.querySelector("h1.x-item-title__mainTitle, h1[class*='x-item-title'], [data-testid='x-item-title']")
        ?.textContent?.trim() ||
      document.querySelector("h1")?.textContent?.trim() ||
      "";

    const body = document.body?.innerText ?? "";
    let sold_count = 0;
    const sm = body.match(/([\d,]+)\s+sold/i);
    if (sm) {
      sold_count = Number.parseInt(sm[1].replace(/,/g, ""), 10) || 0;
    }

    let last_sold: string | null = null;
    const patterns = [
      /last\s+sold[:\s]+([^\n]+)/i,
      /sold\s+on\s+([^\n]+)/i,
      /ended\s*[:\s]+([^\n]+)/i,
    ];
    for (const re of patterns) {
      const m = body.match(re);
      if (m?.[1]) {
        last_sold = m[1].trim().slice(0, 120);
        break;
      }
    }

    return { title, sold_count, last_sold };
  });
}

function itemIdFromUrl(url: string): string | null {
  return url.match(/\/itm\/(\d+)/)?.[1] ?? null;
}

export class SellerInsightsScraper {
  constructor(
    private readonly config: ScrapingConfig,
    private readonly pool: RotatingProxyPool,
    private readonly log: ScraperAttemptLogger,
  ) {}

  /**
   * Full seller analysis: seller snapshot, up to 30 product detail pages, filtered & sorted.
   * Respects byte budget; blocks images/fonts/media on all pages.
   */
  analyze(sellerPageUrl: string, budgetBytes: number): Promise<Result<SellerInsightsResult, ScraperError>> {
    return withScraperRetry(this.config, this.pool, this.log, "seller_insights", (ctx: AttemptContext) =>
      this.runAttempt(ctx, sellerPageUrl, budgetBytes),
    );
  }

  private async runAttempt(
    ctx: AttemptContext,
    sellerPageUrl: string,
    budgetBytes: number,
  ): Promise<Result<SellerInsightsResult, ScraperError>> {
    const budget = createByteBudget(budgetBytes);
    const browser = await chromium.launch({ headless: this.config.headless });
    try {
      const ua = pickRandomUserAgent(this.config.userAgents);
      const context = await newStealthContext(browser, ctx.proxy, ua);
      const page = await context.newPage();
      await blockHeavyResources(page);
      attachPageByteTracking(page, budget);

      const initialUrl = normalizeSellerInputUrl(sellerPageUrl);
      const gotoUrl = initialUrl.includes("/sch/") ? initialUrl : initialUrl.replace(/\/$/, "");

      await page.goto(gotoUrl, {
        waitUntil: "domcontentloaded",
        timeout: this.config.navigationTimeoutMs,
      });

      const snapStore = await extractSellerSnapshot(page);

      if (needsSellerSearchResolution(page.url())) {
        await page.waitForSelector('a[href*="sch/i.html"]', { timeout: 20_000 }).catch(() => {});
        let resolved = await resolveSellerSearchUrlFromDom(page);
        if (!resolved) {
          resolved = buildFallbackSellerSearchUrl(sellerPageUrl);
        }
        if (resolved) {
          const next = applySellerSearchDefaults(resolved);
          await page.goto(next, {
            waitUntil: "domcontentloaded",
            timeout: this.config.navigationTimeoutMs,
          });
        }
      } else {
        const fixed = applySellerSearchDefaults(page.url());
        if (fixed !== page.url()) {
          await page.goto(fixed, {
            waitUntil: "domcontentloaded",
            timeout: this.config.navigationTimeoutMs,
          });
        }
      }

      if (!page.url().includes("/sch/")) {
        const fb = buildFallbackSellerSearchUrl(sellerPageUrl);
        if (fb) {
          await page.goto(applySellerSearchDefaults(fb), {
            waitUntil: "domcontentloaded",
            timeout: this.config.navigationTimeoutMs,
          });
        }
      }

      if (!page.url().includes("/sch/")) {
        return err(
          scraperError(
            ErrorCodes.EBAY_SCRAPER_FAILED,
            "EBAY_SCRAPER_FAILED: could not reach seller search results URL",
          ),
        );
      }

      const snapSearch = await extractSellerSnapshot(page);
      const seller = mergeSellerSnapshots(snapStore, snapSearch);

      const collected: string[] = [];
      const seenIds = new Set<string>();
      let baseSearch = page.url();
      {
        const u = new URL(baseSearch);
        u.searchParams.delete("_pgn");
        baseSearch = u.toString();
      }

      for (let p = 1; p <= MAX_LISTING_PAGES && collected.length < MAX_PRODUCT_URLS; p += 1) {
        if (!budgetHeadroom(budget, 64 * 1024)) {
          break;
        }
        const url = listingPageUrl(baseSearch, p);
        if (p > 1) {
          await page.goto(url, {
            waitUntil: "domcontentloaded",
            timeout: this.config.navigationTimeoutMs,
          });
        }
        await page.waitForSelector('.s-item, a[href*="/itm/"]', { timeout: 15_000 }).catch(() => {});
        const batch = await collectItmUrlsOnPage(page);
        for (const u of batch) {
          const id = itemIdFromUrl(u);
          if (!id || seenIds.has(id)) {
            continue;
          }
          seenIds.add(id);
          collected.push(u);
          if (collected.length >= MAX_PRODUCT_URLS) {
            break;
          }
        }
        if (!budgetHeadroom(budget, 96 * 1024)) {
          break;
        }
      }

      const raw: SellerInsightsProduct[] = [];
      for (const productUrl of collected) {
        if (!budgetHeadroom(budget, MIN_BYTES_FOR_PRODUCT_FETCH)) {
          this.log.warn({ code: "insights_budget_short", used: budget.usedBytes }, "seller_insights_stop_product_fetch");
          break;
        }
        try {
          await page.goto(productUrl, {
            waitUntil: "domcontentloaded",
            timeout: this.config.navigationTimeoutMs,
          });
          const row = await extractProductInsight(page);
          if (row.title) {
            raw.push({
              title: row.title,
              sold_count: row.sold_count,
              last_sold: row.last_sold,
            });
          }
        } catch {
          // skip broken item
        }
      }

      const byKey = new Map<string, SellerInsightsProduct>();
      for (const r of raw) {
        const k = r.title.toLowerCase().slice(0, 120);
        const prev = byKey.get(k);
        if (!prev || r.sold_count > prev.sold_count) {
          byKey.set(k, r);
        }
      }

      let products = [...byKey.values()].filter((p) => p.sold_count >= MIN_SOLD_FILTER);
      products.sort((a, b) => {
        if (b.sold_count !== a.sold_count) {
          return b.sold_count - a.sold_count;
        }
        return (b.last_sold ?? "").localeCompare(a.last_sold ?? "");
      });

      return ok({ seller, products });
    } catch (cause) {
      if (budget.usedBytes >= budget.limitBytes) {
        return err(
          scraperError(ErrorCodes.PROXY_BUDGET_EXCEEDED, "PROXY_BUDGET_EXCEEDED: bandwidth cap reached", cause),
        );
      }
      return err(
        scraperError(ErrorCodes.EBAY_SCRAPER_FAILED, "EBAY_SCRAPER_FAILED: seller insights run failed", cause),
      );
    } finally {
      await browser.close();
    }
  }
}
