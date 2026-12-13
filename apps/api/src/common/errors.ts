import { HttpStatus } from '@nestjs/common';

export class AppError extends Error {
  constructor(
    public readonly code: string,
    public readonly status: number,
    message: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
  }
}

export const Errors = {
  validation: (details: Record<string, unknown>) => new AppError('VALIDATION_FAILED', HttpStatus.BAD_REQUEST, 'Request validation failed', details),
  unauthenticated: (msg = 'Authentication required') => new AppError('UNAUTHENTICATED', HttpStatus.UNAUTHORIZED, msg),
  invalidCredentials: () => new AppError('INVALID_CREDENTIALS', HttpStatus.UNAUTHORIZED, 'Email or password is incorrect'),
  forbidden: (msg = 'You do not have permission to perform this action') => new AppError('FORBIDDEN', HttpStatus.FORBIDDEN, msg),
  /** Used for resources outside the actor's scope as well, so their existence is not revealed. */
  notFound: (what = 'Resource') => new AppError('NOT_FOUND', HttpStatus.NOT_FOUND, `${what} not found`),
  conflict: (msg: string, details?: Record<string, unknown>) => new AppError('CONFLICT', HttpStatus.CONFLICT, msg, details),
  rateLimited: (retryAfterSec: number) => new AppError('RATE_LIMITED', HttpStatus.TOO_MANY_REQUESTS, 'Too many requests, try again later', { retryAfterSec }),
  stepUpRequired: () => new AppError('STEP_UP_REQUIRED', HttpStatus.FORBIDDEN, 'Confirm your identity to continue'),
  reasonRequired: () => new AppError('REASON_REQUIRED', HttpStatus.BAD_REQUEST, 'A reason is required for this action'),
  custom: (code: string, status: number, msg: string, details?: Record<string, unknown>) => new AppError(code, status, msg, details),
};
