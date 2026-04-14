import Link from "next/link";

type PaginationProps = {
  basePath: string;
  searchParams: Record<string, string | string[] | undefined>;
  page: number;
  totalPages: number;
};

function buildHref(basePath: string, searchParams: PaginationProps["searchParams"], nextPage: number): string {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(searchParams)) {
    if (v === undefined) {
      continue;
    }
    if (Array.isArray(v)) {
      v.forEach((x) => qs.append(k, x));
    } else if (k !== "page") {
      qs.set(k, v);
    }
  }
  qs.set("page", String(nextPage));
  const q = qs.toString();
  return q ? `${basePath}?${q}` : `${basePath}?page=${nextPage}`;
}

export function PaginationBar({ basePath, searchParams, page, totalPages }: PaginationProps) {
  if (totalPages <= 1) {
    return null;
  }

  const prev = Math.max(1, page - 1);
  const next = Math.min(totalPages, page + 1);

  return (
    <div className="flex items-center justify-between gap-4 pt-10 text-xs text-zinc-600">
      <p>
        <span className="tabular-nums text-zinc-400">{page}</span>
        <span className="mx-1.5 text-zinc-700">/</span>
        <span className="tabular-nums text-zinc-400">{totalPages}</span>
      </p>
      <div className="flex gap-2">
        <Link
          aria-disabled={page <= 1}
          className={`rounded-full px-4 py-2 ring-1 ring-white/[0.08] ${
            page <= 1 ? "pointer-events-none opacity-35" : "hover:bg-white/[0.05] hover:text-zinc-300"
          }`}
          href={buildHref(basePath, searchParams, prev)}
        >
          Prev
        </Link>
        <Link
          aria-disabled={page >= totalPages}
          className={`rounded-full px-4 py-2 ring-1 ring-white/[0.08] ${
            page >= totalPages ? "pointer-events-none opacity-35" : "hover:bg-white/[0.05] hover:text-zinc-300"
          }`}
          href={buildHref(basePath, searchParams, next)}
        >
          Next
        </Link>
      </div>
    </div>
  );
}
