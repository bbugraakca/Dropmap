import type { ConnectionOptions } from "bullmq";

/**
 * BullMQ can construct its own ioredis client from options; avoids brittle default-import typing under NodeNext.
 */
export function createRedisConnection(url: string): ConnectionOptions {
  const u = new URL(url);
  const isTls = u.protocol === "rediss:";
  return {
    host: u.hostname,
    port: Number(u.port || 6379),
    username: u.username || undefined,
    password: u.password || undefined,
    maxRetriesPerRequest: null,
    ...(isTls ? { tls: {} } : {}),
  };
}
