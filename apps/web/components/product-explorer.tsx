"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState, useTransition } from "react";
import type { PaginatedProducts } from "@/lib/types";
import { ApiRequestError, queueSellerOnboard } from "@/lib/api";
import { ProductCard } from "./product-card";
import { PaginationBar } from "./pagination";

type ProductExplorerProps = {
  sellerId: string;
  initial: PaginatedProducts;
};

export function ProductExplorer({ sellerId, initial }: ProductExplorerProps) {
  const router = useRouter();
  const sp = useSearchParams();
  const [pending, startTransition] = useTransition();
  const [onboardMsg, setOnboardMsg] = useState<string | null>(null);
  const [onboardErr, setOnboardErr] = useState<string | null>(null);
  const [onboardPending, setOnboardPending] = useState(false);
  const [onboardQueued, setOnboardQueued] = useState(false);

  const queuedKey = useMemo(() => `sellerOnboardQueuedUntil:${sellerId}`, [sellerId]);

  useEffect(() => {
    // If products exist, clear any stale queued lock.
    if (initial.total > 0) {
      try {
        localStorage.removeItem(queuedKey);
      } catch {
        // ignore
      }
      setOnboardQueued(false);
      return;
    }

    // Restore queued lock across refresh/navigation.
    try {
      const raw = localStorage.getItem(queuedKey);
      const until = raw ? Number.parseInt(raw, 10) : 0;
      setOnboardQueued(Number.isFinite(until) && until > Date.now());
    } catch {
      setOnboardQueued(false);
    }
  }, [initial.total, queuedKey]);

  useEffect(() => {
    // When queued and no products yet, poll for updates to avoid manual refresh.
    if (!onboardQueued || initial.total > 0) {
      return;
    }
    let cancelled = false;
    const interval = setInterval(() => {
      if (cancelled) return;
      router.refresh();
    }, 5000);
    const stop = setTimeout(() => clearInterval(interval), 60_000);
    return () => {
      cancelled = true;
      clearInterval(interval);
      clearTimeout(stop);
    };
  }, [initial.total, onboardQueued, router]);

  const queryRecord = useMemo(() => {
    const o: Record<string, string | string[] | undefined> = {};
    sp.forEach((v, k) => {
      o[k] = v;
    });
    return o;
  }, [sp]);

  const apply = useCallback(
    (patch: Record<string, string | undefined>) => {
      const next = new URLSearchParams(sp.toString());
      for (const [k, v] of Object.entries(patch)) {
        if (v === undefined || v === "") {
          next.delete(k);
        } else {
          next.set(k, v);
        }
      }
      next.set("page", "1");
      startTransition(() => {
        router.push(`/sellers/${sellerId}?${next.toString()}`);
      });
    },
    [router, sellerId, sp],
  );

  return (
    <div className="space-y-8">
      <div className="rounded-2xl border border-white/[0.06] bg-[var(--surface)] p-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="text-[11px] font-medium uppercase tracking-wider text-zinc-600">
            Sort
            <select
              className="mt-1.5 w-full rounded-xl border border-white/[0.08] bg-[#0c0c0e] px-3 py-2 text-sm text-zinc-200 outline-none focus:border-[var(--accent)]/35"
              defaultValue={sp.get("sort") ?? "sales"}
              onChange={(e) => apply({ sort: e.target.value })}
            >
              <option value="sales">Sales</option>
              <option value="profit">Profit</option>
              <option value="updatedAt">Updated</option>
            </select>
          </label>
          <label className="text-[11px] font-medium uppercase tracking-wider text-zinc-600">
            Order
            <select
              className="mt-1.5 w-full rounded-xl border border-white/[0.08] bg-[#0c0c0e] px-3 py-2 text-sm text-zinc-200 outline-none focus:border-[var(--accent)]/35"
              defaultValue={sp.get("order") ?? "desc"}
              onChange={(e) => apply({ order: e.target.value })}
            >
              <option value="desc">High → low</option>
              <option value="asc">Low → high</option>
            </select>
          </label>
          <label className="text-[11px] font-medium uppercase tracking-wider text-zinc-600">
            Min sales
            <input
              className="mt-1.5 w-full rounded-xl border border-white/[0.08] bg-[#0c0c0e] px-3 py-2 text-sm text-zinc-200"
              defaultValue={sp.get("minSales") ?? ""}
              inputMode="numeric"
              placeholder="0"
              onBlur={(e) => apply({ minSales: e.target.value.trim() || undefined })}
            />
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="text-[11px] font-medium uppercase tracking-wider text-zinc-600">
              Min $
              <input
                className="mt-1.5 w-full rounded-xl border border-white/[0.08] bg-[#0c0c0e] px-3 py-2 text-sm text-zinc-200"
                defaultValue={sp.get("minPrice") ?? ""}
                inputMode="decimal"
                placeholder="0"
                onBlur={(e) => apply({ minPrice: e.target.value.trim() || undefined })}
              />
            </label>
            <label className="text-[11px] font-medium uppercase tracking-wider text-zinc-600">
              Max $
              <input
                className="mt-1.5 w-full rounded-xl border border-white/[0.08] bg-[#0c0c0e] px-3 py-2 text-sm text-zinc-200"
                defaultValue={sp.get("maxPrice") ?? ""}
                inputMode="decimal"
                placeholder="∞"
                onBlur={(e) => apply({ maxPrice: e.target.value.trim() || undefined })}
              />
            </label>
          </div>
        </div>
        {pending ? <p className="mt-3 text-xs text-zinc-600">Updating…</p> : null}
      </div>

      {initial.total === 0 ? (
        <div className="rounded-2xl border border-white/[0.06] bg-[var(--surface)] px-5 py-8 text-sm">
          <p className="font-medium text-zinc-300">No products yet</p>
          <p className="mt-2 text-xs leading-relaxed text-zinc-600">
            Imports run in the background worker (
            <code className="rounded bg-black/50 px-1 py-0.5 text-[11px]">pnpm --filter api run worker</code>
            ). Start it, then queue again.
          </p>
          <div className="mt-5 flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={onboardPending || onboardQueued}
              onClick={() => {
                if (onboardPending || onboardQueued) {
                  return;
                }
                setOnboardErr(null);
                setOnboardMsg(null);
                setOnboardPending(true);
                void queueSellerOnboard(sellerId)
                  .then((r) => {
                    setOnboardMsg(r.message);
                    // Lock the button after a successful queue to prevent duplicate jobs.
                    // It will unlock on a full page reload/navigation, or when products exist (this component unmounts).
                    setOnboardQueued(true);
                    try {
                      // Keep locked for 10 minutes to prevent repeated queue spam on refresh.
                      localStorage.setItem(queuedKey, String(Date.now() + 10 * 60_000));
                    } catch {
                      // ignore
                    }
                    router.refresh();
                  })
                  .catch((e) => {
                    setOnboardErr(e instanceof ApiRequestError ? e.message : "Request failed");
                  })
                  .finally(() => {
                    setOnboardPending(false);
                  });
              }}
              className="rounded-full bg-[var(--accent)] px-5 py-2 text-xs font-semibold text-zinc-950 hover:brightness-110 disabled:opacity-40"
            >
              {onboardPending ? "Queueing…" : onboardQueued ? "Queued" : "Queue import"}
            </button>
            {onboardMsg ? <span className="text-xs text-[var(--accent)]/90">{onboardMsg}</span> : null}
            {onboardErr ? <span className="text-xs text-rose-400/90">{onboardErr}</span> : null}
          </div>
        </div>
      ) : (
        <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
          {initial.items.map((p) => (
            <ProductCard key={p.id} product={p} />
          ))}
        </div>
      )}

      <PaginationBar
        basePath={`/sellers/${sellerId}`}
        searchParams={queryRecord}
        page={initial.page}
        totalPages={initial.totalPages}
      />
    </div>
  );
}
