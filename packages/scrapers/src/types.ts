export type SellerPreview = {
  name: string;
  profileUrl: string;
  platform: "ebay" | "shopify";
  totalListings: number;
  estimatedSales?: number;
};

export type SellerProductRow = {
  title: string;
  imageUrl?: string;
  price: number;
  salesCount: number;
};

export type ExternalListing = {
  title: string;
  url: string;
  price: number;
  salesCount?: number;
};
