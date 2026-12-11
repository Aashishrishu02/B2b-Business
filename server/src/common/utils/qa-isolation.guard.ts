export class QaIsolationError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(`[${code}] ${message}`);
    this.name = 'QaIsolationError';
  }
}

const ALLOWED_LOCAL_HOSTS = new Set([
  '127.0.0.1',
  'localhost',
  '::1',
  '[::1]',
]);

const FORBIDDEN_HOST_FRAGMENTS = [
  'neon.tech',
  'neon.build',
  'amazonaws.com',
  'render.com',
  'upstash.io',
  'supabase.co',
  'railway.app',
  'herokuapp.com',
];

const FORBIDDEN_DB_NAMES = new Set([
  'neondb',
  'postgres',
  'b2b',
  'b2b_dev',
  'b2b_prod',
  'production',
  'staging',
]);

const REQUIRED_QA_DB_PATTERN = /^b2b_[a-z0-9_]*(qa|test|isolated)[a-z0-9_]*$/i;

function parsePgUrl(raw: string | undefined, label: string): {
  host: string;
  port: string;
  dbName: string;
} {
  const trimmed = raw?.trim();
  if (!trimmed) {
    throw new QaIsolationError(
      'QA_MISSING_DB_URL',
      `${label} must be explicitly configured for isolated QA`,
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new QaIsolationError(
      'QA_INVALID_DB_URL',
      `${label} is not a valid connection URL`,
    );
  }

  if (parsed.protocol !== 'postgresql:' && parsed.protocol !== 'postgres:') {
    throw new QaIsolationError(
      'QA_INVALID_DB_PROTOCOL',
      `${label} must use postgresql:// or postgres://`,
    );
  }

  const host = parsed.hostname.toLowerCase();
  if (
    !ALLOWED_LOCAL_HOSTS.has(host) ||
    FORBIDDEN_HOST_FRAGMENTS.some((frag) => host.includes(frag))
  ) {
    throw new QaIsolationError(
      'QA_REMOTE_DB_BLOCKED',
      `${label} host "${host}" is not an allowed local PostgreSQL host`,
    );
  }

  const dbName = parsed.pathname.replace(/^\/+/, '');
  if (!dbName || FORBIDDEN_DB_NAMES.has(dbName.toLowerCase())) {
    throw new QaIsolationError(
      'QA_FORBIDDEN_DB_NAME',
      `${label} database "${dbName || '(empty)'}" is forbidden for QA`,
    );
  }

  if (!REQUIRED_QA_DB_PATTERN.test(dbName)) {
    throw new QaIsolationError(
      'QA_NON_DEDICATED_DB_NAME',
      `${label} database "${dbName}" must match dedicated QA naming (e.g. b2b_*_qa or b2b_*_test)`,
    );
  }

  return {
    host,
    port: parsed.port || '5432',
    dbName,
  };
}

export function assertIsolatedQaDatabaseEnv(
  env: Record<string, string | undefined>,
): { host: string; port: string; dbName: string } {
  const db = parsePgUrl(env.DATABASE_URL, 'DATABASE_URL');
  const direct = parsePgUrl(env.DIRECT_URL, 'DIRECT_URL');

  if (
    db.host !== direct.host ||
    db.port !== direct.port ||
    db.dbName !== direct.dbName
  ) {
    throw new QaIsolationError(
      'QA_DB_MISMATCH',
      `DATABASE_URL (${db.host}:${db.port}/${db.dbName}) and DIRECT_URL (${direct.host}:${direct.port}/${direct.dbName}) must target the exact same isolated local database`,
    );
  }

  return db;
}

export function assertIsolatedQaRedisEnv(
  env: Record<string, string | undefined>,
): { host: string; port: number; dbIndex: number } {
  const rawUrl = env.REDIS_URL?.trim();
  if (rawUrl) {
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      throw new QaIsolationError(
        'QA_INVALID_REDIS_URL',
        'REDIS_URL is not a valid Redis URL',
      );
    }

    if (parsed.protocol === 'rediss:') {
      throw new QaIsolationError(
        'QA_TLS_REDIS_BLOCKED',
        'rediss:// TLS Redis endpoints are blocked in isolated local QA',
      );
    }
    if (parsed.protocol !== 'redis:') {
      throw new QaIsolationError(
        'QA_INVALID_REDIS_PROTOCOL',
        'REDIS_URL must use redis:// for isolated local QA',
      );
    }

    const host = parsed.hostname.toLowerCase();
    if (
      !ALLOWED_LOCAL_HOSTS.has(host) ||
      FORBIDDEN_HOST_FRAGMENTS.some((frag) => host.includes(frag))
    ) {
      throw new QaIsolationError(
        'QA_REMOTE_REDIS_BLOCKED',
        `REDIS_URL host "${host}" is not an allowed local Redis host`,
      );
    }

    const dbPath = parsed.pathname.replace(/^\/+/, '');
    const dbIndex = dbPath === '' ? 0 : Number(dbPath);
    if (!Number.isInteger(dbIndex) || dbIndex < 1 || dbIndex > 15) {
      throw new QaIsolationError(
        'QA_NON_ISOLATED_REDIS_DB',
        `REDIS_URL must use an isolated non-zero Redis DB index (1-15), got "${dbPath || '0'}"`,
      );
    }

    return {
      host,
      port: Number(parsed.port || '6379'),
      dbIndex,
    };
  }

  const host = env.REDIS_HOST?.trim().toLowerCase();
  if (!host) {
    throw new QaIsolationError(
      'QA_MISSING_REDIS_CONFIG',
      'REDIS_URL (or explicit local REDIS_HOST + REDIS_DB) is required for isolated QA',
    );
  }

  if (
    !ALLOWED_LOCAL_HOSTS.has(host) ||
    FORBIDDEN_HOST_FRAGMENTS.some((frag) => host.includes(frag))
  ) {
    throw new QaIsolationError(
      'QA_REMOTE_REDIS_BLOCKED',
      `REDIS_HOST "${host}" is not an allowed local Redis host`,
    );
  }

  const dbIndex = Number(env.REDIS_DB ?? '0');
  if (!Number.isInteger(dbIndex) || dbIndex < 1 || dbIndex > 15) {
    throw new QaIsolationError(
      'QA_NON_ISOLATED_REDIS_DB',
      `REDIS_DB must be an isolated non-zero index (1-15), got "${env.REDIS_DB ?? '0'}"`,
    );
  }

  return {
    host,
    port: Number(env.REDIS_PORT || '6379'),
    dbIndex,
  };
}

export function assertIsolatedQaEnvironment(
  env: Record<string, string | undefined>,
) {
  if (env.QA_ISOLATED_MODE !== 'true') {
    throw new QaIsolationError(
      'QA_MODE_NOT_ENABLED',
      'QA_ISOLATED_MODE=true must be explicitly set before running QA isolation commands',
    );
  }
  const db = assertIsolatedQaDatabaseEnv(env);
  const redis = assertIsolatedQaRedisEnv(env);
  return { db, redis };
}

export async function verifyConnectedPostgresIdentity(
  queryFn: (
    sql: string,
  ) => Promise<{ rows: Array<{ db?: string; addr?: string | null }> }>,
  expectedDbName: string,
): Promise<void> {
  const res = await queryFn(
    'SELECT current_database() AS db, inet_server_addr()::text AS addr',
  );
  const row = res.rows[0];
  if (!row || row.db !== expectedDbName) {
    throw new QaIsolationError(
      'QA_CONNECTED_DB_MISMATCH',
      `Connected PostgreSQL database "${row?.db ?? 'unknown'}" does not match expected QA database "${expectedDbName}"`,
    );
  }
  const addr = row.addr?.split('/')[0] ?? null;
  if (addr && addr !== '127.0.0.1' && addr !== '::1') {
    throw new QaIsolationError(
      'QA_CONNECTED_REMOTE_HOST',
      `Connected PostgreSQL server address "${addr}" is not loopback`,
    );
  }
}
