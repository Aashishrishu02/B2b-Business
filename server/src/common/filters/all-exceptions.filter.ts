import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Response } from 'express';
import { Prisma } from '../../generated/prisma/client.js';
import type { ApiErrorResponse } from '../types/api-response.types.js';
import type { RequestWithContext } from '../types/auth.types.js';
import { sanitizeUrlForLog } from '../utils/url-log.util.js';

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<RequestWithContext>();
    const safePath = sanitizeUrlForLog(request.originalUrl ?? request.url);

    let statusCode = HttpStatus.INTERNAL_SERVER_ERROR;
    let error = 'Internal Server Error';
    let code: string | undefined;
    let message: string | string[] = 'An unexpected internal error occurred';

    if (exception instanceof HttpException) {
      statusCode = exception.getStatus();
      const exceptionResponse = exception.getResponse();

      if (typeof exceptionResponse === 'string') {
        message = exceptionResponse;
        error = exception.name;
      } else if (
        typeof exceptionResponse === 'object' &&
        exceptionResponse !== null
      ) {
        const body = exceptionResponse as Record<string, unknown>;
        if (typeof body.message === 'string' || Array.isArray(body.message)) {
          message = body.message as string | string[];
        } else {
          message = exception.message;
        }
        if (typeof body.error === 'string') {
          error = body.error;
        } else {
          error = exception.name;
        }
        if (typeof body.code === 'string') {
          code = body.code;
        }
      }
    } else if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      if (exception.code === 'P2002') {
        statusCode = HttpStatus.CONFLICT;
        error = 'Conflict';
        message = 'A record with the provided unique identifier already exists';
      } else if (exception.code === 'P2025') {
        statusCode = HttpStatus.NOT_FOUND;
        error = 'Not Found';
        message = 'Requested record was not found';
      } else if (exception.code === 'P2003') {
        statusCode = HttpStatus.BAD_REQUEST;
        error = 'Bad Request';
        message = 'Invalid reference provided';
      } else if (exception.code === 'P2022' || exception.code === 'P2007') {
        statusCode = HttpStatus.SERVICE_UNAVAILABLE;
        error = 'Service Unavailable';
        message = 'Database schema requires pending migration updates';
        this.logger.error(
          `Prisma schema compatibility error ${exception.code} on ${request.method} ${safePath} [requestId=${request.requestId ?? 'none'}]: ${JSON.stringify(exception.meta ?? {})}`,
        );
      } else {
        this.logger.error(
          `Prisma error ${exception.code} on ${request.method} ${safePath} [requestId=${request.requestId ?? 'none'}]`,
        );
      }
    } else if (exception instanceof Error) {
      const bodyParserStatus =
        'status' in exception &&
        typeof (exception as { status?: unknown }).status === 'number'
          ? (exception as { status: number }).status
          : null;
      const bodyParserType =
        'type' in exception &&
        typeof (exception as { type?: unknown }).type === 'string'
          ? (exception as { type: string }).type
          : null;

      if (bodyParserType === 'entity.too.large' || bodyParserStatus === 413) {
        statusCode = HttpStatus.PAYLOAD_TOO_LARGE;
        error = 'Payload Too Large';
        message = 'Request payload exceeds maximum allowed size';
      } else if (
        bodyParserType === 'entity.parse.failed' ||
        (exception instanceof SyntaxError && bodyParserStatus === 400)
      ) {
        statusCode = HttpStatus.BAD_REQUEST;
        error = 'Bad Request';
        message = 'Malformed JSON request payload';
      } else {
        this.logger.error(
          `Unhandled error on ${request.method} ${safePath} [requestId=${request.requestId ?? 'none'}]: ${exception.message}`,
          exception.stack,
        );
      }
    } else {
      this.logger.error(
        `Unknown non-Error exception on ${request.method} ${safePath} [requestId=${request.requestId ?? 'none'}]`,
      );
    }

    const payload: ApiErrorResponse = {
      success: false,
      statusCode,
      error,
      ...(code ? { code } : {}),
      message,
      path: safePath,
      timestamp: new Date().toISOString(),
      ...(request.requestId ? { requestId: request.requestId } : {}),
    };

    response.status(statusCode).json(payload);
  }
}
