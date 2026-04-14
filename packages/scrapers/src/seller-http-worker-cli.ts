#!/usr/bin/env node
/**
 * HTTP-only seller worker (bandwidth-minimized).
 *
 * Usage (after build):
 *   node dist/seller-http-worker-cli.js --seller_username some_seller --proxy http://user:pass@host:port --bandwidth_limit_mb 50
 *
 * Env:
 *   PROXY_HOST, PROXY_PORT, PROXY_USER, PROXY_PASS
 *
 * Output: clean JSON only (stdout).
 */
import { SellerHttpWorker } from "./ebay/seller-http-worker.js";

type Args = Record<string, string | boolean>;

function parseArgs(argv: string[]): Args {
  const out: Args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i] ?? "";
    if (!a.startsWith("--")) continue;
    const key = a.slice(2);
    const next = argv[i + 1];
    if (!next || next.startsWith("--")) {
      out[key] = true;
    } else {
      out[key] = next;
      i += 1;
    }
  }
  return out;
}

function asString(v: unknown): string | undefined {
  return typeof v === "string" && v.trim() ? v : undefined;
}

function asInt(v: unknown): number | undefined {
  if (typeof v !== "string") return undefined;
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) ? n : undefined;
}

function safeJsonOutput(obj: unknown): void {
  process.stdout.write(`${JSON.stringify(obj)}\n`);
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));

  const seller_username = asString(args.seller_username) ?? "";
  const bandwidth_limit_mb = asInt(args.bandwidth_limit_mb) ?? 50;
  const maxPages = asInt(args.maxPages);
  const maxProducts = asInt(args.maxProducts);
  const repeat = Math.min(5, Math.max(1, asInt(args.repeat) ?? 1));
  const proxy = asString(args.proxy) ?? "";

  if (!seller_username || !proxy) {
    safeJsonOutput({
      seller: { username: "", total_listings: 0, items_sold: 0, feedback: null },
      products: [],
    });
    process.exitCode = 2;
    return;
  }

  const worker = new SellerHttpWorker();
  let result = await worker.run({
    seller_username,
    proxy: { server: proxy },
    bandwidth_limit_mb: Math.max(1, bandwidth_limit_mb),
    maxPages: maxPages ?? undefined,
    maxProducts: maxProducts ?? undefined,
    userAgent: "Mozilla/5.0",
  });

  for (let i = 2; i <= repeat; i += 1) {
    result = await worker.run({
      seller_username,
      proxy: { server: proxy },
      bandwidth_limit_mb: Math.max(1, bandwidth_limit_mb),
      maxPages: maxPages ?? undefined,
      maxProducts: maxProducts ?? undefined,
    });
  }

  safeJsonOutput(result);
}

main().catch(() => {
  safeJsonOutput({
    seller: { username: "", total_listings: 0, items_sold: 0, feedback: null },
    products: [],
  });
  process.exitCode = 1;
});

