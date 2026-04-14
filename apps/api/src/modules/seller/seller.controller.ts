import type { FastifyInstance } from "fastify";
import {
  createSellerBodySchema,
  listSellersQuerySchema,
  sellerIdParamsSchema,
} from "./seller.types.js";
import type { SellerService } from "./seller.service.js";
import type { ScraperService } from "../scraper/scraper.service.js";
import { notFound } from "../../lib/errors.js";

export function registerSellerRoutes(
  app: FastifyInstance,
  sellers: SellerService,
  scrapers: ScraperService,
): void {
  app.get("/sellers", async (request) => {
    const query = listSellersQuerySchema.parse(request.query);
    return sellers.list(query);
  });

  app.post("/sellers", async (request) => {
    const body = createSellerBodySchema.parse(request.body);
    const seller = await sellers.createSeller(body);
    const { traceId } = await scrapers.enqueueSellerOnboard(seller.id);
    return {
      seller,
      queued: true,
      traceId,
      message:
        "Seller saved. Top sellers by sales are being imported in the background; matching runs per product.",
    };
  });

  app.get("/sellers/:id", async (request) => {
    const { id } = sellerIdParamsSchema.parse(request.params);
    const seller = await sellers.getById(id);
    if (!seller) {
      throw notFound("Seller");
    }
    return seller;
  });

  app.post("/sellers/:id/onboard", async (request) => {
    const { id } = sellerIdParamsSchema.parse(request.params);
    const seller = await sellers.getById(id);
    if (!seller) {
      throw notFound("Seller");
    }
    const { traceId } = await scrapers.enqueueSellerOnboard(id);
    return {
      queued: true,
      traceId,
      message: "Onboarding job queued. Ensure the API worker is running to import listings.",
    };
  });

  app.delete("/sellers/:id", async (request, reply) => {
    const { id } = sellerIdParamsSchema.parse(request.params);
    const removed = await sellers.deleteSeller(id);
    if (!removed) {
      throw notFound("Seller");
    }
    return reply.code(204).send();
  });
}
