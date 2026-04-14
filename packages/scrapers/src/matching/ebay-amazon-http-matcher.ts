import { ProxyAgent, fetch as undiciFetch, type Dispatcher, type Response as UndiciResponse } from "undici";
import { parsePriceFromText } from "../ebay/parse.js";

export type EbayProductInput = {
  title: string;
  url: string;
  sold_count: number;
  /** Optional: if already known, avoids fetching the eBay page. */
  price?: number;
};

export type EbayAmazonHttpMatcherInput = {
  ebay_products: EbayProductInput[];
  /** HTTP proxy string, e.g. http://user:pass@host:port */
  proxy: string;
  bandwidth_limit_mb: number;
};

export type EbayAmazonHttpMatcherOutput = {
  matches: Array<{
    title: string;
    ebay_url: string;
    amazon_url: string;
    ebay_price: number;
    amazon_price: number;
    profit_margin_percent: number;
  }>;
};

type CacheEntry = { expiresAtMs: number; body: string; byteSize: number };
type Budget = { limitBytes: number; usedBytes: number };

const STOP_AFTER_MATCHES = 10;
const MAX_AMAZON_LINKS_PER_QUERY = 8;
const TITLE_SIMILARITY_MIN = 0.7;
const PROFIT_DIFF_MIN = 0.2;
const MIN_SOLD_FILTER = 2;

function createBudget(mb: number): Budget {
  const limit = Math.max(1, mb) * 1024 * 1024;
  return { limitBytes: limit, usedBytes: 0 };
}

function remainingBytes(b: Budget): number {
  return Math.max(0, b.limitBytes - b.usedBytes);
}

function nowMs(): number {
  return Date.now();
}

function stripTagsToText(html: string): string {
  const withoutScripts = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ");
  const text = withoutScripts.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  return decodeHtmlEntities(text);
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

function withTimeout<T>(ms: number, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  const t = setTimeout(() => controller.abort(), ms);
  return work(controller.signal).finally(() => clearTimeout(t));
}

async function readResponseTextWithBudget(
  res: UndiciResponse,
  budget: Budget,
  hardLimitBytes: number,
): Promise<{ ok: true; body: string; byteSize: number } | { ok: false }> {
  if (!res.ok) return { ok: false };

  const len = res.headers.get("content-length");
  if (len) {
    const predicted = Number.parseInt(len, 10);
    if (Number.isFinite(predicted) && predicted > 0) {
      if (predicted > hardLimitBytes || predicted > remainingBytes(budget)) return { ok: false };
    }
  }

  if (!res.body) {
    const txt = await res.text();
    const byteSize = Buffer.byteLength(txt, "utf8");
    if (byteSize > hardLimitBytes || byteSize > remainingBytes(budget)) return { ok: false };
    budget.usedBytes += byteSize;
    return { ok: true, body: txt, byteSize };
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > hardLimitBytes || total > remainingBytes(budget)) {
      try {
        await reader.cancel();
      } catch {
        // ignore
      }
      return { ok: false };
    }
    chunks.push(value);
  }
  const buf = Buffer.concat(chunks.map((c) => Buffer.from(c)));
  budget.usedBytes += total;
  return { ok: true, body: buf.toString("utf8"), byteSize: total };
}

function buildDispatcher(proxy: string): Dispatcher {
  return new ProxyAgent(proxy);
}

function normalizeAmazonUrl(href: string): string | null {
  if (!href) return null;
  const raw = decodeHtmlEntities(href);
  const abs = raw.startsWith("http") ? raw : `https://www.amazon.com${raw.startsWith("/") ? "" : "/"}${raw}`;
  try {
    const u = new URL(abs);
    if (u.hostname !== "www.amazon.com" && u.hostname !== "amazon.com") {
      u.hostname = "www.amazon.com";
      u.protocol = "https:";
    }
    // Canonicalize to /dp/ASIN
    const asin =
      u.pathname.match(/\/dp\/([A-Z0-9]{10})/i)?.[1] ??
      u.pathname.match(/\/gp\/product\/([A-Z0-9]{10})/i)?.[1] ??
      u.searchParams.get("asin");
    if (!asin) return null;
    return `https://www.amazon.com/dp/${asin.toUpperCase()}`;
  } catch {
    return null;
  }
}

function extractAmazonProductLinksFromSearchHtml(html: string): string[] {
  const links: string[] = [];
  const seen = new Set<string>();

  // Prefer anchors within search result blocks.
  const re = /href\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    const href = m[1] ?? m[2] ?? m[3] ?? "";
    if (!href) continue;
    if (!/\/dp\/[A-Z0-9]{10}/i.test(href) && !/\/gp\/product\/[A-Z0-9]{10}/i.test(href)) continue;
    const norm = normalizeAmazonUrl(href);
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    links.push(norm);
    if (links.length >= MAX_AMAZON_LINKS_PER_QUERY) break;
  }
  return links;
}

function extractAmazonTitleFromHtml(html: string): string {
  const og = html.match(/property=["']og:title["'][^>]*content=["']([^"']+)["']/i)?.[1];
  if (og) return decodeHtmlEntities(og).trim().slice(0, 300);
  const pt = html.match(/id=["']productTitle["'][^>]*>([\s\S]{0,600}?)<\/span>/i)?.[1];
  if (pt) return stripTagsToText(pt).trim().slice(0, 300);
  const title = html.match(/<title[^>]*>([\s\S]{0,300}?)<\/title>/i)?.[1];
  if (title) return stripTagsToText(title).trim().slice(0, 300);
  return "";
}

function extractAmazonPriceFromHtml(html: string): number | null {
  // Common: <span class="a-price ..."><span class="a-offscreen">$12.34</span>
  const off = html.match(/class=["'][^"']*a-offscreen[^"']*["'][^>]*>\s*([$£€]?\s*[\d,.]+)/i)?.[1];
  const v1 = off ? parsePriceFromText(off) : undefined;
  if (v1 && v1 > 0) return v1;

  // Another common: "priceToPay":{"displayPrice":"$12.34"}
  const dp = html.match(/"displayPrice"\s*:\s*"([^"]+)"/i)?.[1];
  const v2 = dp ? parsePriceFromText(dp) : undefined;
  if (v2 && v2 > 0) return v2;

  return null;
}

function extractEbayPriceFromHtml(html: string): number | null {
  const og = html.match(/property=["']og:price:amount["'][^>]*content=["']([^"']+)["']/i)?.[1];
  const v0 = og ? parsePriceFromText(og) : undefined;
  if (v0 && v0 > 0) return v0;

  const text = stripTagsToText(html);
  // Best-effort: find something like "$12.34"
  const money = text.match(/\$\s*([\d,]+(?:\.\d{2})?)/)?.[0];
  const v1 = money ? parsePriceFromText(money) : undefined;
  return v1 && v1 > 0 ? v1 : null;
}

function cleanEbayTitleForQuery(title: string): string {
  const t = title
    .replace(/\bnew\b/gi, " ")
    .replace(/\bfast\s+shipping\b/gi, " ")
    .replace(/\bfree\s+shipping\b/gi, " ")
    .replace(/\b(brand\s+new|sealed)\b/gi, " ")
    .replace(/\b(authentic|genuine)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  return t.slice(0, 120);
}

function tokenize(s: string): string[] {
  const norm = s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!norm) return [];
  const parts = norm.split(" ");
  const stop = new Set([
    "the",
    "and",
    "for",
    "with",
    "from",
    "this",
    "that",
    "new",
    "sale",
    "shipping",
    "free",
    "fast",
    "genuine",
    "authentic",
    "edition",
  ]);
  return parts.filter((p) => p.length >= 2 && !stop.has(p));
}

function tokenSet(tokens: string[]): Set<string> {
  return new Set(tokens);
}

function diceCoefficient(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const t of a) if (b.has(t)) inter += 1;
  return (2 * inter) / (a.size + b.size);
}

function extractKeyTokens(tokens: string[]): { modelLike: string[]; sizeLike: string[] } {
  const modelLike: string[] = [];
  const sizeLike: string[] = [];
  for (const t of tokens) {
    if (/[a-z]+\d+|\d+[a-z]+/i.test(t) && t.length >= 4) modelLike.push(t);
    if (/^\d+(?:oz|ml|lb|lbs|g|kg|mm|cm|in|inch|pack|ct|count)$/i.test(t)) sizeLike.push(t);
    if (/^\d+(?:oz|ml|lb|lbs|g|kg|mm|cm|in)$/i.test(t)) sizeLike.push(t);
  }
  return { modelLike, sizeLike };
}

function keyTokenGate(ebayTokens: string[], amazonTokens: string[]): boolean {
  const e = tokenSet(ebayTokens);
  const a = tokenSet(amazonTokens);
  const ek = extractKeyTokens(ebayTokens);
  // Require all model-like tokens to be present when there are 1–3 of them (avoid over-constraining).
  if (ek.modelLike.length > 0 && ek.modelLike.length <= 3) {
    for (const t of ek.modelLike) if (!a.has(t)) return false;
  }
  // If a clear size token exists, require at least one to match.
  if (ek.sizeLike.length > 0) {
    let any = false;
    for (const t of ek.sizeLike) if (a.has(t)) any = true;
    if (!any) return false;
  }
  // Also ensure some minimal overlap.
  let overlap = 0;
  for (const t of e) if (a.has(t)) overlap += 1;
  return overlap >= Math.min(3, Math.max(1, Math.floor(e.size * 0.25)));
}

function profitMarginPercent(ebayPrice: number, amazonPrice: number): number {
  if (ebayPrice <= 0) return 0;
  return ((amazonPrice - ebayPrice) / ebayPrice) * 100;
}

export class EbayAmazonHttpMatcher {
  private readonly cache = new Map<string, CacheEntry>();
  private readonly fetchedAmazon = new Set<string>();
  private readonly fetchedEbay = new Set<string>();

  async run(input: EbayAmazonHttpMatcherInput): Promise<EbayAmazonHttpMatcherOutput> {
    const budget = createBudget(input.bandwidth_limit_mb);
    const dispatcher = buildDispatcher(input.proxy);
    const ttlMs = 7 * 60_000;
    const timeoutMs = 20_000;

    const fetchHtml = async (url: string, hardLimitBytes: number, cacheKey?: string): Promise<string | null> => {
      const key = cacheKey ?? url;
      const cached = this.cache.get(key);
      const t = nowMs();
      if (cached && cached.expiresAtMs > t) return cached.body;
      if (hardLimitBytes > remainingBytes(budget)) return null;

      let res: UndiciResponse;
      try {
        res = await withTimeout(timeoutMs, (signal) =>
          undiciFetch(url, {
            dispatcher,
            redirect: "follow",
            signal,
            headers: {
              "user-agent": "Mozilla/5.0",
              "accept-language": "en-US,en;q=0.9",
              accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            },
          }),
        );
      } catch {
        return null;
      }

      const read = await readResponseTextWithBudget(res, budget, hardLimitBytes);
      if (!read.ok) return null;
      this.cache.set(key, { expiresAtMs: t + ttlMs, body: read.body, byteSize: read.byteSize });
      return read.body;
    };

    const matches: EbayAmazonHttpMatcherOutput["matches"] = [];
    const seenAmazonSearch = new Set<string>();

    for (const ebay of input.ebay_products) {
      if (matches.length >= STOP_AFTER_MATCHES) break;
      if (remainingBytes(budget) < 256 * 1024) break;
      if (ebay.sold_count < MIN_SOLD_FILTER) continue;

      const query = cleanEbayTitleForQuery(ebay.title);
      if (!query) continue;

      const amazonSearchUrl = `https://www.amazon.com/s?k=${encodeURIComponent(query)}`;
      if (!seenAmazonSearch.has(amazonSearchUrl)) {
        seenAmazonSearch.add(amazonSearchUrl);
      }

      const searchHtml = await fetchHtml(amazonSearchUrl, Math.min(1_500_000, remainingBytes(budget)));
      if (!searchHtml) continue;

      const amazonLinks = extractAmazonProductLinksFromSearchHtml(searchHtml);
      if (amazonLinks.length === 0) continue;

      const ebayTokens = tokenize(ebay.title);
      const ebaySet = tokenSet(ebayTokens);

      let best: { url: string; title: string; price: number; sim: number } | null = null;

      for (const amazonUrl of amazonLinks) {
        if (remainingBytes(budget) < 256 * 1024) break;
        if (this.fetchedAmazon.has(amazonUrl)) continue;
        this.fetchedAmazon.add(amazonUrl);

        const html = await fetchHtml(amazonUrl, Math.min(2_000_000, remainingBytes(budget)));
        if (!html) continue;

        const aTitle = extractAmazonTitleFromHtml(html);
        const aPrice = extractAmazonPriceFromHtml(html);
        if (!aTitle || !aPrice || aPrice <= 0) continue;

        const aTokens = tokenize(aTitle);
        const aSet = tokenSet(aTokens);

        const sim = diceCoefficient(ebaySet, aSet);
        if (sim < TITLE_SIMILARITY_MIN) continue;
        if (!keyTokenGate(ebayTokens, aTokens)) continue;

        if (!best || sim > best.sim) {
          best = { url: amazonUrl, title: aTitle, price: aPrice, sim };
        }
      }

      if (!best) continue;

      let ebayPrice = ebay.price ?? null;
      if (ebayPrice === null) {
        if (this.fetchedEbay.has(ebay.url)) {
          continue;
        }
        this.fetchedEbay.add(ebay.url);
        const ebayHtml = await fetchHtml(ebay.url, Math.min(1_800_000, remainingBytes(budget)), `ebay:${ebay.url}`);
        if (!ebayHtml) continue;
        ebayPrice = extractEbayPriceFromHtml(ebayHtml);
      }

      if (!ebayPrice || ebayPrice <= 0) continue;
      if (best.price <= ebayPrice) continue;

      const diff = (best.price - ebayPrice) / ebayPrice;
      if (diff < PROFIT_DIFF_MIN) continue;

      matches.push({
        title: ebay.title,
        ebay_url: ebay.url,
        amazon_url: best.url,
        ebay_price: Math.round(ebayPrice * 100) / 100,
        amazon_price: Math.round(best.price * 100) / 100,
        profit_margin_percent: Math.round(profitMarginPercent(ebayPrice, best.price) * 10) / 10,
      });
    }

    return { matches };
  }
}

