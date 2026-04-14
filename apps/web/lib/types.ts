export type ApiErrorBody = {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
};

export type SellerRow = {
  id: string;
  name: string;
  platform: string;
  profileUrl: string;
  totalListings: number;
  estimatedSales: number | null;
  proxyBytesUsed: number;
  proxyBudgetLimitBytes: number;
  createdAt: string;
};

export type PaginatedSellers = {
  items: SellerRow[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
};

export type ProductListingSlice = {
  platform: "AMAZON" | "EBAY";
  url: string;
  price: number;
  salesCount: number | null;
  matchScore: number;
};

export type ProductWithListings = {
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
  items: ProductWithListings[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
};
