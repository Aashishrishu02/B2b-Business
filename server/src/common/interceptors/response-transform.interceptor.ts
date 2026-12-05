import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { map, Observable } from 'rxjs';
import { SKIP_RESPONSE_ENVELOPE_KEY } from '../constants/roles.constants.js';
import type {
  ApiSuccessResponse,
  PaginationMeta,
} from '../types/api-response.types.js';
import type { RequestWithContext } from '../types/auth.types.js';

interface PaginatedPayload<T> {
  items: T;
  meta: PaginationMeta;
}

function isPaginatedPayload<T>(value: unknown): value is PaginatedPayload<T> {
  return (
    typeof value === 'object' &&
    value !== null &&
    'items' in value &&
    'meta' in value &&
    Object.keys(value).length === 2
  );
}

@Injectable()
export class ResponseTransformInterceptor<T> implements NestInterceptor<
  T,
  ApiSuccessResponse<T> | T
> {
  constructor(private readonly reflector: Reflector) {}

  intercept(
    context: ExecutionContext,
    next: CallHandler<T>,
  ): Observable<ApiSuccessResponse<T> | T> {
    if (context.getType() !== 'http') {
      return next.handle();
    }

    const skip = this.reflector.getAllAndOverride<boolean>(
      SKIP_RESPONSE_ENVELOPE_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (skip) {
      return next.handle();
    }

    const request = context.switchToHttp().getRequest<RequestWithContext>();

    return next.handle().pipe(
      map((data) => {
        if (isPaginatedPayload<T>(data)) {
          return {
            success: true as const,
            data: data.items,
            meta: data.meta,
            timestamp: new Date().toISOString(),
            ...(request.requestId ? { requestId: request.requestId } : {}),
          };
        }

        return {
          success: true as const,
          data,
          timestamp: new Date().toISOString(),
          ...(request.requestId ? { requestId: request.requestId } : {}),
        };
      }),
    );
  }
}
