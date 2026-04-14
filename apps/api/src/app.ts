import Fastify, { type FastifyBaseLogger } from "fastify";
import cors from "@fastify/cors";
import internalRateLimit from "./plugins/internal-rate-limit.js";
import errorHandler from "./plugins/error-handler.js";
import { registerSellerRoutes } from "./modules/seller/seller.controller.js";
import { registerProductRoutes } from "./modules/product/product.controller.js";
import { registerScraperRoutes } from "./modules/scraper/scraper.controller.js";
import { registerMatchingRoutes } from "./modules/matching/matching.controller.js";
import type { SellerService } from "./modules/seller/seller.service.js";
import type { ProductService } from "./modules/product/product.service.js";
import type { ScraperService } from "./modules/scraper/scraper.service.js";
import type { AppQueues } from "./queue/queues.js";
import type { AppLogger } from "./lib/logger.js";

export type BuildAppInput = {
  logger: AppLogger;
  sellerService: SellerService;
  productService: ProductService;
  scraperService: ScraperService;
  queues: AppQueues;
};

export async function buildApp(input: BuildAppInput) {
  const app = Fastify({
    loggerInstance: input.logger as FastifyBaseLogger,
  });
  await app.register(cors, { origin: true });
  await app.register(internalRateLimit);
  await app.register(errorHandler);

  app.get("/health", async () => ({ ok: true as const }));

  app.get("/", async () => ({
    ok: true as const,
    service: "dropship-api",
    health: "/health",
  }));

  app.get("/favicon.ico", async (_req, reply) => reply.code(204).send());

  registerSellerRoutes(app, input.sellerService, input.scraperService);
  registerProductRoutes(app, input.productService, input.sellerService);
  registerScraperRoutes(app, input.scraperService);
  registerMatchingRoutes(app, input.queues);

  return app;
}
