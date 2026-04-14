import Link from "next/link";
import { AddSellerForm } from "@/components/add-seller-form";
import { SellersTable } from "@/components/sellers-table";
import { PaginationBar } from "@/components/pagination";
import { ApiRequestError, fetchSellers } from "@/lib/api";

export default async function SellersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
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
    qs.set("limit", "20");
  }

  let data;
  let errorMessage: string | undefined;
  try {
    data = await fetchSellers(qs);
  } catch (e) {
    errorMessage = e instanceof ApiRequestError ? e.message : "Failed to load sellers";
    data = { items: [], page: 1, limit: 20, total: 0, totalPages: 1 };
  }

  return (
    <main className="mx-auto max-w-5xl px-5 pb-16 pt-10">
      <header className="mb-10 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-[11px] font-medium uppercase tracking-[0.25em] text-zinc-600">Catalog</p>
          <h1 className="mt-2 text-2xl font-semibold tracking-tight text-zinc-50">Sellers</h1>
          <p className="mt-2 max-w-md text-sm leading-relaxed text-zinc-600">
            Track eBay stores, imported SKUs, and cross-listing matches.
          </p>
        </div>
        <Link
          href="/sellers?page=1&limit=20"
          className="self-start text-xs text-zinc-600 underline-offset-4 hover:text-zinc-400 hover:underline"
        >
          Reset
        </Link>
      </header>

      {errorMessage ? (
        <div className="mb-8 rounded-2xl border border-rose-500/20 bg-rose-500/5 px-4 py-3 text-sm text-rose-200/90">
          {errorMessage}. Check{" "}
          <code className="rounded bg-black/40 px-1.5 py-0.5 text-[11px]">NEXT_PUBLIC_API_URL</code>.
        </div>
      ) : null}

      <div className="mb-10">
        <AddSellerForm />
      </div>

      <SellersTable items={data.items} />

      <PaginationBar basePath="/sellers" searchParams={sp} page={data.page} totalPages={data.totalPages} />
    </main>
  );
}
