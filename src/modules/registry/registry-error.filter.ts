import {
  ArgumentsHost,
  Catch,
  HttpException,
  type ExceptionFilter,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Response } from 'express';
@Catch()
export class RegistryErrorFilter implements ExceptionFilter {
  catch(error: unknown, host: ArgumentsHost) {
    const response = host.switchToHttp().getResponse<Response>();
    let status = 500,
      message = 'An unexpected error occurred.',
      code = 'INTERNAL_ERROR';
    if (error instanceof HttpException) {
      status = error.getStatus();
      const body = error.getResponse();
      if (typeof body === 'string') message = body;
      else if ('message' in body) {
        const m = (body as { message: unknown }).message;
        message = Array.isArray(m) ? m.join('; ') : String(m);
      }
      code =
        (
          {
            400: 'VALIDATION_ERROR',
            401: 'UNAUTHORIZED',
            403: 'FORBIDDEN',
            404: 'NOT_FOUND',
            409: 'CONFLICT',
            413: 'FILE_TOO_LARGE',
            422: 'UNPROCESSABLE_ENTITY',
            429: 'TOO_MANY_REQUESTS',
            503: 'UNAVAILABLE',
          } as Record<number, string>
        )[status] ?? 'HTTP_ERROR';
    } else if (error && typeof error === 'object' && 'code' in error) {
      const meta =
        'meta' in error
          ? (error.meta as
              | {
                  code?: string;
                  driverAdapterError?: { cause?: { originalCode?: string } };
                }
              | undefined)
          : undefined;
      const databaseCode =
        error.code === 'P2010'
          ? (meta?.code ?? meta?.driverAdapterError?.cause?.originalCode)
          : error.code;
      if (databaseCode === '23505' || databaseCode === 'P2002') {
        status = 409;
        code = 'DUPLICATE_RECORD';
        message =
          'Serial, name, or operation already exists. Refresh before retrying.';
      } else if (
        databaseCode === '23503' ||
        databaseCode === 'P2003' ||
        databaseCode === '23514' ||
        databaseCode === '22P02' ||
        databaseCode === '23502'
      ) {
        status = 400;
        code = 'INVALID_REFERENCE';
        message =
          'Check required fields and catalog references within your organization.';
      } else {
        status = 503;
        code = 'DATABASE_UNAVAILABLE';
        message = 'Database unavailable. Check configuration and retry.';
      }
    }
    response
      .status(status)
      .json({ statusCode: status, code, message, requestId: randomUUID() });
  }
}
