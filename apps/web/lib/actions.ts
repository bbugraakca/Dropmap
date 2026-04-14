"use server";

import { revalidateTag } from "next/cache";

export async function revalidateSellers(): Promise<void> {
  revalidateTag("sellers");
}
