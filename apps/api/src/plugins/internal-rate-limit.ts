import type { FastifyInstance, FastifyRequest } from "fastify";
import fp from "fastify-plugin";
import rateLimit from "@fastify/rate-limit";

function isInternalPath(req: FastifyRequest): boolean {
  const path = req.url.split("?")[0] ?? "";
  return path.startsWith("/internal");
}

/**
 * Scraping triggers are expensive; only /internal/* is limited so public reads stay fast.
 */
export default fp(
  async (fastify: FastifyInstance) => {
    await fastify.register(rateLimit, {
      global: true,
      max: 30,
      timeWindow: "1 minute",
      allowList: (req) => !isInternalPath(req),
    });
  },
  { name: "internal-rate-limit" },
);
