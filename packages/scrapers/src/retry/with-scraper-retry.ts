import type { ProxyEntry } from "@repo/config";
import type { ScrapingConfig } from "@repo/config";
import { ErrorCodes, err, type Result } from "@repo/utils";
import type { ScraperError } from "../errors.js";
import { scraperError } from "../errors.js";
import { describeProxyAttempt } from "../proxy/proxy-diagnostics.js";
import type { RotatingProxyPool } from "../proxy/rotating-proxy-pool.js";

export type ScraperAttemptLogger = {
  warn: (obj: Record<string, unknown>, msg: string) => void;
  /** If provided (e.g. Pino), each attempt logs proxy vs direct. */
  info?: (obj: Record<string, unknown>, msg: string) => void;
};

export type AttemptContext = {
  attempt: number;
  proxy: ProxyEntry | undefined;
};

/**
 * Retries because eBay and Amazon throttle or block aggressive scraping; proxy rotation spreads risk.
 */
export async function withScraperRetry<T>(
  config: ScrapingConfig,
  pool: RotatingProxyPool,
  log: ScraperAttemptLogger,
  operation: string,
  run: (ctx: AttemptContext) => Promise<Result<T, ScraperError>>,
): Promise<Result<T, ScraperError>> {
  let lastError: ScraperError | undefined;

  for (let attempt = 1; attempt <= config.maxRetries; attempt += 1) {
    const proxy = pool.next();
    const diag = describeProxyAttempt(proxy);
    log.info?.(
      {
        operation,
        attempt,
        maxRetries: config.maxRetries,
        proxyMode: diag.mode,
        proxyServer: diag.server ?? null,
        proxyAuth: diag.hasAuth ?? false,
      },
      "scraper_attempt_start",
    );
    const result = await run({ attempt, proxy });
    if (result.ok) {
      return result;
    }
    lastError = result.error;
    log.warn(
      {
        operation,
        attempt,
        maxRetries: config.maxRetries,
        code: lastError.code,
        reason: lastError.message,
      },
      "scraper_attempt_failed",
    );
  }

  return err(
    lastError ??
      scraperError(
        ErrorCodes.PROXY_ROTATION_EXHAUSTED,
        "PROXY_ROTATION_EXHAUSTED: All scraper attempts failed after proxy rotation",
      ),
  );
}
