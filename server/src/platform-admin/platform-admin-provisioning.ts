import {
  AuditActorType,
  PlatformAdminStatus,
  PlatformRole,
} from '../generated/prisma/enums.js';
import { hashPassword } from '../common/utils/crypto.util.js';

export type ProvisioningErrorCode =
  | 'INVALID_CONFIG'
  | 'INVALID_DATABASE_URL'
  | 'PRODUCTION_OPT_IN_REQUIRED'
  | 'OPERATOR_CONFIRMATION_REQUIRED'
  | 'TARGET_DATABASE_VERIFICATION_FAILED'
  | 'DUPLICATE_PLATFORM_ADMIN'
  | 'ACTIVE_SUPER_ADMIN_EXISTS';

export class PlatformAdminProvisioningError extends Error {
  readonly code: ProvisioningErrorCode;

  constructor(code: ProvisioningErrorCode, message: string) {
    super(message);
    this.name = 'PlatformAdminProvisioningError';
    this.code = code;
  }
}

export interface DatabaseTargetInfo {
  protocol: string;
  hostname: string;
  port: string;
  databaseName: string;
  isLocalHost: boolean;
  isProductionTarget: boolean;
  nodeEnv: string;
}

export interface ProvisioningCredentials {
  email: string;
  name: string;
  password: string;
}

export interface DatabaseVerificationInfo {
  verifiedDatabaseName: string;
  totalPlatformAdmins: number;
  activeSuperAdmins: number;
}

export interface ProvisionedPlatformAdminSummary {
  id: string;
  email: string;
  name: string;
  role: PlatformRole;
  status: PlatformAdminStatus;
  createdAt: Date;
}

export interface ProvisioningResult {
  status: 'dry_run' | 'provisioned';
  target: DatabaseTargetInfo;
  verification: DatabaseVerificationInfo;
  admin:
    | ProvisionedPlatformAdminSummary
    | {
        email: string;
        name: string;
        role: PlatformRole;
        status: PlatformAdminStatus;
      };
}

export interface ProvisioningTxClient {
  $executeRaw?: (
    strings: TemplateStringsArray,
    ...values: unknown[]
  ) => Promise<unknown>;
  platformAdmin: {
    findUnique(args: {
      where: { email: string };
      select: { id: true; role: true; status: true };
    }): Promise<{
      id: string;
      role: PlatformRole;
      status: PlatformAdminStatus;
    } | null>;
    findFirst(args: {
      where: { role: PlatformRole; status: PlatformAdminStatus };
      select: { id: true };
    }): Promise<{ id: string } | null>;
    create(args: {
      data: {
        email: string;
        name: string;
        passwordHash: string;
        role: PlatformRole;
        status: PlatformAdminStatus;
      };
      select: {
        id: true;
        email: true;
        name: true;
        role: true;
        status: true;
        createdAt: true;
      };
    }): Promise<ProvisionedPlatformAdminSummary>;
  };
  auditLog: {
    create(args: {
      data: {
        actorType: AuditActorType;
        platformAdminId: string;
        action: string;
        resourceType: string;
        resourceId: string;
        metadata: Record<string, unknown>;
      };
    }): Promise<unknown>;
  };
}

export interface ProvisioningDbClient {
  $transaction<T>(
    fn: (tx: ProvisioningTxClient) => Promise<T>,
    options?: { maxWait?: number; timeout?: number },
  ): Promise<T>;
  $queryRaw?: <T = unknown>(
    strings: TemplateStringsArray,
    ...values: unknown[]
  ) => Promise<T>;
  platformAdmin: {
    findUnique(args: {
      where: { email: string };
      select: { id: true; role: true; status: true };
    }): Promise<{
      id: string;
      role: PlatformRole;
      status: PlatformAdminStatus;
    } | null>;
    findFirst(args: {
      where: { role: PlatformRole; status: PlatformAdminStatus };
      select: { id: true };
    }): Promise<{ id: string } | null>;
    count(args?: {
      where?: { role?: PlatformRole; status?: PlatformAdminStatus };
    }): Promise<number>;
  };
}

export interface TargetInspectionRow {
  databaseName: string | null;
  platformAdminTable: string | null;
  auditLogTable: string | null;
}

export type OperatorConfirmCallback = (params: {
  summary: string;
  expectedConfirmation: string;
  target: DatabaseTargetInfo;
  verification: DatabaseVerificationInfo;
}) => Promise<string>;

const LOCAL_HOSTNAMES = new Set([
  'localhost',
  '127.0.0.1',
  '::1',
  '[::1]',
]);

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const BOOTSTRAP_ADVISORY_LOCK_KEY = 742910421;

function hasControlCharacters(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

export function inspectDatabaseTarget(
  databaseUrl: string | undefined,
  nodeEnv: string | undefined,
): DatabaseTargetInfo {
  if (!databaseUrl || !databaseUrl.trim()) {
    throw new PlatformAdminProvisioningError(
      'INVALID_DATABASE_URL',
      'DATABASE_URL environment variable is required.',
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(databaseUrl.trim());
  } catch {
    throw new PlatformAdminProvisioningError(
      'INVALID_DATABASE_URL',
      'DATABASE_URL is not a valid PostgreSQL connection URL.',
    );
  }

  if (parsed.protocol !== 'postgresql:' && parsed.protocol !== 'postgres:') {
    throw new PlatformAdminProvisioningError(
      'INVALID_DATABASE_URL',
      'DATABASE_URL must use postgresql:// or postgres:// protocol.',
    );
  }

  const hostname = parsed.hostname.trim().toLowerCase();
  const databaseName = parsed.pathname.replace(/^\/+/, '').trim();
  if (!hostname || !databaseName) {
    throw new PlatformAdminProvisioningError(
      'INVALID_DATABASE_URL',
      'DATABASE_URL must include both a hostname and a database name.',
    );
  }

  const normalizedNodeEnv = (nodeEnv ?? 'development').trim().toLowerCase();
  const isLocalHost = LOCAL_HOSTNAMES.has(hostname);
  const isProductionTarget =
    !isLocalHost ||
    normalizedNodeEnv === 'production' ||
    normalizedNodeEnv === 'staging';

  return {
    protocol: parsed.protocol,
    hostname,
    port: parsed.port || '5432',
    databaseName,
    isLocalHost,
    isProductionTarget,
    nodeEnv: normalizedNodeEnv || 'development',
  };
}

export function parseProvisioningCredentials(
  env: Record<string, string | undefined>,
): ProvisioningCredentials {
  const rawEmail = env.PLATFORM_ADMIN_EMAIL?.trim().toLowerCase() ?? '';
  if (!rawEmail || rawEmail.length > 254 || !EMAIL_PATTERN.test(rawEmail)) {
    throw new PlatformAdminProvisioningError(
      'INVALID_CONFIG',
      'PLATFORM_ADMIN_EMAIL must be a valid email address.',
    );
  }

  const rawName = env.PLATFORM_ADMIN_NAME?.trim() ?? '';
  if (
    rawName.length < 2 ||
    rawName.length > 120 ||
    hasControlCharacters(rawName)
  ) {
    throw new PlatformAdminProvisioningError(
      'INVALID_CONFIG',
      'PLATFORM_ADMIN_NAME must be between 2 and 120 characters.',
    );
  }

  const rawPassword = env.PLATFORM_ADMIN_PASSWORD ?? '';
  if (
    rawPassword.length < 12 ||
    rawPassword.length > 128 ||
    rawPassword !== rawPassword.trim() ||
    hasControlCharacters(rawPassword)
  ) {
    throw new PlatformAdminProvisioningError(
      'INVALID_CONFIG',
      'PLATFORM_ADMIN_PASSWORD must be 12-128 characters with no leading/trailing spaces or control characters.',
    );
  }

  const hasLower = /[a-z]/.test(rawPassword);
  const hasUpper = /[A-Z]/.test(rawPassword);
  const hasDigit = /\d/.test(rawPassword);
  const hasSymbol = /[^A-Za-z0-9]/.test(rawPassword);

  if (!hasLower || !hasUpper || !hasDigit || !hasSymbol) {
    throw new PlatformAdminProvisioningError(
      'INVALID_CONFIG',
      'PLATFORM_ADMIN_PASSWORD must include uppercase, lowercase, numeric, and special characters.',
    );
  }

  return {
    email: rawEmail,
    name: rawName,
    password: rawPassword,
  };
}

export function validateProductionOptIn(
  target: DatabaseTargetInfo,
  options: {
    allowProductionFlag: boolean;
    env: Record<string, string | undefined>;
  },
): void {
  if (!target.isProductionTarget) {
    return;
  }

  const hasEnvOptIn = options.env.PLATFORM_ADMIN_ALLOW_PRODUCTION === 'true';
  if (!options.allowProductionFlag || !hasEnvOptIn) {
    throw new PlatformAdminProvisioningError(
      'PRODUCTION_OPT_IN_REQUIRED',
      `Refusing to run against non-local or production target (${target.hostname}/${target.databaseName}, NODE_ENV=${target.nodeEnv}) without explicit production opt-in (--allow-production and PLATFORM_ADMIN_ALLOW_PRODUCTION=true).`,
    );
  }
}

export async function verifyTargetDatabase(
  db: ProvisioningDbClient,
  target: DatabaseTargetInfo,
): Promise<DatabaseVerificationInfo> {
  let verifiedDatabaseName = target.databaseName;

  if (db.$queryRaw) {
    const rows = await db.$queryRaw<TargetInspectionRow[]>`
      SELECT
        current_database() AS "databaseName",
        to_regclass('public."PlatformAdmin"')::text AS "platformAdminTable",
        to_regclass('public."AuditLog"')::text AS "auditLogTable"
    `;
    const row = rows[0];
    if (!row?.databaseName) {
      throw new PlatformAdminProvisioningError(
        'TARGET_DATABASE_VERIFICATION_FAILED',
        'Could not verify active PostgreSQL database name.',
      );
    }
    if (row.databaseName !== target.databaseName) {
      throw new PlatformAdminProvisioningError(
        'TARGET_DATABASE_VERIFICATION_FAILED',
        `Connected database "${row.databaseName}" does not match expected target "${target.databaseName}".`,
      );
    }
    if (!row.platformAdminTable || !row.auditLogTable) {
      throw new PlatformAdminProvisioningError(
        'TARGET_DATABASE_VERIFICATION_FAILED',
        'Required PlatformAdmin or AuditLog table is missing. Apply Prisma migrations before provisioning.',
      );
    }
    verifiedDatabaseName = row.databaseName;
  }

  const [totalPlatformAdmins, activeSuperAdmins] = await Promise.all([
    db.platformAdmin.count(),
    db.platformAdmin.count({
      where: {
        role: PlatformRole.SUPER_ADMIN,
        status: PlatformAdminStatus.ACTIVE,
      },
    }),
  ]);

  return {
    verifiedDatabaseName,
    totalPlatformAdmins,
    activeSuperAdmins,
  };
}

export function formatSafeTargetSummary(params: {
  target: DatabaseTargetInfo;
  verification: DatabaseVerificationInfo;
  credentials: Pick<ProvisioningCredentials, 'email' | 'name'>;
}): string {
  const { target, verification, credentials } = params;
  const classification = target.isProductionTarget
    ? 'PRODUCTION / REMOTE'
    : 'LOCAL DEVELOPMENT';

  return [
    'Target Database Verification:',
    `  Classification     : ${classification}`,
    `  NODE_ENV           : ${target.nodeEnv}`,
    `  Host / Port        : ${target.hostname}:${target.port}`,
    `  Verified Database  : ${verification.verifiedDatabaseName}`,
    `  Existing Admins    : ${verification.totalPlatformAdmins} total, ${verification.activeSuperAdmins} active SUPER_ADMIN`,
    'Account To Provision:',
    `  Email              : ${credentials.email}`,
    `  Name               : ${credentials.name}`,
    `  Role / Status      : ${PlatformRole.SUPER_ADMIN} / ${PlatformAdminStatus.ACTIVE}`,
  ].join('\n');
}

export function getExpectedConfirmationPhrase(
  target: DatabaseTargetInfo,
  verification: DatabaseVerificationInfo,
): string {
  if (target.isProductionTarget) {
    return `${verification.verifiedDatabaseName}:PROVISION`;
  }
  return 'PROVISION SUPER_ADMIN';
}

function isUniqueConstraintViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 'P2002'
  );
}

async function assertNoBlockingAdmins(
  client: Pick<ProvisioningTxClient['platformAdmin'], 'findUnique' | 'findFirst'>,
  email: string,
): Promise<void> {
  const existingByEmail = await client.findUnique({
    where: { email },
    select: { id: true, role: true, status: true },
  });
  if (existingByEmail) {
    throw new PlatformAdminProvisioningError(
      'DUPLICATE_PLATFORM_ADMIN',
      `Refusing to create duplicate PlatformAdmin account for ${email}.`,
    );
  }

  const existingActiveSuperAdmin = await client.findFirst({
    where: {
      role: PlatformRole.SUPER_ADMIN,
      status: PlatformAdminStatus.ACTIVE,
    },
    select: { id: true },
  });
  if (existingActiveSuperAdmin) {
    throw new PlatformAdminProvisioningError(
      'ACTIVE_SUPER_ADMIN_EXISTS',
      'Refusing bootstrap: an active SUPER_ADMIN account already exists.',
    );
  }
}

export async function provisionFirstSuperAdmin(
  db: ProvisioningDbClient,
  options: {
    target: DatabaseTargetInfo;
    credentials: ProvisioningCredentials;
    allowProductionFlag: boolean;
    dryRun?: boolean;
    env: Record<string, string | undefined>;
    confirmOperator?: OperatorConfirmCallback;
  },
): Promise<ProvisioningResult> {
  validateProductionOptIn(options.target, {
    allowProductionFlag: options.allowProductionFlag,
    env: options.env,
  });

  const verification = await verifyTargetDatabase(db, options.target);

  await assertNoBlockingAdmins(db.platformAdmin, options.credentials.email);

  if (options.dryRun) {
    return {
      status: 'dry_run',
      target: options.target,
      verification,
      admin: {
        email: options.credentials.email,
        name: options.credentials.name,
        role: PlatformRole.SUPER_ADMIN,
        status: PlatformAdminStatus.ACTIVE,
      },
    };
  }

  if (!options.confirmOperator) {
    throw new PlatformAdminProvisioningError(
      'OPERATOR_CONFIRMATION_REQUIRED',
      'Explicit operator confirmation handler is required before writing to the database.',
    );
  }

  const summary = formatSafeTargetSummary({
    target: options.target,
    verification,
    credentials: {
      email: options.credentials.email,
      name: options.credentials.name,
    },
  });
  const expectedConfirmation = getExpectedConfirmationPhrase(
    options.target,
    verification,
  );
  const confirmationResponse = await options.confirmOperator({
    summary,
    expectedConfirmation,
    target: options.target,
    verification,
  });

  if (confirmationResponse.trim() !== expectedConfirmation) {
    throw new PlatformAdminProvisioningError(
      'OPERATOR_CONFIRMATION_REQUIRED',
      'Operator confirmation did not match expected phrase. Aborting without modifying the database.',
    );
  }

  const passwordHash = await hashPassword(options.credentials.password);

  let createdAdmin: ProvisionedPlatformAdminSummary;
  try {
    createdAdmin = await db.$transaction(
      async (tx) => {
        if (tx.$executeRaw) {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(${BOOTSTRAP_ADVISORY_LOCK_KEY})`;
        }

        await assertNoBlockingAdmins(tx.platformAdmin, options.credentials.email);

        const admin = await tx.platformAdmin.create({
          data: {
            email: options.credentials.email,
            name: options.credentials.name,
            passwordHash,
            role: PlatformRole.SUPER_ADMIN,
            status: PlatformAdminStatus.ACTIVE,
          },
          select: {
            id: true,
            email: true,
            name: true,
            role: true,
            status: true,
            createdAt: true,
          },
        });

        await tx.auditLog.create({
          data: {
            actorType: AuditActorType.SYSTEM,
            platformAdminId: admin.id,
            action: 'PLATFORM_ADMIN_PROVISIONED',
            resourceType: 'PlatformAdmin',
            resourceId: admin.id,
            metadata: {
              email: admin.email,
              role: admin.role,
              status: admin.status,
              source: 'cli-bootstrap',
              targetHost: options.target.hostname,
              targetDatabase: verification.verifiedDatabaseName,
            },
          },
        });

        return admin;
      },
      { maxWait: 10_000, timeout: 20_000 },
    );
  } catch (error) {
    if (error instanceof PlatformAdminProvisioningError) {
      throw error;
    }
    if (isUniqueConstraintViolation(error)) {
      throw new PlatformAdminProvisioningError(
        'DUPLICATE_PLATFORM_ADMIN',
        `Refusing to create duplicate PlatformAdmin account for ${options.credentials.email}.`,
      );
    }
    throw error;
  }

  return {
    status: 'provisioned',
    target: options.target,
    verification,
    admin: createdAdmin,
  };
}
