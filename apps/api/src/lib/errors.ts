import { ErrorCodes, type ErrorCode } from "@repo/utils";

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly httpStatus: number;
  readonly details?: unknown;

  constructor(code: ErrorCode, message: string, httpStatus: number, details?: unknown) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.httpStatus = httpStatus;
    this.details = details;
  }
}

export function notFound(resource: string): AppError {
  return new AppError(ErrorCodes.NOT_FOUND, `${resource} not found`, 404);
}

export function validationError(message: string, details?: unknown): AppError {
  return new AppError(ErrorCodes.VALIDATION_FAILED, message, 400, details);
}

export function unauthorized(message: string): AppError {
  return new AppError(ErrorCodes.UNAUTHORIZED, message, 401);
}
