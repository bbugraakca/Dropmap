const NOISE = new Set([
  "new",
  "hot",
  "sale",
  "free",
  "shipping",
  "usa",
  "uk",
  "eu",
  "authentic",
  "official",
  "brand",
]);

/**
 * Normalizes product titles for deduplication and cross-platform matching.
 * Strips noise tokens and collapses whitespace.
 */
export function normalizeProductTitle(title: string): string {
  const lower = title.toLowerCase();
  const withoutSku = lower.replace(/\b[a-z]{1,3}[-_]?\d{3,}\b/gi, " ");
  const tokens = withoutSku
    .replace(/[^\p{L}\p{N}\s-]/gu, " ")
    .split(/\s+/)
    .filter((t) => t.length > 1 && !NOISE.has(t));
  return tokens.join(" ").trim();
}
