import pino from "pino";

export type AppLogger = pino.Logger;

export function createLogger(level: string): AppLogger {
  return pino({
    level,
    transport:
      process.env.NODE_ENV === "development"
        ? {
            target: "pino-pretty",
            options: { colorize: true },
          }
        : undefined,
  });
}

export function childLogger(
  log: AppLogger,
  bindings: Record<string, string | number | undefined>,
): AppLogger {
  return log.child(bindings);
}
