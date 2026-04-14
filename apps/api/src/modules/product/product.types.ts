import { z } from "zod";

export const listProductsParamsSchema = z.object({
  sellerId: z.string().min(1),
});

export const listProductsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(24),
  sort: z.enum(["sales", "profit", "updatedAt"]).default("sales"),
  order: z.enum(["asc", "desc"]).default("desc"),
  minSales: z.coerce.number().int().min(0).optional(),
  minPrice: z.coerce.number().min(0).optional(),
  maxPrice: z.coerce.number().min(0).optional(),
});

export type ListProductsQuery = z.infer<typeof listProductsQuerySchema>;

export type ProductListingSlice = {
  platform: "AMAZON" | "EBAY";
  url: string;
  price: number;
  salesCount: number | null;
  matchScore: number;
};

export type ProductWithListingsDto = {
  id: string;
  title: string;
  image: string | null;
  price: number;
  salesCount: number;
  updatedAt: string;
  listings: ProductListingSlice[];
  profit: number | null;
};

export type PaginatedProducts = {
  items: ProductWithListingsDto[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
};
