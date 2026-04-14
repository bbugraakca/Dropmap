import type { ScrapingConfig } from "@repo/config";
import { chromium, type ElementHandle, type Page } from "playwright";
import { err, ok, type Result } from "@repo/utils";
import { attachPageByteTracking, type ByteBudget } from "../browser/byte-budget.js";
import { newStealthContext, pickRandomUserAgent } from "../browser/playwright-context.js";
import { scraperError, type ScraperError } from "../errors.js";
import { ErrorCodes } from "../errors.js";
import type { RotatingProxyPool } from "../proxy/rotating-proxy-pool.js";
import { withScraperRetry, type ScraperAttemptLogger } from "../retry/with-scraper-retry.js";
import type { AttemptContext } from "../retry/with-scraper-retry.js";
import type { ExternalListing, SellerPreview, SellerProductRow } from "../types.js";
import { parsePriceFromText, parseSoldCountFromText } from "./parse.js";

function buildSearchUrl(query: string): string {
  const q = encodeURIComponent(query);
  return `https://www.ebay.com/sch/i.html?_nkw=${q}`;
}

function normalizeSellerInputUrl(storeUrl: string): string {
  const t = storeUrl.trim();
  return t.startsWith("http") ? t : `https://${t}`;
}

/** True when we landed on a store/profile page and need the real search URL (often `_ssn` ≠ `/str/` slug). */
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
    u.searchParams.set("_ipg", "200");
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

/** Last-resort when the store DOM does not expose a search link (older layouts). */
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

/** If the store grid does not use `.s-item`, pull basic rows from item links. */
async function extractProductCardsStoreFallback(page: Page): Promise<SellerProductRow[]> {
  const raw = await page.evaluate(() => {
    const anchors = Array.from(document.querySelectorAll('a[href*="/itm/"]')) as HTMLAnchorElement[];
    const seen = new Set<string>();
    const rows: { title: string; href: string }[] = [];
    for (const a of anchors) {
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
      let title =
        a.getAttribute("title")?.trim() ||
        a.innerText?.trim().replace(/\s+/g, " ") ||
        "";
      if (title.length < 3) {
        const card = a.closest("li, article, div[class*='str'], section");
        title = card?.textContent?.trim().replace(/\s+/g, " ").slice(0, 200) ?? "";
      }
      if (title.length < 4 || /shop on ebay/i.test(title)) {
        continue;
      }
      rows.push({ title, href });
      if (rows.length >= 48) {
        break;
      }
    }
    return rows;
  });

  const out: SellerProductRow[] = [];
  for (const r of raw) {
    out.push({
      title: r.title,
      imageUrl: undefined,
      price: 0,
      salesCount: 0,
    });
  }
  return out;
}

async function extractListingCountFromPage(page: Page): Promise<number> {
  const stat = await scopeText(page, ".scc-label__stat");
  let n = parsePriceFromText(stat.replace(/[^\d.,]/g, "")) ?? 0;
  if (n > 0) {
    return Math.floor(n);
  }
  return page.evaluate(() => {
    const t = document.body?.innerText ?? "";
    let best = 0;
    const consider = (raw: string): void => {
      const v = Number.parseInt(raw.replace(/,/g, ""), 10);
      if (!Number.isNaN(v) && v > best && v < 100_000_000) {
        best = v;
      }
    };
    const patterns: RegExp[] = [
      /Search all ([\d,]+)\s+items/i,
      /Shop all ([\d,]+)/i,
      /([\d,]+)\s+results?\b/i,
      /\bof\s+([\d,]+)\s+results/i,
      /([\d,]+)\s+items?\s+for\s+sale/i,
      /([\d,]+)\s+listings?\b/i,
    ];
    for (const re of patterns) {
      const m = t.match(re);
      if (m?.[1]) {
        consider(m[1]);
      }
    }
    document.querySelectorAll("input[placeholder], [aria-label]").forEach((el) => {
      const ph = el.getAttribute("placeholder") || el.getAttribute("aria-label") || "";
      const m = ph.match(/Search all ([\d,]+)\s+items/i);
      if (m?.[1]) {
        consider(m[1]);
      }
    });
    return best;
  });
}

/** Parsed from eBay store/profile hero (str/usr) or best-effort on search pages. */
export type SellerStorefrontSnapshot = {
  activeListings: number;
  itemsSold: number;
  ratingPercent: number;
  displayName: string;
};

async function extractSellerStorefrontMetadata(page: Page): Promise<SellerStorefrontSnapshot> {
  return page.evaluate(() => {
    const text = document.body?.innerText ?? "";
    let activeListings = 0;
    let itemsSold = 0;
    let ratingPercent = 0;
    let displayName = "";

    const titleEl =
      document.querySelector("h1.str-header__title") ??
      document.querySelector("h1[class*='str-header']") ??
      document.querySelector("[data-testid='str-title']") ??
      document.querySelector("h1");
    displayName = titleEl?.textContent?.trim().replace(/\s+/g, " ") ?? "";

    const soldM = text.match(/([\d,]+)\s+items?\s+sold/i);
    if (soldM) {
      itemsSold = Number.parseInt(soldM[1].replace(/,/g, ""), 10) || 0;
    }

    const patterns: RegExp[] = [
      /Search all ([\d,]+)\s+items/i,
      /Shop all ([\d,]+)/i,
      /([\d,]+)\s+items?\s+for\s+sale/i,
      /([\d,]+)\s+results?\b/i,
      /\bof\s+([\d,]+)\s+results/i,
      /([\d,]+)\s+listings?\b/i,
    ];
    for (const re of patterns) {
      const m = text.match(re);
      if (m?.[1]) {
        const v = Number.parseInt(m[1].replace(/,/g, ""), 10) || 0;
        if (v > activeListings && v < 100_000_000) {
          activeListings = v;
        }
      }
    }
    document.querySelectorAll("input[placeholder], [aria-label]").forEach((el) => {
      const ph = el.getAttribute("placeholder") || el.getAttribute("aria-label") || "";
      const m = ph.match(/Search all ([\d,]+)\s+items/i);
      if (m?.[1]) {
        const v = Number.parseInt(m[1].replace(/,/g, ""), 10) || 0;
        if (v > activeListings) {
          activeListings = v;
        }
      }
    });

    const rateM = text.match(/([\d.]+)\s*%\s*positive/i);
    if (rateM) {
      ratingPercent = Number.parseFloat(rateM[1]) || 0;
    }

    return { activeListings, itemsSold, ratingPercent, displayName };
  });
}

type TextScope = Page | ElementHandle<SVGElement | HTMLElement>;

async function scopeText(scope: TextScope, selector: string): Promise<string> {
  const el = await scope.$(selector);
  if (!el) {
    return "";
  }
  return (await el.textContent())?.trim() ?? "";
}

async function extractSellerRows(page: Page): Promise<SellerPreview[]> {
  const anchors = await page.$$("a[href*='/usr/']");
  const seen = new Set<string>();
  const rows: SellerPreview[] = [];

  for (const a of anchors.slice(0, 20)) {
    const href = await a.getAttribute("href");
    const name = (await a.textContent())?.trim();
    if (!href || !name || seen.has(href)) {
      continue;
    }
    seen.add(href);
    rows.push({
      name,
      profileUrl: href.startsWith("http") ? href : `https://www.ebay.com${href}`,
      platform: "ebay",
      totalListings: 0,
    });
  }

  return rows;
}

async function extractProductCards(page: Page): Promise<SellerProductRow[]> {
  const items = await page.$$(".s-item");
  const out: SellerProductRow[] = [];

  for (const item of items.slice(0, 40)) {
    const titleEl = await item.$(".s-item__title");
    const title = (await titleEl?.textContent())?.replace(/New listing/i, "").trim() ?? "";
    if (!title || title.toLowerCase().includes("shop on ebay")) {
      continue;
    }

    const img = await item.$("img");
    const imageUrl = (await img?.getAttribute("src")) ?? undefined;

    const priceText = await scopeText(item, ".s-item__price");
    const price = parsePriceFromText(priceText) ?? 0;

    const sub = await item.$(".s-item__subtitle, .s-item__caption--signal");
    const subText = (await sub?.textContent()) ?? "";
    const sold = parseSoldCountFromText(subText);
    const salesCount = sold.ok ? sold.value : 0;

    out.push({ title, imageUrl, price, salesCount });
  }

  return out;
}

async function extractSearchListing(page: Page): Promise<ExternalListing | undefined> {
  const first = await page.$(".s-item");
  if (!first) {
    return undefined;
  }

  const link = await first.$("a.s-item__link");
  const url = (await link?.getAttribute("href")) ?? "";
  const title = (await scopeText(first, ".s-item__title")) || "listing";
  const priceText = await scopeText(first, ".s-item__price");
  const price = parsePriceFromText(priceText) ?? 0;
  const sub = await first.$(".s-item__subtitle, .s-item__caption--signal");
  const subText = (await sub?.textContent()) ?? "";
  const sold = parseSoldCountFromText(subText);

  return {
    title,
    url: url.startsWith("http") ? url : `https://www.ebay.com${url}`,
    price,
    salesCount: sold.ok ? sold.value : undefined,
  };
}

export type EbayScraperRunOptions = { byteBudget?: ByteBudget };

export class EbayScraper {
  constructor(
    private readonly config: ScrapingConfig,
    private readonly pool: RotatingProxyPool,
    private readonly log: ScraperAttemptLogger,
  ) {}

  async discoverSellers(query: string): Promise<Result<SellerPreview[], ScraperError>> {
    return this.runPage("ebay_discover_sellers", buildSearchUrl(query), async (page) => {
      const rows = await extractSellerRows(page);
      return ok(rows);
    });
  }

  async getSellerProfile(
    url: string,
    opts?: EbayScraperRunOptions,
  ): Promise<Result<{ totalListings: number }, ScraperError>> {
    return this.runPage(
      "ebay_seller_profile",
      url,
      async (page) => {
        await page.waitForLoadState("load").catch(() => {});
        const n = await extractListingCountFromPage(page);
        return ok({ totalListings: n });
      },
      opts?.byteBudget,
    );
  }

  /**
   * Loads the seller storefront (or profile URL) and extracts hero metrics before listing crawl.
   */
  async getSellerStorefront(
    profileUrl: string,
    opts?: EbayScraperRunOptions,
  ): Promise<Result<SellerStorefrontSnapshot, ScraperError>> {
    const normalized = normalizeSellerInputUrl(profileUrl);
    const landing = normalized.includes("/sch/") ? normalized : normalized.replace(/\/$/, "");

    return this.runPage(
      "ebay_seller_storefront",
      landing,
      async (page) => {
        await page.waitForLoadState("load").catch(() => {});
        await new Promise((r) => setTimeout(r, 700));
        const snap = await extractSellerStorefrontMetadata(page);
        return ok(snap);
      },
      opts?.byteBudget,
    );
  }

  async getSellerProducts(
    storeUrl: string,
    opts?: EbayScraperRunOptions,
  ): Promise<Result<SellerProductRow[], ScraperError>> {
    const normalized = normalizeSellerInputUrl(storeUrl);
    const initialGotoUrl = normalized.includes("/sch/") ? normalized : normalized.replace(/\/$/, "");

    return this.runPage(
      "ebay_seller_products",
      initialGotoUrl,
      async (page) => {
        const storeLanding = initialGotoUrl;
        const isStrOrUsr = /\/str\/|\/usr\//i.test(storeLanding) && !storeLanding.includes("/sch/");

        if (isStrOrUsr) {
          await page.goto(storeLanding, {
            waitUntil: "load",
            timeout: this.config.navigationTimeoutMs,
          });
          await page.waitForLoadState("load").catch(() => {});
          await page.evaluate(() => {
            window.scrollTo(0, Math.min(4_000, document.body.scrollHeight));
          });
          await new Promise((r) => setTimeout(r, 1_800));
          await page.waitForSelector('a[href*="/itm/"], .s-item', { timeout: 35_000 }).catch(() => {});
          let fromStore = await extractProductCards(page);
          if (fromStore.length === 0) {
            fromStore = await extractProductCardsStoreFallback(page);
          }
          if (fromStore.length > 0) {
            return ok(fromStore);
          }
        }

        let targetUrl = page.url();

        if (needsSellerSearchResolution(targetUrl)) {
          await page.waitForSelector('a[href*="sch/i.html"]', { timeout: 25_000 }).catch(() => {});
          let resolved = await resolveSellerSearchUrlFromDom(page);
          if (!resolved) {
            resolved = buildFallbackSellerSearchUrl(storeUrl);
          }
          if (resolved) {
            targetUrl = applySellerSearchDefaults(resolved);
            await page.goto(targetUrl, {
              waitUntil: "load",
              timeout: this.config.navigationTimeoutMs,
            });
          }
        } else {
          const withDefaults = applySellerSearchDefaults(targetUrl);
          if (withDefaults !== targetUrl) {
            await page.goto(withDefaults, {
              waitUntil: "load",
              timeout: this.config.navigationTimeoutMs,
            });
          }
        }

        await page.waitForLoadState("load").catch(() => {});
        await page.waitForSelector(".s-item, a[href*='/itm/']", { timeout: 25_000 }).catch(() => {});
        let rows = await extractProductCards(page);
        if (rows.length === 0) {
          rows = await extractProductCardsStoreFallback(page);
        }

        if (rows.length === 0) {
          await page.goto(storeLanding, {
            waitUntil: "load",
            timeout: this.config.navigationTimeoutMs,
          });
          await page.waitForLoadState("load").catch(() => {});
          await page.evaluate(() => window.scrollTo(0, Math.min(2_000, document.body.scrollHeight)));
          await new Promise((r) => setTimeout(r, 1_200));
          await page.waitForSelector('a[href*="/itm/"]', { timeout: 25_000 }).catch(() => {});
          rows = await extractProductCardsStoreFallback(page);
          if (rows.length === 0) {
            rows = await extractProductCards(page);
          }
        }

        return ok(rows);
      },
      opts?.byteBudget,
    );
  }

  async searchProductListing(
    title: string,
    opts?: EbayScraperRunOptions,
  ): Promise<Result<ExternalListing | undefined, ScraperError>> {
    const url = buildSearchUrl(title);
    return this.runPage(
      "ebay_search_product",
      url,
      async (page) => {
        const listing = await extractSearchListing(page);
        return ok(listing);
      },
      opts?.byteBudget,
    );
  }

  private async runPage<T>(
    operation: string,
    url: string,
    work: (page: Page) => Promise<Result<T, ScraperError>>,
    byteBudget?: ByteBudget,
  ): Promise<Result<T, ScraperError>> {
    return withScraperRetry(this.config, this.pool, this.log, operation, (ctx: AttemptContext) =>
      this.executeAttempt(ctx, url, work, byteBudget),
    );
  }

  private async executeAttempt<T>(
    ctx: AttemptContext,
    url: string,
    work: (page: Page) => Promise<Result<T, ScraperError>>,
    byteBudget?: ByteBudget,
  ): Promise<Result<T, ScraperError>> {
    const browser = await chromium.launch({ headless: this.config.headless });
    try {
      const ua = pickRandomUserAgent(this.config.userAgents);
      const context = await newStealthContext(browser, ctx.proxy, ua);
      const page = await context.newPage();
      if (byteBudget) {
        attachPageByteTracking(page, byteBudget);
      }
      await page.goto(url, {
        waitUntil: "domcontentloaded",
        timeout: this.config.navigationTimeoutMs,
      });
      return await work(page);
    } catch (cause) {
      if (byteBudget && byteBudget.usedBytes >= byteBudget.limitBytes) {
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
          ErrorCodes.EBAY_SCRAPER_FAILED,
          "EBAY_SCRAPER_FAILED: navigation or parse failure",
          cause,
        ),
      );
    } finally {
      await browser.close();
    }
  }
}
