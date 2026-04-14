import type { Prisma, PrismaClient } from "@repo/db";
import type { ListProductsQuery } from "./product.types.js";

export class ProductRepository {
  constructor(private readonly db: PrismaClient) {}

  async findById(id: string) {
    return this.db.product.findUnique({
      where: { id },
      include: { listings: true, seller: true },
    });
  }

  async findBySellerPaginated(sellerId: string, query: ListProductsQuery) {
    const skip = (query.page - 1) * query.limit;

    const where: Prisma.ProductWhereInput = { sellerId };

    if (query.minSales !== undefined) {
      where.salesCount = { gte: query.minSales };
    }
    if (query.minPrice !== undefined || query.maxPrice !== undefined) {
      where.price = {};
      if (query.minPrice !== undefined) {
        where.price.gte = query.minPrice;
      }
      if (query.maxPrice !== undefined) {
        where.price.lte = query.maxPrice;
      }
    }

    const orderBy =
      query.sort === "updatedAt"
        ? { updatedAt: query.order }
        : { salesCount: query.order };

    const [rows, total] = await Promise.all([
      this.db.product.findMany({
        where,
        orderBy,
        skip,
        take: query.limit,
        include: { listings: true },
      }),
      this.db.product.count({ where }),
    ]);

    return { rows, total };
  }

  async createProduct(input: {
    sellerId: string;
    title: string;
    normalizedTitle: string;
    image?: string;
    price: number;
    salesCount: number;
  }) {
    return this.db.product.create({
      data: {
        sellerId: input.sellerId,
        title: input.title,
        normalizedTitle: input.normalizedTitle,
        image: input.image,
        price: input.price,
        salesCount: input.salesCount,
      },
    });
  }

  async upsertBySellerNormalized(input: {
    sellerId: string;
    title: string;
    normalizedTitle: string;
    image?: string;
    price: number;
    salesCount: number;
  }) {
    return this.db.product.upsert({
      where: {
        sellerId_normalizedTitle: {
          sellerId: input.sellerId,
          normalizedTitle: input.normalizedTitle,
        },
      },
      create: {
        sellerId: input.sellerId,
        title: input.title,
        normalizedTitle: input.normalizedTitle,
        image: input.image,
        price: input.price,
        salesCount: input.salesCount,
      },
      update: {
        title: input.title,
        image: input.image,
        price: input.price,
        salesCount: input.salesCount,
      },
    });
  }
}
