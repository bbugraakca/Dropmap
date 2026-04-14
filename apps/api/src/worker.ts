import "./load-env.js";
import { PrismaClient } from "@repo/db";
import { loadApiEnv, type ApiEnv } from "./config/load-api-env.js";
import { createLogger } from "./lib/logger.js";
import { startWorkerRuntime } from "./worker-runtime.js";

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

  process.on("unhandledRejection", (reason) => {
    log.error(
      { err: reason instanceof Error ? reason.message : String(reason) },
      "worker_unhandled_rejection",
    );
  });
  process.on("uncaughtException", (err) => {
    log.error({ err: err.message }, "worker_uncaught_exception");
    // Uncaught exceptions leave process in unknown state; crash fast.
    process.exit(1);
  });

  const prisma = new PrismaClient();
  const runtime = startWorkerRuntime({ env, log, prisma });

  const shutdown = async (): Promise<void> => {
    await runtime.shutdown();
    await prisma.$disconnect();
  };

  process.on("SIGINT", () => {
    void shutdown().then(() => process.exit(0));
  });
  process.on("SIGTERM", () => {
    void shutdown().then(() => process.exit(0));
  });

}

main().catch((err) => {
  // eslint-disable-next-line no-console
  console.error(err);
  process.exit(1);
});
