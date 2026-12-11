import {beforeEach,afterEach,vi} from 'vitest';
import { ConfigService } from '@nestjs/config';
import {
  buildRedisConnectionOptions,
  describeRedisTarget,
  redactRedisCredentials,
} from './redis-config.util.js';

describe('Redis Connection Configuration', () => {
  // Pure option-parser tests never construct a client or open a connection.
  beforeEach(() => vi.stubEnv('QA_ISOLATED_MODE', 'false'));
  afterEach(() => vi.unstubAllEnvs());
  it('rejects a resolved QA target that differs from the explicit isolated URL', () => {
    vi.stubEnv('QA_ISOLATED_MODE', 'true');
    vi.stubEnv('REDIS_URL', 'redis://127.0.0.1:16379/15');
    expect(() => buildRedisConnectionOptions(new ConfigService({}), 'client')).toThrow('QA Redis resolved');
    expect(buildRedisConnectionOptions(new ConfigService({redis:{url:process.env.REDIS_URL}}), 'client')).toMatchObject({port:16379,db:15});
  });
  it('preserves REDIS_HOST, REDIS_PORT, and REDIS_PASSWORD for client and bullmq modes', () => {
    const config = new ConfigService({
      redis: {
        host: '127.0.0.1',
        port: 6379,
        password: 'local-pass-value',
        tls: false,
      },
    });

    const clientOpts = buildRedisConnectionOptions(config, 'client');
    const bullOpts = buildRedisConnectionOptions(config, 'bullmq');

    expect(clientOpts).toMatchObject({
      host: '127.0.0.1',
      port: 6379,
      password: 'local-pass-value',
      lazyConnect: true,
      maxRetriesPerRequest: 3,
      enableReadyCheck: true,
    });
    expect(clientOpts.tls).toBeUndefined();

    expect(bullOpts).toMatchObject({
      host: '127.0.0.1',
      port: 6379,
      password: 'local-pass-value',
      maxRetriesPerRequest: null,
      enableReadyCheck: true,
    });
    expect(bullOpts.tls).toBeUndefined();
    expect(describeRedisTarget(clientOpts)).toBe('redis://127.0.0.1:6379 (tls=off)');
  });

  it('parses rediss:// REDIS_URL with credentials and enables TLS consistently for both clients', () => {
    const secretUrl = 'rediss://default:superSecretToken%21@prod-redis.example.com:6380/2';
    const config = new ConfigService({
      redis: {
        url: secretUrl,
        host: '127.0.0.1',
        port: 6379,
        tls: false,
      },
    });

    const clientOpts = buildRedisConnectionOptions(config, 'client');
    const bullOpts = buildRedisConnectionOptions(config, 'bullmq');

    expect(clientOpts).toMatchObject({
      host: 'prod-redis.example.com',
      port: 6380,
      username: 'default',
      password: 'superSecretToken!',
      db: 2,
      tls: { servername: 'prod-redis.example.com' },
      maxRetriesPerRequest: 3,
    });

    expect(bullOpts).toMatchObject({
      host: 'prod-redis.example.com',
      port: 6380,
      username: 'default',
      password: 'superSecretToken!',
      db: 2,
      tls: { servername: 'prod-redis.example.com' },
      maxRetriesPerRequest: null,
    });

    const summary = describeRedisTarget(clientOpts);
    expect(summary).toBe('rediss://prod-redis.example.com:6380 (tls=on)');
    expect(summary).not.toContain('superSecretToken');
  });

  it('supports redis:// URL with optional REDIS_TLS=true and redacts URL credentials in logs', () => {
    const config = new ConfigService({
      redis: {
        url: 'redis://svc:hidden-pass@internal-redis:6379',
        host: '127.0.0.1',
        port: 6379,
        tls: true,
      },
    });

    const opts = buildRedisConnectionOptions(config, 'bullmq');
    expect(opts.host).toBe('internal-redis');
    expect(opts.port).toBe(6379);
    expect(opts.tls).toEqual({ servername: 'internal-redis' });

    const sanitized = redactRedisCredentials(
      'Failed connecting to rediss://svc:hidden-pass@internal-redis:6379/0',
    );
    expect(sanitized).toBe('Failed connecting to rediss://[REDACTED]@internal-redis:6379/0');
    expect(sanitized).not.toContain('hidden-pass');
  });
});
