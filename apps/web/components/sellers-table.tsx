"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { SellerRow } from "@/lib/types";
import { DeleteSellerButton } from "@/components/delete-seller-button";

export function SellersTable({ items }: { items: SellerRow[] }) {
  const [rows, setRows] = useState(items);
  useEffect(() => {
    setRows(items);
  }, [items]);

  if (rows.length === 0) {
    return (
      <div className="rounded-2xl border border-white/[0.06] bg-[var(--surface)] px-8 py-14 text-center">
        <p className="text-sm text-zinc-500">No sellers yet.</p>
        <p className="mt-2 text-xs text-zinc-600">Add a store URL above to get started.</p>
      </div>
    );
  }

  return (
    <ul className="overflow-hidden rounded-2xl border border-white/[0.06] bg-[var(--surface)]">
      {rows.map((s) => (
        <li
          key={s.id}
          className="flex flex-col gap-3 border-b border-white/[0.04] px-4 py-4 transition last:border-0 sm:flex-row sm:items-center sm:justify-between sm:gap-4 sm:px-5"
        >
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <span className="font-medium text-zinc-100">{s.name}</span>
              <span className="text-[11px] font-medium uppercase tracking-wider text-zinc-600">{s.platform}</span>
            </div>
            <p className="mt-1 truncate text-xs text-zinc-600">
              <a
                href={s.profileUrl}
                target="_blank"
                rel="noreferrer"
                className="hover:text-[var(--accent)] hover:underline"
              >
                {s.profileUrl}
              </a>
            </p>
            <div className="mt-2 flex gap-4 text-xs tabular-nums text-zinc-500">
              <span>{s.totalListings.toLocaleString()} listings</span>
              <span>{s.estimatedSales === null ? "—" : `${s.estimatedSales.toLocaleString()} est.`}</span>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1 sm:gap-2">
            <Link
              href={`/sellers/${s.id}`}
              className="rounded-full bg-white/[0.06] px-4 py-2 text-xs font-medium text-zinc-200 ring-1 ring-white/[0.08] transition hover:bg-white/[0.1]"
            >
              Open
            </Link>
            <DeleteSellerButton
              sellerId={s.id}
              sellerName={s.name}
              variant="icon"
              onDeleted={() => setRows((prev) => prev.filter((p) => p.id !== s.id))}
            />
          </div>
        </li>
      ))}
    </ul>
  );
}
