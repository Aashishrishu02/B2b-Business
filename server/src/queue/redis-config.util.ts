import type { ConfigService } from '@nestjs/config';
import type { RedisOptions } from 'ioredis';

export type RedisClientMode = 'client' | 'bullmq';

export interface ResolvedRedisConnectionOptions extends RedisOptions {
  host: string;
  port: number;
  tls?: { servername: string };
}

/**
 * Redacts embedded credentials from any redis:// or rediss:// URLs inside error strings.
 */
export function redactRedisCredentials(text: string): string {
  return text.replace(
    /(rediss?:\/\/)([^/\s@]+)@/gi,
    '$1[REDACTED]@',
  );
}

/**
 * Formats a non-sensitive Redis endpoint description for startup diagnostics.
 */
export function describeRedisTarget(
  options: Pick<ResolvedRedisConnectionOptions, 'host' | 'port' | 'tls'>,
): string {
  const protocol = options.tls ? 'rediss' : 'redis';
  return `${protocol}://${options.host}:${options.port} (tls=${options.tls ? 'on' : 'off'})`;
}

/**
 * Builds consistent ioredis options for both RedisService and BullMQ QueueModule,
 * supporting REDIS_URL (redis:// or rediss://) as well as REDIS_HOST/PORT/PASSWORD/TLS.
 */
export function buildRedisConnectionOptions(
  configService: ConfigService,
  mode: RedisClientMode,
): ResolvedRedisConnectionOptions {
  const redisUrl = configService.get<string>('redis.url');
  const tlsFlag = Boolean(configService.get<boolean>('redis.tls'));
  const fallbackPassword = configService.get<string>('redis.password');

  let host = configService.get<string>('redis.host') || '127.0.0.1';
  let port = configService.get<number>('redis.port') || 6379;
  let username: string | undefined;
  let password: string | undefined = fallbackPassword || undefined;
  let db: number | undefined;
  let useTls = tlsFlag;

  if (redisUrl) {
    let parsed: URL;
    try {
      parsed = new URL(redisUrl);
    } catch {
      throw new Error('Invalid REDIS_URL format');
    }

    if (parsed.protocol !== 'redis:' && parsed.protocol !== 'rediss:') {
      throw new Error(
        `Unsupported REDIS_URL protocol "${parsed.protocol}"; expected redis: or rediss:`,
      );
    }

    if (!parsed.hostname) {
      throw new Error('REDIS_URL must include a hostname');
    }

    host = parsed.hostname;
    port = parsed.port ? Number(parsed.port) : 6379;
    username = parsed.username
      ? decodeURIComponent(parsed.username)
      : undefined;
    password = parsed.password
      ? decodeURIComponent(parsed.password)
      : fallbackPassword || undefined;

    if (parsed.pathname && parsed.pathname !== '/') {
      const parsedDb = Number(parsed.pathname.slice(1));
      if (Number.isInteger(parsedDb) && parsedDb >= 0) {
        db = parsedDb;
      }
    }

    if (
      parsed.protocol === 'rediss:' ||
      parsed.searchParams.get('tls') === 'true'
    ) {
      useTls = true;
    }
  }

  const baseOptions: ResolvedRedisConnectionOptions = {
    host,
    port,
    ...(username ? { username } : {}),
    ...(password ? { password } : {}),
    ...(db !== undefined ? { db } : {}),
    ...(useTls ? { tls: { servername: host } } : {}),
    enableReadyCheck: true,
  };

  if (process.env.QA_ISOLATED_MODE === 'true') {
    // Reject silent ConfigService namespace fallback in manually constructed QA services.
    const expected = process.env.REDIS_URL ? new URL(process.env.REDIS_URL) : null;
    if (!expected || host !== expected.hostname || port !== Number(expected.port || 6379) ||
        (db ?? 0) !== Number(expected.pathname.slice(1) || 0)) {
      throw new Error('QA Redis resolved configuration does not match explicitly isolated REDIS_URL');
    }
  }

  if (mode === 'bullmq') {
    return {
      ...baseOptions,
      maxRetriesPerRequest: null,
    };
  }

  return {
    ...baseOptions,
    lazyConnect: true,
    maxRetriesPerRequest: 3,
    retryStrategy: (times: number) => Math.min(times * 200, 5000),
  };
}
