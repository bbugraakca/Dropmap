import { describe, expect, it, vi } from "vitest";
import { ProductService } from "./product.service.js";
import type { ProductRepository } from "./product.repository.js";

const dec = (n: number) => ({ toString: () => String(n) });

describe("ProductService", () => {
  it("sorts current page by profit when sort=profit", async () => {
    const rows = [
      {
        id: "p1",
        title: "A",
        image: null,
        price: dec(10),
        salesCount: 1,
        updatedAt: new Date(),
        listings: [
          { platform: "AMAZON", url: "a", price: dec(100), salesCount: null, matchScore: dec(0.9) },
          { platform: "EBAY", url: "b", price: dec(50), salesCount: 10, matchScore: dec(0.8) },
        ],
      },
      {
        id: "p2",
        title: "B",
        image: null,
        price: dec(10),
        salesCount: 2,
        updatedAt: new Date(),
        listings: [
          { platform: "AMAZON", url: "a", price: dec(40), salesCount: null, matchScore: dec(0.9) },
          { platform: "EBAY", url: "b", price: dec(30), salesCount: 5, matchScore: dec(0.8) },
        ],
      },
    ];

    const repo: Pick<ProductRepository, "findBySellerPaginated"> = {
      findBySellerPaginated: vi.fn().mockResolvedValue({ rows, total: 2 }),
    };

    const service = new ProductService(repo as ProductRepository);
    const result = await service.listForSeller("seller1", {
      page: 1,
      limit: 24,
      sort: "profit",
      order: "desc",
    });

    expect(result.items[0]?.id).toBe("p1");
    expect(result.items[0]?.profit).toBe(50);
    expect(result.items[1]?.profit).toBe(10);
  });

  it("throws notFound when product missing", async () => {
    const repo: Pick<ProductRepository, "findById"> = {
      findById: vi.fn().mockResolvedValue(null),
    };
    const service = new ProductService(repo as ProductRepository);
    await expect(service.getById("missing")).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});
