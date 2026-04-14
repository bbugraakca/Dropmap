import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import type { AppQueues } from "../../queue/queues.js";
import { enqueueMatchProduct } from "../../queue/queues.js";

const productIdParamsSchema = z.object({
  id: z.string().min(1),
});

export function registerMatchingRoutes(app: FastifyInstance, queues: AppQueues): void {
  app.post("/products/:id/match", async (request) => {
    const { id } = productIdParamsSchema.parse(request.params);
    await enqueueMatchProduct(queues, { productId: id, traceId: randomUUID() });
    return { enqueued: true, productId: id };
  });
}
