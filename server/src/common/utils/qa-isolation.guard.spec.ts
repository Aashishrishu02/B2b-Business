import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  QaIsolationError,
  assertIsolatedQaDatabaseEnv,
  assertIsolatedQaEnvironment,
  assertIsolatedQaRedisEnv,
  verifyConnectedPostgresIdentity,
} from './qa-isolation.guard.js';

describe('QA Database & Redis Isolation Guard', () => {
  const validEnv = {
    QA_ISOLATED_MODE: 'true',
    DATABASE_URL: 'postgresql://qauser:qapass@127.0.0.1:5432/b2b_m7_p4_qa',
    DIRECT_URL: 'postgresql://qauser:qapass@127.0.0.1:5432/b2b_m7_p4_qa',
    REDIS_URL: 'redis://127.0.0.1:6379/1',
  };

  it('rejects local DATABASE_URL with production DIRECT_URL', () => {
    expect(() =>
      assertIsolatedQaDatabaseEnv({
        DATABASE_URL: validEnv.DATABASE_URL,
        DIRECT_URL:
          'postgresql://produser:prodpass@ep-winter-truth.us-east-2.aws.neon.tech/neondb',
      }),
    ).toThrow(QaIsolationError);
  });

  it('rejects production DATABASE_URL with local DIRECT_URL', () => {
    expect(() =>
      assertIsolatedQaDatabaseEnv({
        DATABASE_URL:
          'postgresql://produser:prodpass@ep-winter-truth.us-east-2.aws.neon.tech/neondb',
        DIRECT_URL: validEnv.DIRECT_URL,
      }),
    ).toThrow(QaIsolationError);
  });

  it('rejects missing DIRECT_URL', () => {
    expect(() =>
      assertIsolatedQaDatabaseEnv({
        DATABASE_URL: validEnv.DATABASE_URL,
        DIRECT_URL: undefined,
      }),
    ).toThrow(/QA_MISSING_DB_URL/);
  });

  it('rejects missing DATABASE_URL', () => {
    expect(() =>
      assertIsolatedQaDatabaseEnv({
        DATABASE_URL: undefined,
        DIRECT_URL: validEnv.DIRECT_URL,
      }),
    ).toThrow(/QA_MISSING_DB_URL/);
  });

  it('rejects unexpected remote database hostname', () => {
    expect(() =>
      assertIsolatedQaDatabaseEnv({
        DATABASE_URL: 'postgresql://u:p@db.staging.internal:5432/b2b_qa',
        DIRECT_URL: 'postgresql://u:p@db.staging.internal:5432/b2b_qa',
      }),
    ).toThrow(/QA_REMOTE_DB_BLOCKED/);
  });

  it('rejects incorrect or non-dedicated database name', () => {
    expect(() =>
      assertIsolatedQaDatabaseEnv({
        DATABASE_URL: 'postgresql://u:p@127.0.0.1:5432/neondb',
        DIRECT_URL: 'postgresql://u:p@127.0.0.1:5432/neondb',
      }),
    ).toThrow(/QA_FORBIDDEN_DB_NAME/);

    expect(() =>
      assertIsolatedQaDatabaseEnv({
        DATABASE_URL: 'postgresql://u:p@127.0.0.1:5432/custom_app_db',
        DIRECT_URL: 'postgresql://u:p@127.0.0.1:5432/custom_app_db',
      }),
    ).toThrow(/QA_NON_DEDICATED_DB_NAME/);
  });

  it('rejects environment override conflicts between DATABASE_URL and DIRECT_URL', () => {
    expect(() =>
      assertIsolatedQaDatabaseEnv({
        DATABASE_URL: 'postgresql://u:p@127.0.0.1:5432/b2b_alpha_qa',
        DIRECT_URL: 'postgresql://u:p@127.0.0.1:5432/b2b_beta_qa',
      }),
    ).toThrow(/QA_DB_MISMATCH/);
  });

  it('rejects production or non-isolated Redis URLs', () => {
    expect(() =>
      assertIsolatedQaRedisEnv({
        REDIS_URL: 'rediss://default:secret@redis.upstash.io:6379/1',
      }),
    ).toThrow(/QA_TLS_REDIS_BLOCKED/);

    expect(() =>
      assertIsolatedQaRedisEnv({
        REDIS_URL: 'redis://dpg-render-redis.oregon-postgres.render.com:6379/1',
      }),
    ).toThrow(/QA_REMOTE_REDIS_BLOCKED/);

    expect(() =>
      assertIsolatedQaRedisEnv({
        REDIS_URL: 'redis://127.0.0.1:6379/0',
      }),
    ).toThrow(/QA_NON_ISOLATED_REDIS_DB/);
  });

  it('accepts valid isolated local PostgreSQL and Redis configuration and verifies connected identity', async () => {
    const res = assertIsolatedQaEnvironment(validEnv);
    expect(res.db).toEqual({
      host: '127.0.0.1',
      port: '5432',
      dbName: 'b2b_m7_p4_qa',
    });
    expect(res.redis).toEqual({
      host: '127.0.0.1',
      port: 6379,
      dbIndex: 1,
    });

    await expect(
      verifyConnectedPostgresIdentity(
        async () => ({ rows: [{ db: 'b2b_m7_p4_qa', addr: '127.0.0.1/32' }] }),
        'b2b_m7_p4_qa',
      ),
    ).resolves.toBeUndefined();

    await expect(
      verifyConnectedPostgresIdentity(
        async () => ({ rows: [{ db: 'neondb', addr: '127.0.0.1/32' }] }),
        'b2b_m7_p4_qa',
      ),
    ).rejects.toThrow(/QA_CONNECTED_DB_MISMATCH/);
  });

  it('blocks prisma migrate deploy in QA_ISOLATED_MODE when DIRECT_URL is missing or points to Neon', () => {
    const serverDir = path.resolve(process.cwd());
    expect(() =>
      execFileSync('npx', ['prisma', 'migrate', 'status'], {
        cwd: serverDir,
        env: {
          ...process.env,
          QA_ISOLATED_MODE: 'true',
          DATABASE_URL: validEnv.DATABASE_URL,
          DIRECT_URL:
            'postgresql://prod:prod@ep-winter-truth.us-east-2.aws.neon.tech/neondb',
        },
        stdio: 'pipe',
      }),
    ).toThrow();
  });
});
