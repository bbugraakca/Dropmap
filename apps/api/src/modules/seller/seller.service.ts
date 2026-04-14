import { Platform } from "@repo/db";
import { createScrapingConfig, loadEnv } from "@repo/config";
import { validationError } from "../../lib/errors.js";
import type { SellerRepository } from "./seller.repository.js";
import type { ListSellersQuery, Paginated, SellerDto } from "./seller.types.js";

function normalizeEbayProfileUrl(raw: string): string {
  const trimmed = raw.trim();
  const withProto = trimmed.startsWith("http") ? trimmed : `https://${trimmed}`;
  let url: URL;
  try {
    url = new URL(withProto);
  } catch {
    throw validationError("Invalid profile URL");
  }
  if (!url.hostname.toLowerCase().includes("ebay.")) {
    throw validationError("Only eBay store or profile URLs are supported");
  }
  url.hash = "";
  return url.toString();
}

function toDto(
  row: {
    id: string;
    name: string;
    platform: string;
    profileUrl: string;
    totalListings: number;
    estimatedSales: number | null;
    proxyBytesUsed: number;
    createdAt: Date;
  },
  proxyBudgetLimitBytes: number,
): SellerDto {
  return {
    id: row.id,
    name: row.name,
    platform: row.platform,
    profileUrl: row.profileUrl,
    totalListings: row.totalListings,
    estimatedSales: row.estimatedSales,
    proxyBytesUsed: row.proxyBytesUsed,
    proxyBudgetLimitBytes,
    createdAt: row.createdAt.toISOString(),
  };
}

export class SellerService {
  constructor(private readonly sellers: SellerRepository) {}

  async list(query: ListSellersQuery): Promise<Paginated<SellerDto>> {
    const cap = createScrapingConfig(loadEnv()).maxProxyBytesPerSellerPhase1;
    const { items, total } = await this.sellers.findManyPaginated(query);
    const totalPages = Math.ceil(total / query.limit) || 1;
    return {
      items: items.map((row) => toDto(row, cap)),
      page: query.page,
      limit: query.limit,
      total,
      totalPages,
    };
  }

  async getById(id: string): Promise<SellerDto | null> {
    const cap = createScrapingConfig(loadEnv()).maxProxyBytesPerSellerPhase1;
    const row = await this.sellers.findById(id);
    return row ? toDto(row, cap) : null;
  }

  async deleteSeller(id: string): Promise<boolean> {
    return this.sellers.deleteById(id);
  }

  async createSeller(input: { profileUrl: string; name?: string }): Promise<SellerDto> {
    const profileUrl = normalizeEbayProfileUrl(input.profileUrl);
    const cap = createScrapingConfig(loadEnv()).maxProxyBytesPerSellerPhase1;
    const row = await this.sellers.upsertByPlatformProfile({
      name: input.name?.trim() || "eBay seller",
      platform: Platform.EBAY,
      profileUrl,
      totalListings: 0,
      estimatedSales: null,
    });
    return toDto(row, cap);
  }
}
