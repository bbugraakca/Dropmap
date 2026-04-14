import { ProxyAgent, fetch as undiciFetch, type Dispatcher, type Response as UndiciResponse } from "undici";
import type { ProxyEntry } from "@repo/config";

type CacheEntry = {
  expiresAtMs: number;
  body: string;
  byteSize: number;
};

export type SellerHttpWorkerDebugLog = (step: string, data: Record<string, unknown>) => void;

export type SellerHttpWorkerOptions = {
  /** Preferred: the seller username (`_ssn`). If not provided, `seller_profile_url` will be resolved once via HTTP. */
  seller_username?: string;
  /** Optional: store/profile URL like https://www.ebay.com/str/btntrade. Used to resolve the real `_ssn`. */
  seller_profile_url?: string;
  proxy: ProxyEntry;
  /** Total proxy egress budget in MB. Defaults to 50. */
  bandwidth_limit_mb?: number;
  /** Max listing pages to fetch (recommended 5–8). Defaults to 8. */
  maxPages?: number;
  /** Max product detail pages to fetch. Defaults to 30. */
  maxProducts?: number;
  /** TTL for listing HTML, ms. Defaults to 7 minutes. */
  listingTtlMs?: number;
  /** TTL for product HTML, ms. Defaults to 10 minutes. */
  productTtlMs?: number;
  /** Stop fetching product pages when remaining bytes < this threshold. Defaults to 180KB. */
  minBytesForProductFetch?: number;
  /** Prefer larger page size to reduce pagination. Defaults to 200. */
  itemsPerPage?: number;
  /** User-Agent header. Defaults to a generic Mozilla UA. */
  userAgent?: string;
  /** Request timeout; fail fast. Defaults to 10 seconds. */
  timeoutMs?: number;
  /** Max concurrent product detail fetches. Defaults to 3. */
  productConcurrency?: number;
  /**
   * If true, use eBay sold/completed filters to preferentially discover high-signal items.
   * Defaults to true.
   */
  soldOnly?: boolean;
  /** Optional debug logger for step-by-step visibility. */
  debugLog?: SellerHttpWorkerDebugLog;
};

export type SellerHttpWorkerResult = {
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

type Budget = {
  limitBytes: number;
  usedBytes: number;
};

export type SellerHttpWorkerRunStats = {
  usedBytes: number;
  blockedResponses: number;
};

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function randomBetween(min: number, max: number): number {
  return Math.floor(min + Math.random() * Math.max(0, max - min));
}

function createBudget(limitBytes: number): Budget {
  return { limitBytes, usedBytes: 0 };
}

function remainingBytes(b: Budget): number {
  return Math.max(0, b.limitBytes - b.usedBytes);
}

function decodeHtmlEntities(s: string): string {
  return s
    .replaceAll("&amp;", "&")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&nbsp;", " ");
}

function stripTagsToText(html: string): string {
  const withoutScripts = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ");
  return decodeHtmlEntities(withoutScripts.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim());
}

function itemIdFromUrl(u: string): string | null {
  return u.match(/\/itm\/(\d+)/)?.[1] ?? null;
}

function canonicalItemUrlFromId(id: string): string {
  return `https://www.ebay.com/itm/${id}`;
}

function applySellerSearchDefaults(url: string, ipg: number, soldOnly: boolean): string {
  const u = new URL(url);
  if (!u.searchParams.has("_ipg")) {
    u.searchParams.set("_ipg", String(ipg));
  }
  u.searchParams.set("LH_All", "1");
  if (soldOnly) {
    u.searchParams.set("LH_Complete", "1");
    u.searchParams.set("LH_Sold", "1");
  } else {
    u.searchParams.delete("LH_Complete");
    u.searchParams.delete("LH_Sold");
  }
  // Bias toward US ship-to to avoid geo-specific empty result sets on some proxies.
  if (!u.searchParams.has("_stpos")) {
    u.searchParams.set("_stpos", "10001");
  }
  if (!u.searchParams.has("rt")) {
    u.searchParams.set("rt", "nc");
  }
  return u.toString();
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

function buildProxyDispatcher(proxy: ProxyEntry): Dispatcher {
  const base = proxy.server.startsWith("http") ? proxy.server : `http://${proxy.server}`;
  const u = new URL(base);
  if (proxy.username) u.username = proxy.username;
  if (proxy.password) u.password = proxy.password;
  return new ProxyAgent(u.toString());
}

function extractSellerUsernameFromHtml(html: string): string | null {
  // Try to find an embedded seller search URL.
  const m =
    html.match(/href="([^"]*sch\/i\.html[^"]*(?:_ssn|_sid)=[^"]+)"/i) ??
    html.match(/(sch\/i\.html\?[^"'\\s>]*(?:_ssn|_sid)=[^"'\\s>,}]+)/i);
  if (m) {
    const raw = decodeHtmlEntities(m[1] ?? m[0] ?? "");
    const ssn = raw.match(/[?&]_(?:ssn|sid)=([^&"'>\s]+)/i)?.[1];
    if (ssn) return decodeURIComponent(ssn);
  }
  // Or a raw _ssn= param in JSON blobs.
  const ssn2 = html.match(/[?&]_ssn=([a-z0-9._-]{2,64})/i)?.[1] ?? null;
  return ssn2;
}

function withTimeout<T>(ms: number, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  const t = setTimeout(() => controller.abort(), ms);
  return work(controller.signal).finally(() => clearTimeout(t));
}

async function readResponseTextWithBudget(
  res: UndiciResponse,
  budget: Budget,
  hardLimitBytes: number,
): Promise<{ ok: true; body: string; byteSize: number } | { ok: false; reason: "budget" | "http" }> {
  if (!res.ok) {
    return { ok: false, reason: "http" };
  }

  const len = res.headers.get("content-length");
  if (len) {
    const predicted = Number.parseInt(len, 10);
    if (Number.isFinite(predicted) && predicted > 0) {
      if (predicted > hardLimitBytes || predicted > remainingBytes(budget)) {
        return { ok: false, reason: "budget" };
      }
    }
  }

  if (!res.body) {
    const txt = await res.text();
    const byteSize = Buffer.byteLength(txt, "utf8");
    if (byteSize > hardLimitBytes || byteSize > remainingBytes(budget)) {
      return { ok: false, reason: "budget" };
    }
    budget.usedBytes += byteSize;
    return { ok: true, body: txt, byteSize };
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > hardLimitBytes || total > remainingBytes(budget)) {
        try {
          await reader.cancel();
        } catch {
          // ignore
        }
        return { ok: false, reason: "budget" };
      }
      chunks.push(value);
    }
  }

  const buf = Buffer.concat(chunks.map((c) => Buffer.from(c)));
  const body = buf.toString("utf8");
  budget.usedBytes += total;
  return { ok: true, body, byteSize: total };
}

function isCaptchaResponse(responseUrl: string): boolean {
  return /captcha|blocked|verify/i.test(responseUrl);
}

function isCaptchaBody(html: string): boolean {
  const sample = html.slice(0, 8_000);
  return /splashui\/captcha|captcha.*challenge|g-recaptcha|hcaptcha|checking your browser before you access ebay|your browser will redirect to your requested content shortly|pardon our interruption|reference id:|enable javascript and cookies to continue/i.test(
    sample,
  );
}

function extractTotalListings(html: string, text: string): number {
  let best = 0;
  const consider = (raw: string | undefined): void => {
    if (!raw) return;
    const v = Number.parseInt(raw.replace(/,/g, ""), 10);
    if (!Number.isNaN(v) && v > best && v < 100_000_000) {
      best = v;
    }
  };

  // Some eBay pages embed counts in JSON blobs even when visible text is misleading (e.g. "0 results").
  const jsonish: RegExp[] = [
    /"totalResults"\s*:\s*"?([\d,]+)"?/i,
    /"totalResultCount"\s*:\s*"?([\d,]+)"?/i,
    /"resultCount"\s*:\s*"?([\d,]+)"?/i,
    /"totalEntries"\s*:\s*"?([\d,]+)"?/i,
    /"total"\s*:\s*"?([\d,]+)"?\s*,\s*"unit"\s*:\s*"items?"/i,
    /"activeListings"\s*:\s*"?([\d,]+)"?/i,
    /"listingCount"\s*:\s*"?([\d,]+)"?/i,
    /"itemCount"\s*:\s*"?([\d,]+)"?/i,
    /"itemsCount"\s*:\s*"?([\d,]+)"?/i,
  ];
  for (const re of jsonish) {
    const m = html.match(re) ?? text.match(re);
    consider(m?.[1]);
  }

  const patterns: RegExp[] = [
    /Search all ([\d,]+)\s+items/i,
    /Shop all ([\d,]+)/i,
    /([\d,]+)\s+results?\b/i,
    /\bof\s+([\d,]+)\s+results/i,
    /([\d,]+)\s+items?\s+for\s+sale/i,
    /([\d,]+)\s+listings?\b/i,
  ];
  for (const re of patterns) {
    const m = text.match(re) ?? html.match(re);
    consider(m?.[1]);
  }

  // Store pages often keep the count only in attributes (placeholder / aria-label), which won't
  // survive a tag-strip-to-text pass.
  const attrPatterns: RegExp[] = [
    /placeholder="[^"]*Search all ([\d,]+)\s+items/i,
    /aria-label="[^"]*Search all ([\d,]+)\s+items/i,
    /placeholder='[^']*Search all ([\d,]+)\s+items/i,
    /aria-label='[^']*Search all ([\d,]+)\s+items/i,
  ];
  for (const re of attrPatterns) {
    const m = html.match(re);
    consider(m?.[1]);
  }
  return best;
}

function extractSellerFeedback(html: string, text: string): number | null {
  // Best-effort: e.g. "12,345 feedback" or "12,345 Feedback"
  const m =
    text.match(/([\d,]+)\s+feedback\b/i) ??
    html.match(/"feedback"\s*:\s*"?([\d,]+)"?/i) ??
    html.match(/([\d,]+)\s+feedback\b/i);
  if (m?.[1]) {
    const v = Number.parseInt(String(m[1]).replace(/,/g, ""), 10);
    if (Number.isFinite(v)) return v;
  }
  // Sometimes only percent is visible: "93% positive feedback"
  const pct =
    text.match(/([\d.]+)\s*%\s*positive\s+feedback/i) ?? html.match(/([\d.]+)\s*%\s*positive\s+feedback/i);
  if (pct?.[1]) {
    const v = Number.parseFloat(pct[1]);
    if (Number.isFinite(v)) return v;
  }
  return null;
}

function extractItemsSold(html: string, text: string): number {
  let best = 0;
  const consider = (raw: string | undefined): void => {
    if (!raw) return;
    const v = Number.parseInt(raw.replace(/,/g, ""), 10);
    if (!Number.isNaN(v) && v > best && v < 100_000_000) best = v;
  };

  const textPatterns: RegExp[] = [
    /([\d,]+)\s+items?\s+sold/i,
    /([\d,]+)\s+sold\s+items/i,
  ];
  for (const re of textPatterns) {
    consider((text.match(re) ?? html.match(re))?.[1]);
  }

  const jsonPatterns: RegExp[] = [
    /"itemsSold"\s*:\s*"?([\d,]+)"?/i,
    /"soldCount"\s*:\s*"?([\d,]+)"?/i,
    /"quantitySold"\s*:\s*"?([\d,]+)"?/i,
  ];
  for (const re of jsonPatterns) {
    consider(html.match(re)?.[1]);
  }

  return best;
}

function buildSellerProfileUrl(username: string): string {
  return `https://www.ebay.com/usr/${encodeURIComponent(username)}`;
}

function extractItemUrlsFromListingHtml(html: string): Array<{ id: string; url: string }> {
  const out: Array<{ id: string; url: string }> = [];
  const seen = new Set<string>();
  // Support quoted or unquoted hrefs; only accept real numeric item IDs (>=8 digits).
  const re = /href\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    const raw = decodeHtmlEntities(m[1] ?? m[2] ?? m[3] ?? "");
    const id = raw.match(/\/itm\/(\d{8,})/)?.[1] ?? null;
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, url: canonicalItemUrlFromId(id) });
  }
  return out;
}

function extractListingCardSignals(
  html: string,
  id: string,
): { title: string | null; sold_count: number | null } {
  // Best-effort: look around the first occurrence of this item id.
  const idx = html.indexOf(`/itm/${id}`);
  if (idx < 0) return { title: null, sold_count: null };
  const start = Math.max(0, idx - 1200);
  const end = Math.min(html.length, idx + 2200);
  const windowHtml = html.slice(start, end);

  const soldRaw = windowHtml.match(/([\d,]+)\s+sold/i)?.[1] ?? null;
  const sold_count = soldRaw ? Number.parseInt(soldRaw.replace(/,/g, ""), 10) || 0 : null;

  // Prefer anchor title="" or aria-label around the link.
  const titleAttr =
    windowHtml.match(/title="([^"]{4,220})"/i)?.[1] ??
    windowHtml.match(/aria-label="([^"]{4,220})"/i)?.[1] ??
    null;
  const title = titleAttr ? decodeHtmlEntities(titleAttr).replace(/\s+/g, " ").trim() : null;

  return { title: title && !/shop on ebay/i.test(title) ? title : null, sold_count };
}

function extractTitleFromProductHtml(html: string): string {
  const og = html.match(/property=["']og:title["'][^>]*content=["']([^"']+)["']/i)?.[1];
  if (og) return decodeHtmlEntities(og).trim().slice(0, 300);
  const h1 = html.match(/<h1[^>]*>([\s\S]{0,600}?)<\/h1>/i)?.[1];
  if (h1) {
    return stripTagsToText(h1).trim().slice(0, 300);
  }
  const title = html.match(/<title[^>]*>([\s\S]{0,300}?)<\/title>/i)?.[1];
  if (title) return stripTagsToText(title).trim().slice(0, 300);
  return "";
}

function extractSoldCountFromText(text: string): number {
  const m = text.match(/([\d,]+)\s+sold\b/i);
  if (!m?.[1]) return 0;
  return Number.parseInt(m[1].replace(/,/g, ""), 10) || 0;
}

function extractSoldCountFromHtml(html: string): number {
  // Many item pages embed sold signals in JSON or ARIA labels; search the raw HTML too.
  const m =
    html.match(/([\d,]+)\s+sold\b/i) ??
    html.match(/"sold"\s*:\s*"?([\d,]+)"?/i) ??
    html.match(/"quantitySold"\s*:\s*"?([\d,]+)"?/i);
  if (!m?.[1]) return 0;
  return Number.parseInt(String(m[1]).replace(/,/g, ""), 10) || 0;
}

export class SellerHttpWorker {
  private readonly cache = new Map<string, CacheEntry>();
  private stickyDispatcher: Dispatcher | null = null;
  private stickyProxyKey: string | null = null;

  async run(opts: SellerHttpWorkerOptions): Promise<SellerHttpWorkerResult> {
    return (await this.runWithStats(opts)).result;
  }

  async runWithStats(
    opts: SellerHttpWorkerOptions,
  ): Promise<{ result: SellerHttpWorkerResult; stats: SellerHttpWorkerRunStats }> {
    const budgetBytes = (opts.bandwidth_limit_mb ?? 50) * 1024 * 1024;
    const maxPages = opts.maxPages ?? 8;
    const maxProducts = Math.min(20, opts.maxProducts ?? 20);
    // Many listing URLs won't pass sold>=2; collect more candidates to still fill maxProducts.
    const maxCandidateUrls = Math.min(240, Math.max(60, maxProducts * 8));
    const listingTtlMs = opts.listingTtlMs ?? 7 * 60_000;
    const productTtlMs = opts.productTtlMs ?? 10 * 60_000;
    const minBytesForProductFetch = opts.minBytesForProductFetch ?? 180 * 1024;
    const itemsPerPage = opts.itemsPerPage ?? 200;
    const timeoutMs = opts.timeoutMs ?? 10_000;
    const productConcurrency = Math.max(3, Math.min(5, opts.productConcurrency ?? 5));
    const soldOnly = opts.soldOnly ?? true;

    const userAgent =
      opts.userAgent ??
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

    const budget = createBudget(budgetBytes);
    const dbg = opts.debugLog ?? (() => {});
    let blockedResponses = 0;

    let sellerUsername = (opts.seller_username ?? "").trim();
    const dispatcher = this.getStickyDispatcher(opts.proxy);

    const fetchHtml = async (url: string, ttlMs: number, hardLimitBytes: number): Promise<string | null> => {
      const now = Date.now();
      const cached = this.cache.get(url);
      if (cached && cached.expiresAtMs > now) {
        return cached.body;
      }
      if (hardLimitBytes > remainingBytes(budget)) {
        return null;
      }

      let captchaDetected = false;

      const doFetch = async (ms: number): Promise<string | null> => {
        let res: UndiciResponse;
        try {
          await sleep(randomBetween(500, 1500));
          res = await withTimeout(ms, (signal) =>
            undiciFetch(url, {
              dispatcher,
              redirect: "follow",
              signal,
              headers: {
                "user-agent": userAgent,
                "accept-language": "en-US,en;q=0.9",
                accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
                connection: "keep-alive",
              },
            }),
          );
        } catch {
          return null;
        }

        if (isCaptchaResponse(res.url)) {
          captchaDetected = true;
          blockedResponses += 1;
          dbg("fetch_captcha_url", { url, finalUrl: res.url });
          await sleep(randomBetween(5_000, 10_000));
          return null;
        }

        const read = await readResponseTextWithBudget(res, budget, hardLimitBytes);
        if (!read.ok) {
          dbg("fetch_read_fail", { url, reason: read.reason, status: res.status });
          return null;
        }

        if (isCaptchaBody(read.body)) {
          captchaDetected = true;
          blockedResponses += 1;
          dbg("fetch_captcha_body", { url, bodySnippet: read.body.slice(0, 300) });
          await sleep(randomBetween(5_000, 10_000));
          return null;
        }

        dbg("fetch_ok", { url, byteSize: read.byteSize, bodyStart: read.body.slice(0, 200) });
        this.cache.set(url, { expiresAtMs: now + ttlMs, body: read.body, byteSize: read.byteSize });
        return read.body;
      };

      const first = await doFetch(timeoutMs);
      if (first) return first;
      if (captchaDetected) return null;
      return doFetch(Math.min(15_000, timeoutMs + 5_000));
    };

    let profileHtml: string | null = null;
    let profileText: string | null = null;
    let profileTotalListings = 0;
    let profileFeedback: number | null = null;

    if (!sellerUsername && opts.seller_profile_url) {
      const profileUrl = opts.seller_profile_url.trim();

      // Extract username from URL path first -- avoids fetching the profile page which is
      // nearly always captcha-blocked over plain HTTP.
      try {
        const u = new URL(profileUrl.startsWith("http") ? profileUrl : `https://${profileUrl}`);
        const m = u.pathname.match(/\/(?:str|usr)\/([^/?#]+)/i);
        if (m?.[1]) sellerUsername = decodeURIComponent(m[1]);
      } catch {
        // ignore
      }

      // Only fetch the profile page if we couldn't extract a username from the URL.
      if (!sellerUsername) {
        profileHtml = await fetchHtml(profileUrl, listingTtlMs, Math.min(2_000_000, remainingBytes(budget)));
        if (profileHtml) {
          profileText = stripTagsToText(profileHtml);
          profileTotalListings = extractTotalListings(profileHtml, profileText);
          profileFeedback = extractSellerFeedback(profileHtml, profileText);
          sellerUsername = extractSellerUsernameFromHtml(profileHtml) ?? "";
        }
      }

      // If we got a slug from /str/, also check the /usr/ page since the real _ssn may differ.
      // eBay sometimes uses a different username for search than the store slug.
      if (sellerUsername && profileUrl.includes("/str/")) {
        const usrHtml = await fetchHtml(
          `https://www.ebay.com/usr/${encodeURIComponent(sellerUsername)}`,
          listingTtlMs,
          Math.min(1_500_000, remainingBytes(budget)),
        );
        if (usrHtml) {
          const realSsn = extractSellerUsernameFromHtml(usrHtml);
          if (realSsn && realSsn.toLowerCase() !== sellerUsername.toLowerCase()) {
            sellerUsername = realSsn;
          }
          const usrText = stripTagsToText(usrHtml);
          if (profileTotalListings === 0) profileTotalListings = extractTotalListings(usrHtml, usrText);
          if (profileFeedback === null) profileFeedback = extractSellerFeedback(usrHtml, usrText);
        }
      }
    }

    dbg("username_resolved", { sellerUsername, fromUrl: opts.seller_profile_url });

    if (!sellerUsername) {
      return {
        result: { seller: { username: "", total_listings: 0, items_sold: 0, feedback: null }, products: [] },
        stats: { usedBytes: budget.usedBytes, blockedResponses },
      };
    }

    const baseSellerSearch = `https://www.ebay.com/sch/i.html?_ssn=${encodeURIComponent(sellerUsername)}`;
    let sellerSearchUrlActive = applySellerSearchDefaults(baseSellerSearch, itemsPerPage, false);
    let sellerSearchUrlForProducts = applySellerSearchDefaults(baseSellerSearch, itemsPerPage, soldOnly);
    for (const key of ["sellerSearchUrlActive", "sellerSearchUrlForProducts"] as const) {
      const raw = key === "sellerSearchUrlActive" ? sellerSearchUrlActive : sellerSearchUrlForProducts;
      const u = new URL(raw);
      u.searchParams.delete("_pgn");
      if (key === "sellerSearchUrlActive") sellerSearchUrlActive = u.toString();
      else sellerSearchUrlForProducts = u.toString();
    }

    let totalListings = 0;
    let itemsSold = 0;
    let feedback: number | null = null;
    const candidateUrls: Array<{ id: string; url: string; rank: number }> = [];
    const seenIds = new Set<string>();
    let rank = 0;

    const directFromListing: Array<{ title: string; url: string; sold_count: number; rank: number; id: string }> = [];

    // First, fetch an "active listings" SRP page (no sold filters) to get a reliable total listing count.
    // Keeping soldOnly=true for product discovery is fine, but it can make total_listings misleadingly show 0.
    {
      const url = listingPageUrl(sellerSearchUrlActive, 1);
      const html = await fetchHtml(url, listingTtlMs, Math.min(2_500_000, remainingBytes(budget)));
      if (html) {
        const text = stripTagsToText(html);
        totalListings = extractTotalListings(html, text);
        feedback = extractSellerFeedback(html, text);
        itemsSold = extractItemsSold(html, text);
        dbg("active_srp", { url, htmlLen: html.length, totalListings, feedback, itemsSold, textSnippet: text.slice(0, 500) });
      } else {
        dbg("active_srp_null", { url });
      }
    }

    const processListingPage = (html: string, isFirstPage: boolean): void => {
      const text = stripTagsToText(html);
      if (isFirstPage) {
        if (totalListings === 0) totalListings = extractTotalListings(html, text);
        if (feedback === null) feedback = extractSellerFeedback(html, text);
        const sold = extractItemsSold(html, text);
        if (sold > itemsSold) itemsSold = sold;
      }

      const links = extractItemUrlsFromListingHtml(html);
      if (isFirstPage && totalListings === 0 && links.length > 0) {
        totalListings = links.length;
      }
      if (isFirstPage && totalListings === 0 && profileTotalListings > 0) {
        totalListings = profileTotalListings;
      }
      if (isFirstPage && feedback === null && profileFeedback !== null) {
        feedback = profileFeedback;
      }
      for (const l of links) {
        if (seenIds.has(l.id)) continue;
        seenIds.add(l.id);
        candidateUrls.push({ id: l.id, url: l.url, rank });

        const sig = extractListingCardSignals(html, l.id);
        if (sig.title && sig.sold_count !== null && sig.sold_count >= 1) {
          directFromListing.push({
            id: l.id,
            title: sig.title,
            url: l.url,
            sold_count: sig.sold_count,
            rank,
          });
        }

        rank += 1;
        if (candidateUrls.length >= maxCandidateUrls) break;
      }
    };

    // Fetch page 1 first (we need the total count before deciding how many more pages to fetch).
    {
      if (remainingBytes(budget) >= 64 * 1024) {
        const url = listingPageUrl(sellerSearchUrlForProducts, 1);
        const html = await fetchHtml(url, listingTtlMs, Math.min(3_500_000, remainingBytes(budget)));
        if (html) {
          dbg("sold_srp_p1", { url, htmlLen: html.length, textSnippet: stripTagsToText(html).slice(0, 500) });
          processListingPage(html, true);
          dbg("sold_srp_p1_parsed", { totalListings, itemsSold, feedback, candidates: candidateUrls.length, directProducts: directFromListing.length });

          // Fallback: if the search page is geo-throttled ("0 results"), try the seller profile once.
          if ((totalListings === 0 || feedback === null) && remainingBytes(budget) > 256 * 1024) {
            const pUrl = buildSellerProfileUrl(sellerUsername);
            const fetchedProfileHtml = await fetchHtml(
              pUrl,
              listingTtlMs,
              Math.min(1_800_000, remainingBytes(budget)),
            );
            if (fetchedProfileHtml) {
              const fetchedProfileText = stripTagsToText(fetchedProfileHtml);
              if (totalListings === 0) totalListings = extractTotalListings(fetchedProfileHtml, fetchedProfileText);
              if (feedback === null) feedback = extractSellerFeedback(fetchedProfileHtml, fetchedProfileText);
            }
          }
        }
      }
    }

    // Start with only page 2, then continue in small batches only if still needed.
    if (maxPages > 1 && candidateUrls.length < maxCandidateUrls && directFromListing.length < maxProducts && remainingBytes(budget) >= 64 * 1024) {
      const firstExtraUrl = listingPageUrl(sellerSearchUrlForProducts, 2);
      const firstExtraHtml = await fetchHtml(firstExtraUrl, listingTtlMs, Math.min(3_500_000, remainingBytes(budget)));
      if (firstExtraHtml) {
        processListingPage(firstExtraHtml, false);
      }
    }

    if (
      maxPages > 2 &&
      candidateUrls.length < maxCandidateUrls &&
      directFromListing.length < maxProducts &&
      remainingBytes(budget) >= 64 * 1024
    ) {
      const PAGE_BATCH_SIZE = 2;
      for (let batchStart = 3; batchStart <= maxPages; batchStart += PAGE_BATCH_SIZE) {
        if (candidateUrls.length >= maxCandidateUrls || directFromListing.length >= maxProducts) {
          break;
        }
        const batchEnd = Math.min(maxPages, batchStart + PAGE_BATCH_SIZE - 1);
        const fetches: Promise<{ page: number; html: string | null }>[] = [];
        for (let p = batchStart; p <= batchEnd; p += 1) {
          const url = listingPageUrl(sellerSearchUrlForProducts, p);
          fetches.push(
            fetchHtml(url, listingTtlMs, Math.min(3_500_000, remainingBytes(budget))).then((html) => ({ page: p, html })),
          );
        }
        const results = await Promise.all(fetches);
        results.sort((a, b) => a.page - b.page);
        for (const r of results) {
          if (!r.html) continue;
          processListingPage(r.html, false);
        }
        if (batchEnd < maxPages) {
          await sleep(randomBetween(2_000, 4_000));
        }
      }
    }

    const products: Array<{ title: string; url: string; sold_count: number; rank: number }> = [];
    const directIds = new Set(directFromListing.map((r) => r.id));

    // First, use listing-page signals (no product requests needed).
    for (const r of directFromListing) {
      products.push({ title: r.title, url: r.url, sold_count: r.sold_count, rank: r.rank });
      if (products.length >= maxProducts) break;
    }

    // If we still need more products, fetch individual product pages in parallel.
    // Only for candidates NOT already captured from listing cards.
    if (products.length < maxProducts) {
      const remainingCandidates: Array<{ url: string; rank: number }> = [];
      const fetchedProductUrls = new Set<string>();
      for (const c of candidateUrls) {
        if (products.length + remainingCandidates.length >= maxProducts) break;
        if (directIds.has(c.id) || fetchedProductUrls.has(c.url)) continue;
        fetchedProductUrls.add(c.url);
        remainingCandidates.push({ url: c.url, rank: c.rank });
      }

      for (let i = 0; i < remainingCandidates.length && products.length < maxProducts; i += productConcurrency) {
        if (remainingBytes(budget) < minBytesForProductFetch) break;
        const batch = remainingCandidates.slice(i, i + productConcurrency);
        const results = await Promise.all(
          batch.map(async (c) => {
            const html = await fetchHtml(c.url, productTtlMs, Math.min(2_000_000, remainingBytes(budget)));
            if (!html) return null;

            const text = stripTagsToText(html);
            const sold = Math.max(extractSoldCountFromText(text), extractSoldCountFromHtml(html));
            if (sold < 1) return null;

            const title = extractTitleFromProductHtml(html);
            if (!title) return null;

            return { title, url: c.url, sold_count: sold, rank: c.rank };
          }),
        );
        for (const result of results) {
          if (!result) continue;
          products.push(result);
          if (products.length >= maxProducts) break;
        }
        if (i + productConcurrency < remainingCandidates.length && products.length < maxProducts) {
          await sleep(randomBetween(2_000, 4_000));
        }
      }
    }
    dbg("products_collected", { fromListingCards: directFromListing.length, total: products.length });

    const byId = new Map<string, { title: string; url: string; sold_count: number; rank: number }>();
    for (const p of products) {
      const id = itemIdFromUrl(p.url);
      const k = id ?? p.url;
      const prev = byId.get(k);
      if (!prev || p.sold_count > prev.sold_count) {
        byId.set(k, p);
      }
    }

    const filtered = [...byId.values()];
    filtered.sort((a, b) => {
      if (b.sold_count !== a.sold_count) return b.sold_count - a.sold_count;
      return a.rank - b.rank;
    });

    return {
      result: {
        seller: { username: sellerUsername, total_listings: totalListings, items_sold: itemsSold, feedback },
        products: filtered.map((p) => ({ title: p.title, url: p.url, sold_count: p.sold_count })),
      },
      stats: { usedBytes: budget.usedBytes, blockedResponses },
    };
  }

  async close(): Promise<void> {
    if (this.stickyDispatcher) {
      await (this.stickyDispatcher as ProxyAgent).close();
      this.stickyDispatcher = null;
      this.stickyProxyKey = null;
    }
  }

  private getStickyDispatcher(proxy: ProxyEntry): Dispatcher {
    const key = `${proxy.server}|${proxy.username ?? ""}`;
    if (this.stickyDispatcher && this.stickyProxyKey === key) {
      return this.stickyDispatcher;
    }
    if (this.stickyDispatcher) {
      (this.stickyDispatcher as ProxyAgent).close().catch(() => {});
    }
    this.cache.clear();
    this.stickyProxyKey = key;
    this.stickyDispatcher = buildProxyDispatcher(proxy);
    return this.stickyDispatcher;
  }
}

