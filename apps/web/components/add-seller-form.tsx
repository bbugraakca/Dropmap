"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { ApiRequestError, createSeller } from "@/lib/api";
import { revalidateSellers } from "@/lib/actions";

export function AddSellerForm() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [profileUrl, setProfileUrl] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const submit = (): void => {
    setError(null);
    setDone(null);
    startTransition(async () => {
      try {
        const res = await createSeller({
          profileUrl: profileUrl.trim(),
          name: name.trim() || undefined,
        });
        setDone(res.message);
        setProfileUrl("");
        setName("");
        await revalidateSellers();
        router.refresh();
      } catch (e) {
        setError(e instanceof ApiRequestError ? e.message : "Request failed");
      }
    });
  };

  return (
    <section className="rounded-2xl border border-white/[0.06] bg-[var(--surface)] p-5 sm:p-6">
      <div className="mb-5">
        <h2 className="text-sm font-medium text-zinc-100">New seller</h2>
        <p className="mt-1 text-xs leading-relaxed text-zinc-600">
          Paste an eBay store or profile URL. Top listings import in the background.
        </p>
      </div>
      <div className="flex flex-col gap-3">
        <label className="block">
          <span className="sr-only">Store URL</span>
          <input
            className="w-full rounded-xl border border-white/[0.08] bg-[#0c0c0e] px-4 py-3 text-sm text-zinc-100 placeholder:text-zinc-600 outline-none ring-0 transition focus:border-[var(--accent)]/40 focus:ring-1 focus:ring-[var(--accent)]/25"
            placeholder="https://www.ebay.com/str/…"
            value={profileUrl}
            onChange={(e) => setProfileUrl(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && profileUrl.trim() && submit()}
          />
        </label>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <label className="block flex-1">
            <span className="sr-only">Display name</span>
            <input
              className="w-full rounded-xl border border-white/[0.06] bg-[#0c0c0e] px-4 py-2.5 text-sm text-zinc-300 placeholder:text-zinc-700 outline-none focus:border-white/[0.12]"
              placeholder="Label (optional)"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <button
            type="button"
            disabled={pending || !profileUrl.trim()}
            onClick={() => submit()}
            className="shrink-0 rounded-full bg-[var(--accent)] px-6 py-2.5 text-sm font-semibold text-zinc-950 transition hover:brightness-110 disabled:opacity-35"
          >
            {pending ? "Adding…" : "Add"}
          </button>
        </div>
      </div>
      {error ? (
        <p className="mt-3 text-xs text-rose-400/90" role="alert">
          {error}
        </p>
      ) : null}
      {done ? (
        <p className="mt-3 text-xs text-[var(--accent)]/90" role="status">
          {done}
        </p>
      ) : null}
    </section>
  );
}
