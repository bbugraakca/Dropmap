import Link from "next/link";

export function SiteHeader() {
  return (
    <header className="border-b border-white/[0.06]">
      <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-5 py-5">
        <Link href="/sellers" className="group flex items-baseline gap-2">
          <span className="text-[15px] font-semibold tracking-tight text-zinc-100">Dropmap</span>
          <span className="hidden text-[11px] font-medium uppercase tracking-[0.2em] text-zinc-600 sm:inline">
            scout
          </span>
        </Link>
        <nav className="flex items-center gap-1 text-[13px]">
          <Link
            href="/sellers"
            className="rounded-full px-3 py-1.5 text-zinc-500 transition hover:bg-white/[0.05] hover:text-zinc-300"
          >
            Sellers
          </Link>
        </nav>
      </div>
    </header>
  );
}
