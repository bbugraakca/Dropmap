"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ApiRequestError, deleteSeller } from "@/lib/api";
import { revalidateSellers } from "@/lib/actions";

type DeleteSellerButtonProps = {
  sellerId: string;
  sellerName: string;
  /** Table row: icon only. Page: text button. */
  variant?: "icon" | "text";
  /** After delete, e.g. `/sellers` when deleting from detail page. Otherwise only refresh. */
  redirectTo?: string;
  /** Optional optimistic callback for list UIs. */
  onDeleted?: () => void;
};

export function DeleteSellerButton({
  sellerId,
  sellerName,
  variant = "icon",
  redirectTo,
  onDeleted,
}: DeleteSellerButtonProps) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [open, setOpen] = useState(false);

  const runDelete = (): void => {
    setPending(true);
    void deleteSeller(sellerId)
      .then(async () => {
        setOpen(false);
        onDeleted?.();
        await revalidateSellers();
        if (redirectTo) {
          router.push(redirectTo);
        }
        router.refresh();
      })
      .catch((e) => {
        alert(e instanceof ApiRequestError ? e.message : "Could not delete seller");
      })
      .finally(() => {
        setPending(false);
      });
  };

  return (
    <>
      {variant === "icon" ? (
        <button
          type="button"
          title="Remove seller"
          aria-label={`Remove seller ${sellerName}`}
          disabled={pending}
          onClick={() => setOpen(true)}
          className="rounded-lg p-2 text-zinc-500 transition hover:bg-white/[0.06] hover:text-rose-400 disabled:opacity-40"
        >
          <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M14.74 9l-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 01-2.244 2.077H8.084a2.25 2.25 0 01-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 00-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 013.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 00-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 00-7.5 0"
            />
          </svg>
        </button>
      ) : (
        <button
          type="button"
          disabled={pending}
          onClick={() => setOpen(true)}
          className="rounded-full border border-white/[0.08] px-4 py-2 text-xs font-medium text-zinc-400 transition hover:border-rose-500/30 hover:text-rose-300 disabled:opacity-40"
        >
          Remove seller
        </button>
      )}

      {open ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-seller-title"
            className="w-full max-w-sm rounded-2xl border border-white/[0.08] bg-zinc-950 p-6 shadow-2xl"
          >
            <h2 id="delete-seller-title" className="text-base font-medium text-zinc-100">
              Remove seller?
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-zinc-500">
              <span className="text-zinc-300">{sellerName}</span> and all imported products for this seller will be
              deleted. This cannot be undone.
            </p>
            <div className="mt-6 flex justify-end gap-2">
              <button
                type="button"
                className="rounded-full px-4 py-2 text-sm text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-200"
                onClick={() => setOpen(false)}
                disabled={pending}
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={pending}
                onClick={() => runDelete()}
                className="rounded-full bg-rose-500/90 px-4 py-2 text-sm font-medium text-white hover:bg-rose-500 disabled:opacity-40"
              >
                {pending ? "Removing…" : "Delete"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
