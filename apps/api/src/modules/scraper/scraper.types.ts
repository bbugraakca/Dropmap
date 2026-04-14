import { z } from "zod";

export const discoverBodySchema = z.object({
  query: z.string().min(1),
});

export const sellerIdParamsSchema = z.object({
  id: z.string().min(1),
});
