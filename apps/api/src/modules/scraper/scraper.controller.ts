import { parseProxyList } from "@repo/config";
import type { FastifyInstance } from "fastify";
import { discoverBodySchema, sellerIdParamsSchema } from "./scraper.types.js";
import type { ScraperService } from "./scraper.service.js";
import { unauthorized } from "../../lib/errors.js";

function proxyHostSummary(server: string): string {
  try {
    const u = new URL(server.includes("://") ? server : `http://${server}`);
    return `${u.hostname}${u.port ? `:${u.port}` : ""}`;
  } catch {
    return "[invalid]";
  }
}

function assertInternalKey(request: { headers: Record<string, unknown> }): void {
  const key = request.headers["x-internal-api-key"];
  const expected = process.env.INTERNAL_API_KEY;
  if (!expected || key !== expected) {
    throw unauthorized("INTERNAL_API_KEY mismatch");
  }
}

export function registerScraperRoutes(app: FastifyInstance, scrapers: ScraperService): void {
  app.get("/internal/diagnostics/scraper", async (request) => {
    assertInternalKey(request);
    const { proxies } = parseProxyList(process.env.PROXY_LIST);
    return {
      proxyCount: proxies.length,
      proxies: proxies.map((p) => ({
        host: proxyHostSummary(p.server),
        hasCredentials: Boolean(p.username),
      })),
      hint:
        proxies.length === 0
          ? "PROXY_LIST is empty — Playwright runs WITHOUT a proxy (direct egress). Add proxies to .env and restart API + worker."
          : "Worker logs should show scraper_attempt_start with proxyMode=proxy and proxyServer per attempt.",
    };
  });

  app.post("/internal/sellers/discover", async (request) => {
    assertInternalKey(request);
    const body = discoverBodySchema.parse(request.body);
    return scrapers.discoverSellers(body.query);
  });

  app.post("/internal/sellers/:id/products/sync", async (request) => {
    assertInternalKey(request);
    const { id } = sellerIdParamsSchema.parse(request.params);
    return scrapers.syncSellerProducts(id);
  });
}
