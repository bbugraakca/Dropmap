import type { FastifyInstance } from "fastify";
import fp from "fastify-plugin";
import { ZodError } from "zod";
import { AppError } from "../lib/errors.js";
import { ErrorCodes } from "@repo/utils";

export default fp(
  async (fastify: FastifyInstance) => {
    fastify.setErrorHandler((error, _request, reply) => {
      if (error instanceof ZodError) {
        return reply.status(400).send({
          error: {
            code: ErrorCodes.VALIDATION_FAILED,
            message: "Validation failed",
            details: error.flatten(),
          },
        });
      }

      if (error instanceof AppError) {
        fastify.log.warn({ err: error, code: error.code }, error.message);
        return reply.status(error.httpStatus).send({
          error: {
            code: error.code,
            message: error.message,
            details: error.details,
          },
        });
      }

      const msg = error instanceof Error ? error.message : "Internal error";
      fastify.log.error({ err: error }, msg);
      return reply.status(500).send({
        error: {
          code: ErrorCodes.INTERNAL_ERROR,
          message: msg,
        },
      });
    });
  },
  { name: "error-handler" },
);
