import { describe, expect, it, vi } from "vitest";
import { SellerService } from "./seller.service.js";
import type { SellerRepository } from "./seller.repository.js";

describe("SellerService", () => {
  it("maps repository rows to DTOs with ISO dates", async () => {
    const createdAt = new Date("2026-01-01T00:00:00.000Z");
    const repo: Pick<SellerRepository, "findManyPaginated"> = {
      findManyPaginated: vi.fn().mockResolvedValue({
        items: [
          {
            id: "s1",
            name: "Test",
            platform: "EBAY",
            profileUrl: "https://example.com/u",
            totalListings: 5,
            estimatedSales: 100,
            createdAt,
            updatedAt: createdAt,
          },
        ],
        total: 1,
      }),
    };

    const service = new SellerService(repo as SellerRepository);
    const result = await service.list({
      page: 1,
      limit: 20,
      sort: "createdAt",
      order: "desc",
    });

    expect(result.items).toHaveLength(1);
    expect(result.items[0]?.createdAt).toBe(createdAt.toISOString());
    expect(result.totalPages).toBe(1);
  });
});
