import Link from "next/link";
import { ProductExplorer } from "@/components/product-explorer";
import { DeleteSellerButton } from "@/components/delete-seller-button";
import { ApiRequestError, fetchSeller, fetchSellerProducts } from "@/lib/api";

export default async function SellerProductsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  const sp = await searchParams;
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) {
    if (typeof v === "string") {
      qs.set(k, v);
    }
  }
  if (!qs.has("page")) {
    qs.set("page", "1");
  }
  if (!qs.has("limit")) {
    qs.set("limit", "24");
  }
  if (!qs.has("sort")) {
    qs.set("sort", "sales");
  }
  if (!qs.has("order")) {
    qs.set("order", "desc");
  }

  let seller;
  let products;
  let errorMessage: string | undefined;

  try {
    seller = await fetchSeller(id);
    products = await fetchSellerProducts(id, qs);
  } catch (e) {
    errorMessage = e instanceof ApiRequestError ? e.message : "Failed to load seller products";
    seller = undefined;
    products = { items: [], page: 1, limit: 24, total: 0, totalPages: 1 };
  }

  return (
    <main className="mx-auto max-w-5xl px-5 pb-16 pt-10">
      <div className="mb-10">
        <Link
          href="/sellers"
          className="text-xs font-medium text-zinc-600 transition hover:text-[var(--accent)]"
        >
          ← Sellers
        </Link>
        <div className="mt-6 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 flex-1">
            <p className="text-[11px] font-medium uppercase tracking-[0.25em] text-zinc-600">Store</p>
            <h1 className="mt-2 break-words text-2xl font-semibold tracking-tight text-zinc-50">
              {seller?.name ?? "Seller"}
            </h1>
            <p className="mt-2 text-sm text-zinc-600">Products for this seller only.</p>
            {seller ? (
              <div className="mt-6 max-w-sm">
                <div className="mb-1.5 flex justify-between text-[11px] text-zinc-600">
                  <span>Proxy</span>
                  <span className="tabular-nums text-zinc-500">
                    {(seller.proxyBytesUsed / (1024 * 1024)).toFixed(1)} /{" "}
                    {(seller.proxyBudgetLimitBytes / (1024 * 1024)).toFixed(0)} MB
                  </span>
                </div>
                <div className="h-1 overflow-hidden rounded-full bg-white/[0.06]">
                  <div
                    className="h-full rounded-full bg-[var(--accent)] transition-[width]"
                    style={{
                      width: `${Math.min(
                        100,
                        seller.proxyBudgetLimitBytes > 0
                          ? (seller.proxyBytesUsed / seller.proxyBudgetLimitBytes) * 100
                          : 0,
                      )}%`,
                    }}
                  />
                </div>
              </div>
            ) : null}
          </div>
          {seller ? (
            <DeleteSellerButton
              sellerId={seller.id}
              sellerName={seller.name}
              variant="text"
              redirectTo="/sellers"
            />
          ) : null}
        </div>
      </div>

      {errorMessage ? (
        <div className="mb-6 rounded-2xl border border-rose-500/20 bg-rose-500/5 px-4 py-3 text-sm text-rose-200/90">
          {errorMessage}
        </div>
      ) : null}

      <ProductExplorer key={qs.toString()} sellerId={id} initial={products} />
    </main>
  );
}
