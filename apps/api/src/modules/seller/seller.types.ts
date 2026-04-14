import { z } from "zod";

export const listSellersQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  sort: z.enum(["createdAt", "totalListings", "estimatedSales"]).default("createdAt"),
  order: z.enum(["asc", "desc"]).default("desc"),
});

export type ListSellersQuery = z.infer<typeof listSellersQuerySchema>;

export const sellerIdParamsSchema = z.object({
  id: z.string().min(1),
});

export const createSellerBodySchema = z.object({
  profileUrl: z.string().min(8),
  name: z.string().min(1).max(200).optional(),
});

export type SellerDto = {
  id: string;
  name: string;
  platform: string;
  profileUrl: string;
  totalListings: number;
  estimatedSales: number | null;
  /** Approximate proxy egress used for this seller (scraping + matching). */
  proxyBytesUsed: number;
  /** Phase-1 cap per seller (bytes). */
  proxyBudgetLimitBytes: number;
  createdAt: string;
};

export type Paginated<T> = {
  items: T[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
};
