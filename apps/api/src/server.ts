import "./load-env.js";
import { PrismaClient } from "@repo/db";
import { loadApiEnv, type ApiEnv } from "./config/load-api-env.js";
import { createLogger } from "./lib/logger.js";
import { createRedisConnection } from "./queue/redis-connection.js";
import { createQueues } from "./queue/queues.js";
import { SellerRepository } from "./modules/seller/seller.repository.js";
import { ProductRepository } from "./modules/product/product.repository.js";
import { SellerService } from "./modules/seller/seller.service.js";
import { ProductService } from "./modules/product/product.service.js";
import { ScraperService } from "./modules/scraper/scraper.service.js";
import { buildApp } from "./app.js";
import { shouldStartEmbeddedWorker, startWorkerRuntime, type WorkerRuntime } from "./worker-runtime.js";

async function main(): Promise<void> {
  let env: ApiEnv;
  try {
    env = loadApiEnv();
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error(
      "Env validation failed. Set DATABASE_URL and REDIS_URL in repo root .env (see .env.example).",
      e,
    );
    process.exit(1);
    return;
  }

  const log = createLogger(env.LOG_LEVEL);
  const prisma = new PrismaClient();
  const redis = createRedisConnection(env.REDIS_URL);
  const queues = createQueues(redis);

  const sellerRepo = new SellerRepository(prisma);
  const productRepo = new ProductRepository(prisma);
  const sellerService = new SellerService(sellerRepo);
  const productService = new ProductService(productRepo);
  const scraperService = new ScraperService(sellerRepo, productRepo, queues, log);

  const app = await buildApp({
    logger: log,
    sellerService,
    productService,
    scraperService,
    queues,
  });
  let embeddedWorker: WorkerRuntime | null = null;

  const shutdown = async (signal: string): Promise<void> => {
    log.info({ signal }, "api_shutting_down");
    if (embeddedWorker) {
      await embeddedWorker.shutdown();
    }
    await app.close();
    await prisma.$disconnect();
    process.exit(0);
  };

  process.on("SIGINT", () => {
    void shutdown("SIGINT");
  });
  process.on("SIGTERM", () => {
    void shutdown("SIGTERM");
  });

  await app.listen({ port: env.PORT, host: env.HOST });
  if (shouldStartEmbeddedWorker()) {
    embeddedWorker = startWorkerRuntime({ env, log, prisma });
    log.info({ mode: "embedded" }, "api_worker_attached");
  }
  log.info({ port: env.PORT, host: env.HOST }, "api_started");
}

main().catch((err) => {
  // eslint-disable-next-line no-console
  console.error(err);
  process.exit(1);
});
