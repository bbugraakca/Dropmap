import { Worker } from "bullmq";
import { QUEUE_NAMES } from "@repo/config";
import { PrismaClient } from "@repo/db";
import type { ApiEnv } from "./config/load-api-env.js";
import type { AppLogger } from "./lib/logger.js";
import { createRedisConnection } from "./queue/redis-connection.js";
import { createQueues } from "./queue/queues.js";
import { ProductRepository } from "./modules/product/product.repository.js";
import { SellerRepository } from "./modules/seller/seller.repository.js";
import { MatchingRepository } from "./modules/matching/matching.repository.js";
import { MatchingService } from "./modules/matching/matching.service.js";
import { ScraperService } from "./modules/scraper/scraper.service.js";
import { jobPayloadSchema } from "./modules/matching/matching.types.js";
import { onboardSellerJobSchema } from "./modules/seller/onboarding.types.js";

function envInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export type WorkerRuntime = {
  shutdown: () => Promise<void>;
};

export function shouldStartEmbeddedWorker(): boolean {
  const raw = process.env.API_EMBED_WORKER?.trim().toLowerCase();
  if (raw === "0" || raw === "false" || raw === "off") {
    return false;
  }
  if (raw === "1" || raw === "true" || raw === "on") {
    return true;
  }

  const entry = (process.argv[1] ?? "").replaceAll("\\", "/");
  return entry.endsWith("/src/server.ts");
}

export function startWorkerRuntime(input: {
  env: ApiEnv;
  log: AppLogger;
  prisma: PrismaClient;
}): WorkerRuntime {
  const { env, log, prisma } = input;
  const connection = createRedisConnection(env.REDIS_URL);
  const queues = createQueues(connection);

  const sellerRepo = new SellerRepository(prisma);
  const productRepo = new ProductRepository(prisma);
  const matchingRepo = new MatchingRepository(prisma);
  const matchingService = new MatchingService(productRepo, matchingRepo, sellerRepo, log);
  const scraperService = new ScraperService(sellerRepo, productRepo, queues, log);

  const concurrencyMatch = envInt("WORKER_CONCURRENCY_MATCH", 10);
  const concurrencyFetch = envInt("WORKER_CONCURRENCY_FETCH", 10);
  const concurrencyOnboard = envInt("WORKER_CONCURRENCY_ONBOARD", 6);
  const onboardLockDurationMs = envInt("WORKER_ONBOARD_LOCK_MS", 5 * 60_000);

  const workers = [
    new Worker(
      QUEUE_NAMES.MATCH_PRODUCT,
      async (job) => {
        const data = jobPayloadSchema.parse(job.data);
        await matchingService.matchProduct(data.productId, data.traceId);
      },
      { connection, concurrency: concurrencyMatch },
    ),
    new Worker(
      QUEUE_NAMES.FETCH_AMAZON,
      async (job) => {
        const data = jobPayloadSchema.parse(job.data);
        await matchingService.fetchAmazonOnly(data.productId, data.traceId);
      },
      { connection, concurrency: concurrencyFetch },
    ),
    new Worker(
      QUEUE_NAMES.FETCH_EBAY,
      async (job) => {
        const data = jobPayloadSchema.parse(job.data);
        await matchingService.fetchEbayOnly(data.productId, data.traceId);
      },
      { connection, concurrency: concurrencyFetch },
    ),
    new Worker(
      QUEUE_NAMES.ONBOARD_SELLER,
      async (job) => {
        const data = onboardSellerJobSchema.parse(job.data);
        log.info(
          { queue: QUEUE_NAMES.ONBOARD_SELLER, jobId: job.id, sellerId: data.sellerId, traceId: data.traceId },
          "onboard_job_started",
        );
        const result = await scraperService.runSellerOnboard(data.sellerId, data.traceId);
        log.info(
          {
            queue: QUEUE_NAMES.ONBOARD_SELLER,
            jobId: job.id,
            sellerId: data.sellerId,
            traceId: data.traceId,
            upserted: result.upserted,
          },
          "onboard_job_completed",
        );
      },
      { connection, concurrency: concurrencyOnboard, lockDuration: onboardLockDurationMs },
    ),
  ];

  for (const worker of workers) {
    worker.on("failed", (job, err) => {
      log.error(
        {
          jobId: job?.id,
          name: job?.name,
          queue: job?.queueName,
          err: err instanceof Error ? err.message : String(err),
        },
        "worker_job_failed",
      );
    });
  }

  log.info(
    {
      concurrencyOnboard,
      concurrencyMatch,
      concurrencyFetch,
      onboardLockDurationMs,
      queues: Object.values(QUEUE_NAMES),
    },
    "worker_started",
  );

  return {
    shutdown: async () => {
      await Promise.all(workers.map((worker) => worker.close()));
    },
  };
}
