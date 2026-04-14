import { z } from "zod";

export const onboardSellerJobSchema = z.object({
  sellerId: z.string().min(1),
  traceId: z.string().min(1),
});

export type OnboardSellerJobPayload = z.infer<typeof onboardSellerJobSchema>;
