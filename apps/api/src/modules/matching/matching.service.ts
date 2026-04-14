import {
  createScrapingConfig,
  loadEnv,
  parseProxyList,
  type ScrapingConfig,
  type ProxyEntry,
} from "@repo/config";
import {
  AmazonScraper,
  createByteBudget,
  EbayScraper,
  RotatingProxyPool,
} from "@repo/scrapers";
import {
  bestFuzzyMatch,
  crossPlatformTitleScore,
  keywordOverlapScore,
  normalizeProductTitle,
} from "@repo/utils";
import { ListingPlatform } from "@repo/db";
import type { ProductRepository } from "../product/product.repository.js";
import type { MatchingRepository } from "./matching.repository.js";
import type { SellerRepository } from "../seller/seller.repository.js";
import type { AppLogger } from "../../lib/logger.js";

function scoreMatch(
  productTitle: string,
  candidateTitle: string,
  candidatePrice: number,
  sourcePrice: number,
  priceBand: number,
): number {
  const n1 = normalizeProductTitle(productTitle);
  const n2 = normalizeProductTitle(candidateTitle);
  const kw = keywordOverlapScore(n1, n2);
  const fuzzy = bestFuzzyMatch(n1, [{ id: "c", title: n2 }], 0.55);
  const fuzzyPart = fuzzy?.score ?? 0;
  const combined = kw * 0.55 + fuzzyPart * 0.45;
  const delta = Math.abs(candidatePrice - sourcePrice) / Math.max(sourcePrice, 0.01);
  const priceFactor = delta <= priceBand ? 1 : Math.max(0, 1 - (delta - priceBand));
  return Math.min(1, combined * priceFactor);
}

let _cachedConfig: ScrapingConfig | null = null;
let _cachedProxies: ProxyEntry[] | null = null;

function getScrapingConfig(): ScrapingConfig {
  if (!_cachedConfig) _cachedConfig = createScrapingConfig(loadEnv());
  return _cachedConfig;
}

function getProxies(): ProxyEntry[] {
  if (!_cachedProxies) _cachedProxies = parseProxyList(process.env.PROXY_LIST).proxies;
  return _cachedProxies;
}

export class MatchingService {
  constructor(
    private readonly products: ProductRepository,
    private readonly listings: MatchingRepository,
    private readonly sellers: SellerRepository,
    private readonly log: AppLogger,
  ) {}

  async matchProduct(productId: string, traceId: string): Promise<void> {
    const scraping = getScrapingConfig();
    const pool = new RotatingProxyPool(getProxies());

    const product = await this.products.findById(productId);
    if (!product) {
      this.log.warn({ traceId, productId }, "match_skipped_missing_product");
      return;
    }
    if (!product.seller) {
      this.log.warn({ traceId, productId }, "match_skipped_missing_seller");
      return;
    }

    const seller = product.seller;
    const cap = scraping.maxProxyBytesPerSellerPhase1;
    if (seller.proxyBytesUsed >= cap) {
      this.log.warn(
        { traceId, productId, sellerId: seller.id, used: seller.proxyBytesUsed, cap },
        "match_skipped_proxy_cap",
      );
      return;
    }

    const remainingBudget = cap - seller.proxyBytesUsed;
    const claimed = await this.sellers.claimProxyBudget(seller.id, remainingBudget, cap);
    if (claimed === 0) {
      this.log.warn({ traceId, productId, sellerId: seller.id }, "match_skipped_budget_contention");
      return;
    }

    const budget = createByteBudget(claimed);
    const amazon = new AmazonScraper(scraping, pool, this.log);
    const ebay = new EbayScraper(scraping, pool, this.log);

    const [amz, eb] = await Promise.all([
      amazon.findListingByKeywords(product.normalizedTitle, { byteBudget: budget }),
      ebay.searchProductListing(product.title, { byteBudget: budget }),
    ]);

    const unused = claimed - budget.usedBytes;
    if (unused > 0) {
      await this.sellers.releaseProxyBytes(seller.id, unused);
    }

    const sourcePrice = Number(product.price.toString());
    const minSrc = scraping.minSourceListingScore;
    const minCross = scraping.minCrossPlatformListingScore;

    let scoreAmz = 0;
    let scoreEb = 0;
    let candAmz = amz.ok ? amz.value : undefined;
    let candEb = eb.ok ? eb.value : undefined;

    if (candAmz) {
      scoreAmz = scoreMatch(product.title, candAmz.title, candAmz.price, sourcePrice, scraping.matchPriceBandPercent);
    }
    if (candEb) {
      scoreEb = scoreMatch(product.title, candEb.title, candEb.price, sourcePrice, scraping.matchPriceBandPercent);
    }

    let saveAmz = Boolean(candAmz && scoreAmz >= minSrc);
    let saveEb = Boolean(candEb && scoreEb >= minSrc);

    if (saveAmz && saveEb && candAmz && candEb) {
      const cross = crossPlatformTitleScore(candAmz.title, candEb.title);
      if (cross < minCross) {
        this.log.warn(
          {
            traceId,
            productId,
            code: "MATCH_CROSS_PLATFORM_MISMATCH",
            cross,
            minCross,
            amazonTitle: candAmz.title,
            ebayTitle: candEb.title,
          },
          "Amazon and eBay hits describe different SKUs; skipping both listings for this product",
        );
        saveAmz = false;
        saveEb = false;
      }
    }

    const upserts: Promise<unknown>[] = [];

    if (saveAmz && candAmz) {
      upserts.push(
        this.listings.upsertListing({
          productId,
          platform: ListingPlatform.AMAZON,
          url: candAmz.url,
          price: candAmz.price,
          matchScore: scoreAmz,
        }),
      );
    } else if (candAmz) {
      this.log.warn(
        { traceId, productId, scoreAmz, minSrc, code: "AMAZON_LISTING_BELOW_THRESHOLD" },
        "amazon_match_rejected_low_confidence",
      );
    } else if (!amz.ok) {
      this.log.warn({ traceId, productId, err: amz.error }, "amazon_match_failed");
    }

    if (saveEb && candEb) {
      upserts.push(
        this.listings.upsertListing({
          productId,
          platform: ListingPlatform.EBAY,
          url: candEb.url,
          price: candEb.price,
          salesCount: candEb.salesCount ?? null,
          matchScore: scoreEb,
        }),
      );
    } else if (candEb) {
      this.log.warn(
        { traceId, productId, scoreEb, minSrc, code: "EBAY_LISTING_BELOW_THRESHOLD" },
        "ebay_match_rejected_low_confidence",
      );
    } else if (!eb.ok) {
      this.log.warn({ traceId, productId, err: eb.error }, "ebay_match_failed");
    }

    await Promise.all(upserts);
  }

  async fetchAmazonOnly(productId: string, traceId: string): Promise<void> {
    const scraping = getScrapingConfig();
    const pool = new RotatingProxyPool(getProxies());
    const product = await this.products.findById(productId);
    if (!product?.seller) {
      return;
    }
    const seller = product.seller;
    const cap = scraping.maxProxyBytesPerSellerPhase1;
    if (seller.proxyBytesUsed >= cap) {
      this.log.warn(
        { traceId, productId, sellerId: seller.id, used: seller.proxyBytesUsed, cap },
        "fetch_amazon_skipped_proxy_cap",
      );
      return;
    }

    const remainingBudget = cap - seller.proxyBytesUsed;
    const claimed = await this.sellers.claimProxyBudget(seller.id, remainingBudget, cap);
    if (claimed === 0) return;

    const budget = createByteBudget(claimed);
    const amazon = new AmazonScraper(scraping, pool, this.log);
    const amz = await amazon.findListingByKeywords(product.normalizedTitle, { byteBudget: budget });
    const unused = claimed - budget.usedBytes;
    if (unused > 0) await this.sellers.releaseProxyBytes(seller.id, unused);

    if (!amz.ok || !amz.value) {
      this.log.warn({ traceId, productId, err: amz.ok ? undefined : amz.error }, "amazon_only_failed");
      return;
    }
    const sourcePrice = Number(product.price.toString());
    const v = amz.value;
    const score = scoreMatch(product.title, v.title, v.price, sourcePrice, scraping.matchPriceBandPercent);
    if (score < scraping.minSourceListingScore) {
      this.log.warn({ traceId, productId, score, code: "AMAZON_LISTING_BELOW_THRESHOLD" }, "amazon_only_rejected");
      return;
    }
    await this.listings.upsertListing({
      productId,
      platform: ListingPlatform.AMAZON,
      url: v.url,
      price: v.price,
      matchScore: score,
    });
  }

  async fetchEbayOnly(productId: string, traceId: string): Promise<void> {
    const scraping = getScrapingConfig();
    const pool = new RotatingProxyPool(getProxies());
    const product = await this.products.findById(productId);
    if (!product?.seller) {
      return;
    }
    const seller = product.seller;
    const cap = scraping.maxProxyBytesPerSellerPhase1;
    if (seller.proxyBytesUsed >= cap) {
      this.log.warn(
        { traceId, productId, sellerId: seller.id, used: seller.proxyBytesUsed, cap },
        "fetch_ebay_skipped_proxy_cap",
      );
      return;
    }

    const remainingBudget = cap - seller.proxyBytesUsed;
    const claimed = await this.sellers.claimProxyBudget(seller.id, remainingBudget, cap);
    if (claimed === 0) return;

    const budget = createByteBudget(claimed);
    const ebay = new EbayScraper(scraping, pool, this.log);
    const eb = await ebay.searchProductListing(product.title, { byteBudget: budget });
    const unused = claimed - budget.usedBytes;
    if (unused > 0) await this.sellers.releaseProxyBytes(seller.id, unused);

    if (!eb.ok || !eb.value) {
      this.log.warn({ traceId, productId, err: eb.ok ? undefined : eb.error }, "ebay_only_failed");
      return;
    }
    const sourcePrice = Number(product.price.toString());
    const v = eb.value;
    const score = scoreMatch(product.title, v.title, v.price, sourcePrice, scraping.matchPriceBandPercent);
    if (score < scraping.minSourceListingScore) {
      this.log.warn({ traceId, productId, score, code: "EBAY_LISTING_BELOW_THRESHOLD" }, "ebay_only_rejected");
      return;
    }
    await this.listings.upsertListing({
      productId,
      platform: ListingPlatform.EBAY,
      url: v.url,
      price: v.price,
      salesCount: v.salesCount ?? null,
      matchScore: score,
    });
  }
}
