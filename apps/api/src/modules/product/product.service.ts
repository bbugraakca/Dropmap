import { notFound } from "../../lib/errors.js";
import type { ProductRepository } from "./product.repository.js";
import type {
  ListProductsQuery,
  PaginatedProducts,
  ProductListingSlice,
  ProductWithListingsDto,
} from "./product.types.js";

function toListingDto(row: {
  platform: string;
  url: string;
  price: { toString(): string };
  salesCount: number | null;
  matchScore: { toString(): string };
}): ProductListingSlice {
  return {
    platform: row.platform as ProductListingSlice["platform"],
    url: row.url,
    price: Number(row.price.toString()),
    salesCount: row.salesCount,
    matchScore: Number(row.matchScore.toString()),
  };
}

function computeProfit(listings: ProductListingSlice[]): number | null {
  const amazon = listings.find((l) => l.platform === "AMAZON");
  const ebay = listings.find((l) => l.platform === "EBAY");
  if (!amazon || !ebay) {
    return null;
  }
  return amazon.price - ebay.price;
}

function toProductDto(row: {
  id: string;
  title: string;
  image: string | null;
  price: { toString(): string };
  salesCount: number;
  updatedAt: Date;
  listings: Array<{
    platform: string;
    url: string;
    price: { toString(): string };
    salesCount: number | null;
    matchScore: { toString(): string };
  }>;
}): ProductWithListingsDto {
  const listings = row.listings.map(toListingDto);
  return {
    id: row.id,
    title: row.title,
    image: row.image,
    price: Number(row.price.toString()),
    salesCount: row.salesCount,
    updatedAt: row.updatedAt.toISOString(),
    listings,
    profit: computeProfit(listings),
  };
}

function sortByProfit(items: ProductWithListingsDto[], order: "asc" | "desc"): ProductWithListingsDto[] {
  const mul = order === "asc" ? 1 : -1;
  return [...items].sort((a, b) => {
    const pa = a.profit ?? Number.NEGATIVE_INFINITY;
    const pb = b.profit ?? Number.NEGATIVE_INFINITY;
    if (pa === pb) {
      return 0;
    }
    return pa < pb ? -1 * mul : 1 * mul;
  });
}

export class ProductService {
  constructor(private readonly products: ProductRepository) {}

  async listForSeller(sellerId: string, query: ListProductsQuery): Promise<PaginatedProducts> {
    const { rows, total } = await this.products.findBySellerPaginated(sellerId, query);
    let items = rows.map(toProductDto);

    if (query.sort === "profit") {
      items = sortByProfit(items, query.order);
    }

    const totalPages = Math.ceil(total / query.limit) || 1;
    return {
      items,
      page: query.page,
      limit: query.limit,
      total,
      totalPages,
    };
  }

  async getById(id: string): Promise<ProductWithListingsDto> {
    const row = await this.products.findById(id);
    if (!row) {
      throw notFound("Product");
    }
    return toProductDto(row);
  }
}
