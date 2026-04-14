import type { ListingPlatform, PrismaClient } from "@repo/db";
import { Prisma } from "@repo/db";

export class MatchingRepository {
  constructor(private readonly db: PrismaClient) {}

  async upsertListing(input: {
    productId: string;
    platform: ListingPlatform;
    url: string;
    price: number;
    salesCount?: number | null;
    matchScore: number;
  }) {
    return this.db.productListing.upsert({
      where: {
        productId_platform: {
          productId: input.productId,
          platform: input.platform,
        },
      },
      create: {
        productId: input.productId,
        platform: input.platform,
        url: input.url,
        price: new Prisma.Decimal(input.price),
        salesCount: input.salesCount ?? null,
        matchScore: new Prisma.Decimal(input.matchScore),
      },
      update: {
        url: input.url,
        price: new Prisma.Decimal(input.price),
        salesCount: input.salesCount ?? null,
        matchScore: new Prisma.Decimal(input.matchScore),
        fetchedAt: new Date(),
      },
    });
  }
}
