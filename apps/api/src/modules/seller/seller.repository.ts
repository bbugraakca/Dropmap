import type { Platform, PrismaClient } from "@repo/db";
import { Prisma } from "@repo/db";
import type { ListSellersQuery } from "./seller.types.js";

export class SellerRepository {
  constructor(private readonly db: PrismaClient) {}

  async count(): Promise<number> {
    return this.db.seller.count();
  }

  async findById(id: string) {
    return this.db.seller.findUnique({ where: { id } });
  }

  /** Deletes seller; products and listings cascade (Prisma schema). */
  async deleteById(id: string): Promise<boolean> {
    const r = await this.db.seller.deleteMany({ where: { id } });
    return r.count > 0;
  }

  async incrementProxyBytes(id: string, delta: number): Promise<void> {
    const n = Math.max(0, Math.floor(delta));
    if (n === 0) {
      return;
    }
    try {
      await this.db.seller.update({
        where: { id },
        data: { proxyBytesUsed: { increment: n } },
      });
    } catch {
      return;
    }
  }

  /**
   * Atomically claims `claimBytes` from the proxy budget.
   * Returns the claimed amount (0 if the cap would be exceeded or seller was deleted).
   */
  async claimProxyBudget(id: string, claimBytes: number, cap: number): Promise<number> {
    const n = Math.max(0, Math.floor(claimBytes));
    if (n === 0) return 0;
    try {
      const affected: number = await this.db.$executeRaw`
        UPDATE "Seller"
        SET "proxyBytesUsed" = "proxyBytesUsed" + ${n}
        WHERE "id" = ${id} AND "proxyBytesUsed" + ${n} <= ${cap}
      `;
      return affected > 0 ? n : 0;
    } catch {
      return 0;
    }
  }

  /**
   * Returns unused bytes after a scrape used less than the claimed budget.
   */
  async releaseProxyBytes(id: string, unusedBytes: number): Promise<void> {
    const n = Math.max(0, Math.floor(unusedBytes));
    if (n === 0) return;
    try {
      await this.db.$executeRaw`
        UPDATE "Seller"
        SET "proxyBytesUsed" = GREATEST(0, "proxyBytesUsed" - ${n})
        WHERE "id" = ${id}
      `;
    } catch {
      return;
    }
  }

  async upsertByPlatformProfile(input: {
    name: string;
    platform: Platform;
    profileUrl: string;
    totalListings: number;
    estimatedSales?: number | null;
  }) {
    return this.db.seller.upsert({
      where: {
        platform_profileUrl: {
          platform: input.platform,
          profileUrl: input.profileUrl,
        },
      },
      create: {
        name: input.name,
        platform: input.platform,
        profileUrl: input.profileUrl,
        totalListings: input.totalListings,
        estimatedSales: input.estimatedSales ?? null,
      },
      update: {
        name: input.name,
        totalListings: input.totalListings,
        estimatedSales: input.estimatedSales ?? undefined,
      },
    });
  }

  async findManyPaginated(query: ListSellersQuery) {
    const skip = (query.page - 1) * query.limit;
    const orderBy = { [query.sort]: query.order } as Record<string, "asc" | "desc">;

    const [items, total] = await Promise.all([
      this.db.seller.findMany({
        orderBy,
        skip,
        take: query.limit,
      }),
      this.db.seller.count(),
    ]);

    return { items, total };
  }
}
