import {
  CallHandler,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NestInterceptor,
} from '@nestjs/common';
import type { Response } from 'express';
import { Observable, tap } from 'rxjs';
import type { RequestWithContext } from '../types/auth.types.js';
import { sanitizeUrlForLog } from '../utils/url-log.util.js';

@Injectable()
export class RequestLoggingInterceptor implements NestInterceptor {
  private readonly logger = new Logger('HTTP');

  intercept(
    context: ExecutionContext,
    next: CallHandler<unknown>,
  ): Observable<unknown> {
    if (context.getType() !== 'http') {
      return next.handle();
    }

    const request = context.switchToHttp().getRequest<RequestWithContext>();
    const response = context.switchToHttp().getResponse<Response>();
    const startedAt = performance.now();

    return next.handle().pipe(
      tap({
        next: () => {
          const durationMs = Math.round(performance.now() - startedAt);
          this.logRequest(request, response.statusCode, durationMs);
        },
        error: (err: unknown) => {
          const durationMs = Math.round(performance.now() - startedAt);
          const statusCode = this.resolveLoggedStatusCode(err);
          this.logRequest(request, statusCode, durationMs);
        },
      }),
    );
  }

  private resolveLoggedStatusCode(err: unknown): number {
    if (err instanceof HttpException) {
      return err.getStatus();
    }
    if (err instanceof Error) {
      const bodyParserStatus =
        'status' in err &&
        typeof (err as { status?: unknown }).status === 'number'
          ? (err as { status: number }).status
          : null;
      const bodyParserType =
        'type' in err && typeof (err as { type?: unknown }).type === 'string'
          ? (err as { type: string }).type
          : null;

      if (bodyParserType === 'entity.too.large' || bodyParserStatus === 413) {
        return HttpStatus.PAYLOAD_TOO_LARGE;
      }
      if (
        bodyParserType === 'entity.parse.failed' ||
        (err instanceof SyntaxError && bodyParserStatus === 400)
      ) {
        return HttpStatus.BAD_REQUEST;
      }
    }
    return HttpStatus.INTERNAL_SERVER_ERROR;
  }

  private logRequest(
    request: RequestWithContext,
    statusCode: number,
    durationMs: number,
  ): void {
    const actor = request.user
      ? `user=${request.user.id}`
      : request.platformAdmin
        ? `platformAdmin=${request.platformAdmin.id}`
        : 'anonymous';
    const org = request.organizationContext
      ? ` org=${request.organizationContext.organizationId}`
      : '';
    const reqId = request.requestId ? ` reqId=${request.requestId}` : '';
    const safePath = sanitizeUrlForLog(request.originalUrl ?? request.url);

    this.logger.log(
      `${request.method} ${safePath} ${statusCode} ${durationMs}ms [${actor}${org}${reqId}]`,
    );
  }
}
