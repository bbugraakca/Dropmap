import { z } from "zod";

export const matchProductBodySchema = z.object({
  productId: z.string().min(1),
});

export const jobPayloadSchema = z.object({
  productId: z.string().min(1),
  traceId: z.string().min(1),
});

export type MatchJobPayload = z.infer<typeof jobPayloadSchema>;
