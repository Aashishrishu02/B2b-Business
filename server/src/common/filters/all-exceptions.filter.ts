import {
  diagnostic,
  missingSchema,
  publicMessage,
  schemaNotice,
} from '../utils/module-errors.js';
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
    const safePath = sanitizeUrlForLog(
      (request.originalUrl ?? request.url).split('?')[0],
    ).replace(/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/gi, ':id');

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
      } else if (missingSchema(exception) || exception.code === 'P2007') {
        statusCode = HttpStatus.SERVICE_UNAVAILABLE;
        error = 'Service Unavailable';
        message = schemaNotice;
        code = 'SCHEMA_NOT_READY';
        this.logger.error(
          `Prisma schema compatibility error ${exception.code} on ${request.method} ${safePath} [requestId=${request.requestId ?? 'none'}]`,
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
          `Unhandled error on ${request.method} ${safePath} [requestId=${request.requestId ?? 'none'}]: ${diagnostic(exception)}`,
        );
      }
    } else {
      this.logger.error(
        `Unknown non-Error exception on ${request.method} ${safePath} [requestId=${request.requestId ?? 'none'}]`,
      );
    }

    const clean = (text: string) =>
      publicMessage(
        text,
        'Request failed. Please try again or contact support.',
      );
    message = Array.isArray(message) ? message.map(clean) : clean(message);
    error = clean(error);
    if (code && !/^[A-Z][A-Z0-9_]{1,60}$/.test(code)) code = undefined;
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
