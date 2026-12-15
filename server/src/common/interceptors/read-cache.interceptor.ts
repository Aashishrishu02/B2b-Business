import {
  Injectable,
  type NestInterceptor,
  type ExecutionContext,
  type CallHandler,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { catchError, defer, from, of, switchMap, throwError } from 'rxjs';
import { RedisService } from '../../queue/redis.service.js';
import { PermissionsService } from '../../permissions/permissions.service.js';
import type { RequestWithContext } from '../types/auth.types.js';

const ELIGIBLE_PLATFORM_GET_RE =
  /^\/api\/v1\/platform\/(me|overview|locations|google-connections|users|plans|audit-logs|advanced-analytics|permissions\/catalog|organizations(?:\/[^/?]+(?:\/(reviews|locations|analytics|overview|members|subscription|audit-logs))?)?|studio\/[^/?]+\/[^/?]+(?:\/(permissions|settings\/brand|settings\/auto|assets\/list))?|media-studio\/[^/?]+\/[^/?]+(?:\/(permissions|brand\/profile|ai\/status))?|automation\/.+)(\?|$)/;

const SENSITIVE_LIVE_GATE_RE =
  /^\/api\/v1\/(?:platform\/)?(?:automation\/(?:publishing\/|emergency-stop)|(?:platform\/)?studio\/[^/?]+\/[^/?]+\/publishing\/status)/;

// Deliberately limited to platform routes with controller authorization guards.
@Injectable()
export class ReadCacheInterceptor implements NestInterceptor {
  constructor(
    private readonly redis: RedisService,
    private readonly permissions: PermissionsService,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler) {
    if (process.env.READ_CACHE_ENABLED === 'false') return next.handle();
    const r = context.switchToHttp().getRequest<RequestWithContext>();
    const response = context.switchToHttp().getResponse();
    const client = this.redis.getClient();
    const prefix = process.env.READ_CACHE_NAMESPACE || 'b2b:read:v1';
    const available = () => client.status === 'ready';
    const eligible =
      ELIGIBLE_PLATFORM_GET_RE.test(r.originalUrl) &&
      !SENSITIVE_LIVE_GATE_RE.test(r.originalUrl);

    const isNotificationRoute =
      /^\/api\/v1\/(?:platform\/)?notifications(?:\/|\?|$)/.test(r.originalUrl);

    const invalidate = async () => {
      if (available() && !isNotificationRoute) {
        await client.incr(`${prefix}:epoch`).catch(() => undefined);
      }
    };

    if (r.method !== 'GET') {
      return defer(invalidate).pipe(
        switchMap(() =>
          next.handle().pipe(
            switchMap((value) =>
              from(invalidate()).pipe(switchMap(() => of(value))),
            ),
            catchError((error) =>
              from(invalidate()).pipe(switchMap(() => throwError(() => error))),
            ),
          ),
        ),
      );
    }

    if (!eligible || !r.platformAdmin || !available()) return next.handle();

    return defer(async () => {
      const a = r.platformAdmin!;
      let epoch: string | null;
      try {
        epoch = await client.get(`${prefix}:epoch`);
      } catch {
        return { key: null, raw: null };
      }

      const scopeKey = `${prefix}:scope:${epoch ?? '0'}:${a.id}:${a.role}`;
      let scope: unknown;
      try {
        const cachedScope = await client.get(scopeKey);
        if (cachedScope) {
          scope = JSON.parse(cachedScope);
        }
      } catch {
        scope = undefined;
      }

      if (!scope) {
        scope = await this.permissions.resolvePlatformAccessScope(a.id, a.role);
        await client
          .set(scopeKey, JSON.stringify(scope), 'EX', 120)
          .catch(() => undefined);
      }

      const digest = createHash('sha256')
        .update(JSON.stringify([a.id, a.role, scope, r.originalUrl, epoch]))
        .digest('hex');
      const key = `${prefix}:${digest}`;
      let raw: string | null;
      try {
        raw = await client.get(key);
      } catch {
        return { key: null, raw: null };
      }
      response.setHeader('X-Read-Cache', raw ? 'HIT' : 'MISS');
      return { key, raw };
    }).pipe(
      switchMap(({ key, raw }) => {
        if (raw) {
          try {
            return of(JSON.parse(raw));
          } catch {
            // malformed entry: database fallback
          }
        }
        return next.handle().pipe(
          switchMap((value) =>
            from(
              (async () => {
                const ttl = Math.max(
                  1,
                  Math.min(300, Number(process.env.READ_CACHE_TTL_SECONDS) || 120),
                );
                if (key) {
                  await client
                    .set(key, JSON.stringify(value), 'EX', ttl)
                    .catch(() => undefined);
                }
                return value;
              })(),
            ),
          ),
        );
      }),
    );
  }
}
