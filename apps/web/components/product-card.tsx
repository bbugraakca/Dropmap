import type { ProductWithListings } from "@/lib/types";

function pickListing(p: ProductWithListings, platform: "AMAZON" | "EBAY") {
  return p.listings.find((l) => l.platform === platform);
}

function formatMoney(n: number): string {
  return new Intl.NumberFormat(undefined, { style: "currency", currency: "USD" }).format(n);
}

export function ProductCard({ product }: { product: ProductWithListings }) {
  const amazon = pickListing(product, "AMAZON");
  const ebay = pickListing(product, "EBAY");
  const profit = product.profit;

  return (
    <article className="flex flex-col overflow-hidden rounded-2xl border border-white/[0.06] bg-[var(--surface)]">
      <div className="relative aspect-square w-full bg-[#0c0c0e]">
        {product.image ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={product.image} alt="" className="h-full w-full object-cover opacity-95" />
        ) : (
          <div className="flex h-full items-center justify-center text-[11px] text-zinc-700">No image</div>
        )}
      </div>
      <div className="flex flex-1 flex-col gap-4 p-4">
        <h3 className="line-clamp-2 text-[13px] font-medium leading-snug text-zinc-100">{product.title}</h3>
        <div className="grid grid-cols-2 gap-2 text-[11px]">
          <div className="rounded-xl bg-white/[0.03] px-3 py-2.5 ring-1 ring-white/[0.05]">
            <p className="font-medium uppercase tracking-wide text-orange-300/80">Amazon</p>
            <p className="mt-1 tabular-nums text-zinc-200">{amazon ? formatMoney(amazon.price) : "—"}</p>
            {amazon ? (
              <a
                href={amazon.url}
                target="_blank"
                rel="noreferrer"
                className="mt-2 inline-flex w-full justify-center rounded-lg bg-white/[0.06] py-1.5 text-[11px] font-medium text-zinc-300 hover:bg-white/[0.1]"
              >
                Open
              </a>
            ) : (
              <p className="mt-2 text-zinc-600">—</p>
            )}
          </div>
          <div className="rounded-xl bg-white/[0.03] px-3 py-2.5 ring-1 ring-white/[0.05]">
            <p className="font-medium uppercase tracking-wide text-sky-300/80">eBay</p>
            <p className="mt-1 tabular-nums text-zinc-200">{ebay ? formatMoney(ebay.price) : "—"}</p>
            <p className="mt-0.5 text-zinc-600">
              {ebay?.salesCount !== null && ebay?.salesCount !== undefined
                ? `${ebay.salesCount.toLocaleString()} sold`
                : "—"}
            </p>
            {ebay ? (
              <a
                href={ebay.url}
                target="_blank"
                rel="noreferrer"
                className="mt-2 inline-flex w-full justify-center rounded-lg bg-white/[0.06] py-1.5 text-[11px] font-medium text-zinc-300 hover:bg-white/[0.1]"
              >
                Open
              </a>
            ) : (
              <p className="mt-2 text-zinc-600">—</p>
            )}
          </div>
        </div>
        <div className="flex items-end justify-between border-t border-white/[0.05] pt-3 text-[11px]">
          <div>
            <p className="text-[10px] font-medium uppercase tracking-wide text-zinc-600">Source</p>
            <p className="tabular-nums text-zinc-200">{formatMoney(product.price)}</p>
            <p className="text-zinc-600">{product.salesCount.toLocaleString()} sold</p>
          </div>
          <div className="text-right">
            <p className="text-[10px] font-medium uppercase tracking-wide text-zinc-600">Profit</p>
            <p
              className={`text-sm font-semibold tabular-nums ${
                profit === null ? "text-zinc-600" : profit >= 0 ? "text-[var(--accent)]" : "text-rose-400/90"
              }`}
            >
              {profit === null ? "—" : formatMoney(profit)}
            </p>
          </div>
        </div>
      </div>
    </article>
  );
}
