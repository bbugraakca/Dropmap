import { loadEnv } from "@repo/config";
import { z } from "zod";

const apiEnvSchema = z.object({
  PORT: z.coerce.number().default(3001),
  HOST: z.string().default("0.0.0.0"),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),
});

export type ApiEnv = z.infer<typeof apiEnvSchema> & ReturnType<typeof loadEnv>;

export function loadApiEnv(): ApiEnv {
  const base = loadEnv();
  const parsed = apiEnvSchema.parse(process.env);
  return { ...base, ...parsed };
}
