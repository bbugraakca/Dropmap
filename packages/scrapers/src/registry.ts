/**
 * Registry hook for future Walmart/Etsy adapters without changing orchestration.
 */
export type PlatformKey = "EBAY" | "SHOPIFY" | "AMAZON" | "WALMART";

export type PlatformAdapterRegistry = Record<
  PlatformKey,
  {
    readonly label: string;
  }
>;

export const platformRegistry: PlatformAdapterRegistry = {
  EBAY: { label: "eBay" },
  SHOPIFY: { label: "Shopify" },
  AMAZON: { label: "Amazon" },
  WALMART: { label: "Walmart" },
};
