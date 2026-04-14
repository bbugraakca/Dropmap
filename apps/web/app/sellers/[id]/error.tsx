"use client";

export default function SellerProductsError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main className="mx-auto max-w-5xl px-5 py-16">
      <div className="rounded-2xl border border-rose-500/20 bg-rose-500/5 px-5 py-4 text-sm text-rose-200/90">
        <p className="font-medium">Couldn&apos;t load this seller.</p>
        <p className="mt-1 text-xs text-rose-200/70">{error.message}</p>
        <button
          type="button"
          onClick={() => reset()}
          className="mt-4 rounded-full bg-rose-500/20 px-4 py-2 text-xs font-medium text-rose-100 ring-1 ring-rose-500/30 hover:bg-rose-500/30"
        >
          Retry
        </button>
      </div>
    </main>
  );
}
