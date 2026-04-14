import { ErrorCodes, type ErrorCode } from "@repo/utils";

export type ScraperError = {
  code: ErrorCode;
  message: string;
  cause?: unknown;
};

export function scraperError(
  code: ErrorCode,
  message: string,
  cause?: unknown,
): ScraperError {
  return { code, message, cause };
}

export { ErrorCodes };
