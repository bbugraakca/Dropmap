import type { FastifyInstance } from "fastify";
import {
  listProductsParamsSchema,
  listProductsQuerySchema,
} from "./product.types.js";
import type { ProductService } from "./product.service.js";
import { notFound } from "../../lib/errors.js";
import type { SellerService } from "../seller/seller.service.js";

export function registerProductRoutes(
  app: FastifyInstance,
  products: ProductService,
  sellers: SellerService,
): void {
  app.get("/sellers/:sellerId/products", async (request) => {
    const { sellerId } = listProductsParamsSchema.parse(request.params);
    const query = listProductsQuerySchema.parse(request.query);

    const seller = await sellers.getById(sellerId);
    if (!seller) {
      throw notFound("Seller");
    }

    return products.listForSeller(sellerId, query);
  });
}
