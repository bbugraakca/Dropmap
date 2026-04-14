export default function SellerProductsLoading() {
  return (
    <main className="mx-auto max-w-5xl px-5 py-16">
      <div className="mb-10 h-7 w-48 animate-pulse rounded-lg bg-white/[0.06]" />
      <div className="mb-8 h-20 animate-pulse rounded-2xl bg-white/[0.04]" />
      <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="h-96 animate-pulse rounded-2xl bg-white/[0.04]" />
        ))}
      </div>
    </main>
  );
}
