import { createScrapingConfig, loadEnv, parseProxyList } from "@repo/config";
import { createByteBudget, EbayScraper, RotatingProxyPool, SellerHttpWorker } from "@repo/scrapers";
import { normalizeProductTitle } from "@repo/utils";
import { Platform } from "@repo/db";
import { randomUUID } from "node:crypto";
import type { AppQueues } from "../../queue/queues.js";
import { enqueueMatchProductBulk, enqueueOnboardSeller } from "../../queue/queues.js";
import type { AppLogger } from "../../lib/logger.js";
import type { ProductRepository } from "../product/product.repository.js";
import type { SellerRepository } from "../seller/seller.repository.js";

function safeProxyServer(proxy: { server: string }): string | null {
  try {
    const raw = proxy.server.includes("://") ? proxy.server : `http://${proxy.server}`;
    const u = new URL(raw);
    return `${u.hostname}${u.port ? `:${u.port}` : ""}`;
  } catch {
    return null;
  }
}

type SellerScrapeRun = {
  result: {
    seller: {
      username: string;
      total_listings: number;
      items_sold: number;
      feedback: number | null;
    };
    products: Array<{
      title: string;
      url: string;
      sold_count: number;
    }>;
  };
  stats: {
    usedBytes: number;
    blockedResponses: number;
  };
};

export class ScraperService {
  constructor(
    private readonly sellers: SellerRepository,
    private readonly products: ProductRepository,
    private readonly queues: AppQueues,
    private readonly log: AppLogger,
  ) {}

  private async fallbackSellerViaBrowser(input: {
    sellerId: string;
    traceId?: string;
    profileUrl: string;
    scraping: ReturnType<typeof createScrapingConfig>;
    pool: RotatingProxyPool;
    budgetBytes: number;
  }): Promise<SellerScrapeRun | null> {
    const byteBudget = createByteBudget(Math.max(0, input.budgetBytes));
    const ebay = new EbayScraper(input.scraping, input.pool, this.log);

    this.log.info(
      {
        sellerId: input.sellerId,
        traceId: input.traceId,
        budgetBytes: input.budgetBytes,
      },
      "seller_browser_fallback_started",
    );

    const [storefront, products] = await Promise.all([
      ebay.getSellerStorefront(input.profileUrl, { byteBudget }),
      ebay.getSellerProducts(input.profileUrl, { byteBudget }),
    ]);

    if (!storefront.ok && !products.ok) {
      this.log.warn(
        {
          sellerId: input.sellerId,
          traceId: input.traceId,
          storefrontErr: storefront.error,
          productsErr: products.error,
        },
        "seller_browser_fallback_failed",
      );
      return null;
    }

    const snap = storefront.ok
      ? storefront.value
      : { activeListings: 0, itemsSold: 0, ratingPercent: 0, displayName: "" };
    const rows = products.ok ? products.value : [];

    this.log.info(
      {
        sellerId: input.sellerId,
        traceId: input.traceId,
        productsFound: rows.length,
        totalListings: snap.activeListings,
        itemsSold: snap.itemsSold,
        usedBytes: byteBudget.usedBytes,
      },
      "seller_browser_fallback_completed",
    );

    return {
      result: {
        seller: {
          username: "",
          total_listings: snap.activeListings,
          items_sold: snap.itemsSold,
          feedback: snap.ratingPercent || null,
        },
        products: rows.map((row, index) => ({
          title: row.title,
          url: `${input.profileUrl}#browser-${index}`,
          sold_count: row.salesCount,
        })),
      },
      stats: {
        usedBytes: byteBudget.usedBytes,
        blockedResponses: 0,
      },
    };
  }

  async discoverSellers(query: string): Promise<{ created: number }> {
    const env = loadEnv();
    const scraping = createScrapingConfig(env);
    const pool = new RotatingProxyPool(parseProxyList(process.env.PROXY_LIST).proxies);
    const ebay = new EbayScraper(scraping, pool, this.log);

    const result = await ebay.discoverSellers(query);
    if (!result.ok) {
      this.log.error({ err: result.error }, "discover_sellers_failed");
      return { created: 0 };
    }

    let created = 0;
    for (const row of result.value) {
      if (row.platform !== "ebay") {
        continue;
      }
      await this.sellers.upsertByPlatformProfile({
        name: row.name,
        platform: Platform.EBAY,
        profileUrl: row.profileUrl,
        totalListings: row.totalListings,
        estimatedSales: row.estimatedSales ?? null,
      });
      created += 1;
    }

    return { created };
  }

  async syncSellerProducts(sellerId: string): Promise<{ upserted: number }> {
    const seller = await this.sellers.findById(sellerId);
    if (!seller) {
      return { upserted: 0 };
    }

    const env = loadEnv();
    const scraping = createScrapingConfig(env);
    const cap = scraping.maxProxyBytesPerSellerPhase1;
    if (seller.proxyBytesUsed >= cap) {
      this.log.warn({ sellerId, used: seller.proxyBytesUsed, cap }, "sync_seller_skipped_proxy_cap");
      return { upserted: 0 };
    }

    const { proxies } = parseProxyList(process.env.PROXY_LIST);
    const pool = new RotatingProxyPool(proxies);

    const http = new SellerHttpWorker();
    try {
      const proxy = pool.next();
      if (!proxy) {
        this.log.error({ sellerId }, "sync_seller_products_failed_no_proxy");
        return { upserted: 0 };
      }
      this.log.info(
        { sellerId, proxyMode: "proxy", proxyServer: safeProxyServer(proxy) },
        "sync_seller_products_proxy",
      );

      const budgetMb = Math.max(1, Math.floor((cap - seller.proxyBytesUsed) / (1024 * 1024)));
      let run = await http.runWithStats({
        seller_profile_url: seller.profileUrl,
        proxy,
        bandwidth_limit_mb: budgetMb,
        maxPages: 2,
        maxProducts: 20,
        soldOnly: true,
        productConcurrency: 5,
        timeoutMs: 8_000,
        userAgent: "Mozilla/5.0",
      });
      if (
        run.result.products.length === 0 &&
        (run.stats.blockedResponses > 0 || run.stats.usedBytes < 250_000) &&
        pool.size() > 1
      ) {
        const proxy2 = pool.next();
        if (proxy2) {
          this.log.info(
            {
              sellerId,
              proxyMode: "proxy",
              proxyServer: safeProxyServer(proxy2),
              blockedResponses: run.stats.blockedResponses,
            },
            "sync_seller_products_proxy_retry",
          );
          run = await http.runWithStats({
            seller_profile_url: seller.profileUrl,
            proxy: proxy2,
            bandwidth_limit_mb: budgetMb,
            maxPages: 2,
            maxProducts: 20,
            soldOnly: true,
            productConcurrency: 5,
            timeoutMs: 8_000,
            userAgent: "Mozilla/5.0",
          });
        }
      }
      if (run.result.products.length === 0) {
        this.log.warn(
          {
            sellerId,
            blockedResponses: run.stats.blockedResponses,
            usedBytes: run.stats.usedBytes,
          },
          "sync_seller_products_http_empty_fallback_browser",
        );
        const fallback = await this.fallbackSellerViaBrowser({
          sellerId,
          profileUrl: seller.profileUrl,
          scraping,
          pool,
          budgetBytes: Math.max(0, cap - seller.proxyBytesUsed - run.stats.usedBytes),
        });
        if (fallback) {
          run = fallback;
        }
      }
      await this.sellers.incrementProxyBytes(sellerId, run.stats.usedBytes);

      const candidates = run.result.products
        .map((row) => ({ row, normalizedTitle: normalizeProductTitle(row.title) }))
        .filter((c): c is typeof c & { normalizedTitle: string } => Boolean(c.normalizedTitle));

      const products = await Promise.all(
        candidates.map((c) =>
          this.products.upsertBySellerNormalized({
            sellerId,
            title: c.row.title,
            normalizedTitle: c.normalizedTitle,
            image: undefined,
            price: 0,
            salesCount: c.row.sold_count,
          }),
        ),
      );

      await enqueueMatchProductBulk(
        this.queues,
        products.map((p) => ({ productId: p.id, traceId: randomUUID() })),
      );

      return { upserted: products.length };
    } finally {
      await http.close();
    }
  }

  async enqueueSellerOnboard(sellerId: string): Promise<{ traceId: string }> {
    const traceId = randomUUID();
    await enqueueOnboardSeller(this.queues, { sellerId, traceId });
    return { traceId };
  }

  /**
   * Fetches seller listings, keeps top-N by sales count, persists products and enqueues match jobs.
   */
  async runSellerOnboard(sellerId: string, traceId: string): Promise<{ upserted: number }> {
    const seller = await this.sellers.findById(sellerId);
    if (!seller) {
      this.log.warn({ traceId, sellerId }, "onboard_seller_not_found");
      return { upserted: 0 };
    }

    const env = loadEnv();
    const scraping = createScrapingConfig(env);
    const cap = scraping.maxProxyBytesPerSellerPhase1;
    if (seller.proxyBytesUsed >= cap) {
      this.log.warn(
        { traceId, sellerId, used: seller.proxyBytesUsed, cap },
        "onboard_skipped_proxy_cap",
      );
      return { upserted: 0 };
    }

    const { proxies } = parseProxyList(process.env.PROXY_LIST);
    const pool = new RotatingProxyPool(proxies);
    const proxy = pool.next();
    if (!proxy) {
      this.log.error({ sellerId, traceId }, "onboard_fetch_listings_failed_no_proxy");
      return { upserted: 0 };
    }
    {
      this.log.info(
        { traceId, sellerId, proxyMode: "proxy", proxyServer: safeProxyServer(proxy) },
        "onboard_http_proxy_selected",
      );
    }

    const http = new SellerHttpWorker();
    try {
      const budgetMb = Math.max(1, Math.floor((cap - seller.proxyBytesUsed) / (1024 * 1024)));
      const debugLog = (step: string, data: Record<string, unknown>) => {
        this.log.info({ traceId, sellerId, step, ...data }, "onboard_debug");
      };
      let run = await http.runWithStats({
        seller_profile_url: seller.profileUrl,
        proxy,
        bandwidth_limit_mb: budgetMb,
        maxPages: 2,
        maxProducts: 20,
        soldOnly: true,
        productConcurrency: 5,
        timeoutMs: 8_000,
        userAgent: "Mozilla/5.0",
        debugLog,
      });
      // If we barely used any bandwidth and got nothing, likely blocked/geo'd. Rotate proxy once.
      if (
        run.result.products.length === 0 &&
        (run.stats.blockedResponses > 0 || run.stats.usedBytes < 250_000) &&
        pool.size() > 1
      ) {
        const proxy2 = pool.next();
        if (proxy2) {
          this.log.info(
            {
              traceId,
              sellerId,
              proxyMode: "proxy",
              proxyServer: safeProxyServer(proxy2),
              blockedResponses: run.stats.blockedResponses,
            },
            "onboard_http_proxy_retry",
          );
          run = await http.runWithStats({
            seller_profile_url: seller.profileUrl,
            proxy: proxy2,
            bandwidth_limit_mb: budgetMb,
            maxPages: 2,
            maxProducts: 20,
            soldOnly: true,
            productConcurrency: 5,
            timeoutMs: 8_000,
            userAgent: "Mozilla/5.0",
            debugLog,
          });
        }
      }
      if (run.result.products.length === 0) {
        this.log.warn(
          {
            traceId,
            sellerId,
            blockedResponses: run.stats.blockedResponses,
            usedBytes: run.stats.usedBytes,
          },
          "onboard_http_empty_fallback_browser",
        );
        const fallback = await this.fallbackSellerViaBrowser({
          sellerId,
          traceId,
          profileUrl: seller.profileUrl,
          scraping,
          pool,
          budgetBytes: Math.max(0, cap - seller.proxyBytesUsed - run.stats.usedBytes),
        });
        if (fallback) {
          run = fallback;
        }
      }
      await this.sellers.incrementProxyBytes(sellerId, run.stats.usedBytes);

      this.log.info(
        {
          traceId,
          sellerId,
          profileUrl: seller.profileUrl,
          resolvedSellerUsername: run.result.seller.username,
          totalListings: run.result.seller.total_listings,
          itemsSold: run.result.seller.items_sold,
          feedback: run.result.seller.feedback,
          productsFound: run.result.products.length,
          usedBytes: run.stats.usedBytes,
        },
        "onboard_http_seller_scraped",
      );

      // Persist best-effort seller listing count and sold count.
      const newTotalListings = run.result.seller.total_listings || seller.totalListings;
      const newEstimatedSales = run.result.seller.items_sold || seller.estimatedSales;
      if (newTotalListings > 0 || newEstimatedSales) {
        await this.sellers.upsertByPlatformProfile({
          name: seller.name,
          platform: Platform.EBAY,
          profileUrl: seller.profileUrl,
          totalListings: newTotalListings,
          estimatedSales: newEstimatedSales,
        });
      }

      const sorted = [...run.result.products].sort((a, b) => b.sold_count - a.sold_count);
      const top = sorted.slice(0, scraping.sellerOnboardTopN);

      const candidates = top
        .map((row) => ({ row, normalizedTitle: normalizeProductTitle(row.title) }))
        .filter((c): c is typeof c & { normalizedTitle: string } => Boolean(c.normalizedTitle));

      const products = await Promise.all(
        candidates.map((c) =>
          this.products.upsertBySellerNormalized({
            sellerId,
            title: c.row.title,
            normalizedTitle: c.normalizedTitle,
            image: undefined,
            price: 0,
            salesCount: c.row.sold_count,
          }),
        ),
      );

      await enqueueMatchProductBulk(
        this.queues,
        products.map((p) => ({ productId: p.id, traceId: randomUUID() })),
      );

      const upserted = products.length;
      this.log.info({ traceId, sellerId, upserted, topN: scraping.sellerOnboardTopN }, "onboard_seller_completed");
      return { upserted };
    } finally {
      await http.close();
    }
  }
}
