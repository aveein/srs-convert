import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';

interface CodaErrorLike {
  name?: unknown;
  code?: unknown;
  message?: unknown;
  retryable?: unknown;
  retryAfterMs?: unknown;
}

@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(ApiExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const response = http.getResponse<Response>();
    const request = http.getRequest<Request>();

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = exception.getResponse();
      response.status(status).json(
        typeof body === 'string'
          ? {
              statusCode: status,
              error: HttpStatus[status] ?? 'Error',
              message: body,
            }
          : body,
      );
      return;
    }

    const codaError = this.asCodaError(exception);
    if (codaError) {
      const status = this.statusForCodaError(codaError);
      response.status(status).json({
        statusCode: status,
        code: codaError.code,
        message:
          typeof codaError.message === 'string'
            ? codaError.message
            : 'Coda request failed',
        retryable:
          codaError.code === 'QUOTA_EXCEEDED'
            ? false
            : typeof codaError.retryable === 'boolean'
              ? codaError.retryable
              : status === HttpStatus.SERVICE_UNAVAILABLE,
        ...(typeof codaError.retryAfterMs === 'number' &&
        codaError.code !== 'QUOTA_EXCEEDED'
          ? { retryAfterMs: codaError.retryAfterMs }
          : {}),
        path: request.url,
      });
      return;
    }

    this.logger.error('Unhandled API exception');
    response.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      code: 'INTERNAL_ERROR',
      message: 'An unexpected error occurred',
      path: request.url,
    });
  }

  private asCodaError(error: unknown): CodaErrorLike | undefined {
    if (!error || typeof error !== 'object') {
      return undefined;
    }
    const value = error as CodaErrorLike;
    return value.name === 'CodaError' && typeof value.code === 'string'
      ? value
      : undefined;
  }

  private statusForCodaError(error: CodaErrorLike): number {
    switch (error.code) {
      case 'INVALID_URL':
        return HttpStatus.BAD_REQUEST;
      case 'QUOTA_EXCEEDED':
        return HttpStatus.TOO_MANY_REQUESTS;
      case 'UNAUTHORIZED':
      case 'INVALID_TOKEN':
        return HttpStatus.UNAUTHORIZED;
      case 'FORBIDDEN':
        return HttpStatus.FORBIDDEN;
      default:
        return error.retryable === true
          ? HttpStatus.SERVICE_UNAVAILABLE
          : HttpStatus.BAD_GATEWAY;
    }
  }
}
