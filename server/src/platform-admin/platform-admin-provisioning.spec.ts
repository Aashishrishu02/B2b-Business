import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { verifyPassword } from '../common/utils/crypto.util.js';
import {
  AuditActorType,
  PlatformAdminStatus,
  PlatformRole,
} from '../generated/prisma/enums.js';
import {
  formatSafeTargetSummary,
  inspectDatabaseTarget,
  parseProvisioningCredentials,
  PlatformAdminProvisioningError,
  provisionFirstSuperAdmin,
  type ProvisioningDbClient,
  type TargetInspectionRow,
} from './platform-admin-provisioning.js';
import { parseCliFlags } from './provision-super-admin.cli.js';

interface StoredPlatformAdmin {
  id: string;
  email: string;
  name: string;
  passwordHash: string;
  role: PlatformRole;
  status: PlatformAdminStatus;
  createdAt: Date;
}

interface StoredAuditLog {
  actorType: AuditActorType;
  platformAdminId: string;
  action: string;
  resourceType: string;
  resourceId: string;
  metadata: Record<string, unknown>;
}

function createFakeProvisioningDb(options?: {
  initialAdmins?: StoredPlatformAdmin[];
  inspectionRow?: TargetInspectionRow;
  createError?: unknown;
}) {
  const admins: StoredPlatformAdmin[] = [...(options?.initialAdmins ?? [])];
  const auditLogs: StoredAuditLog[] = [];
  let advisoryLocksAcquired = 0;

  const inspectionRow: TargetInspectionRow = options?.inspectionRow ?? {
    databaseName: 'b2b_local',
    platformAdminTable: 'PlatformAdmin',
    auditLogTable: 'AuditLog',
  };

  const findUnique = async (args: { where: { email: string } }) => {
    const match = admins.find((row) => row.email === args.where.email);
    return match
      ? { id: match.id, role: match.role, status: match.status }
      : null;
  };

  const findFirst = async (args: {
    where: { role: PlatformRole; status: PlatformAdminStatus };
  }) => {
    const match = admins.find(
      (row) =>
        row.role === args.where.role && row.status === args.where.status,
    );
    return match ? { id: match.id } : null;
  };

  const db: ProvisioningDbClient = {
    $queryRaw: async <T = unknown>() => [inspectionRow] as unknown as T,
    $transaction: async (fn) =>
      fn({
        $executeRaw: async () => {
          advisoryLocksAcquired += 1;
          return 1;
        },
        platformAdmin: {
          findUnique,
          findFirst,
          create: async (args) => {
            if (options?.createError) {
              throw options.createError;
            }
            const created: StoredPlatformAdmin = {
              id: randomUUID(),
              email: args.data.email,
              name: args.data.name,
              passwordHash: args.data.passwordHash,
              role: args.data.role,
              status: args.data.status,
              createdAt: new Date(),
            };
            admins.push(created);
            return {
              id: created.id,
              email: created.email,
              name: created.name,
              role: created.role,
              status: created.status,
              createdAt: created.createdAt,
            };
          },
        },
        auditLog: {
          create: async (args) => {
            auditLogs.push(args.data);
            return args.data;
          },
        },
      }),
    platformAdmin: {
      findUnique,
      findFirst,
      count: async (args) =>
        admins.filter((row) => {
          if (args?.where?.role && row.role !== args.where.role) {
            return false;
          }
          if (args?.where?.status && row.status !== args.where.status) {
            return false;
          }
          return true;
        }).length,
    },
  };

  return {
    db,
    admins,
    auditLogs,
    getAdvisoryLocksAcquired: () => advisoryLocksAcquired,
  };
}

describe('Platform Admin First SUPER_ADMIN Provisioning', () => {
  const validLocalUrl =
    'postgresql://dbuser:SuperSecretDbPass!@localhost:5432/b2b_local?sslmode=disable';
  const validRemoteUrl =
    'postgresql://neondb_owner:TopSecretNeonPass!@ep-sample-pooler.us-east-2.aws.neon.tech/neondb?sslmode=require';
  const strongPassword = 'RootAdmin#2026!Strong';

  it('successfully provisions the first SUPER_ADMIN with Argon2id hash and audit log', async () => {
    const fake = createFakeProvisioningDb();
    const target = inspectDatabaseTarget(validLocalUrl, 'development');
    const credentials = parseProvisioningCredentials({
      PLATFORM_ADMIN_EMAIL: '  Root.Admin@Example.COM ',
      PLATFORM_ADMIN_NAME: '  Platform Owner  ',
      PLATFORM_ADMIN_PASSWORD: strongPassword,
    });

    const result = await provisionFirstSuperAdmin(fake.db, {
      target,
      credentials,
      allowProductionFlag: false,
      env: { NODE_ENV: 'development' },
      confirmOperator: async ({ expectedConfirmation }) => {
        expect(expectedConfirmation).toBe('PROVISION SUPER_ADMIN');
        return expectedConfirmation;
      },
    });

    expect(result.status).toBe('provisioned');
    expect(result.admin.email).toBe('root.admin@example.com');
    expect(result.admin.name).toBe('Platform Owner');
    expect(result.admin.role).toBe(PlatformRole.SUPER_ADMIN);
    expect(result.admin.status).toBe(PlatformAdminStatus.ACTIVE);
    expect(fake.getAdvisoryLocksAcquired()).toBe(1);

    expect(fake.admins).toHaveLength(1);
    const stored = fake.admins[0];
    expect(stored.passwordHash.startsWith('$argon2id$v=19$')).toBe(true);
    expect(await verifyPassword(strongPassword, stored.passwordHash)).toBe(true);

    expect(fake.auditLogs).toHaveLength(1);
    expect(fake.auditLogs[0].action).toBe('PLATFORM_ADMIN_PROVISIONED');
    expect(fake.auditLogs[0].actorType).toBe(AuditActorType.SYSTEM);
    expect(fake.auditLogs[0].platformAdminId).toBe(stored.id);
    const auditJson = JSON.stringify(fake.auditLogs[0]);
    expect(auditJson).not.toContain(strongPassword);
    expect(auditJson).not.toContain('SuperSecretDbPass');
    expect(auditJson).not.toContain(stored.passwordHash);
  });

  it('refuses to create duplicate PlatformAdmin account with matching email', async () => {
    const fake = createFakeProvisioningDb({
      initialAdmins: [
        {
          id: randomUUID(),
          email: 'root.admin@example.com',
          name: 'Existing Operator',
          passwordHash: '$argon2id$existing',
          role: PlatformRole.PLATFORM_ADMIN,
          status: PlatformAdminStatus.ACTIVE,
          createdAt: new Date(),
        },
      ],
    });

    const target = inspectDatabaseTarget(validLocalUrl, 'development');
    const credentials = parseProvisioningCredentials({
      PLATFORM_ADMIN_EMAIL: 'ROOT.ADMIN@example.com',
      PLATFORM_ADMIN_NAME: 'Duplicate Admin',
      PLATFORM_ADMIN_PASSWORD: strongPassword,
    });

    await expect(
      provisionFirstSuperAdmin(fake.db, {
        target,
        credentials,
        allowProductionFlag: false,
        env: {},
        confirmOperator: async () => 'PROVISION SUPER_ADMIN',
      }),
    ).rejects.toMatchObject({
      name: 'PlatformAdminProvisioningError',
      code: 'DUPLICATE_PLATFORM_ADMIN',
    });

    expect(fake.admins).toHaveLength(1);
    expect(fake.auditLogs).toHaveLength(0);
  });

  it('maps database unique constraint P2002 to DUPLICATE_PLATFORM_ADMIN', async () => {
    const fake = createFakeProvisioningDb({
      createError: { code: 'P2002' },
    });

    const target = inspectDatabaseTarget(validLocalUrl, 'development');
    const credentials = parseProvisioningCredentials({
      PLATFORM_ADMIN_EMAIL: 'race@example.com',
      PLATFORM_ADMIN_NAME: 'Race Admin',
      PLATFORM_ADMIN_PASSWORD: strongPassword,
    });

    await expect(
      provisionFirstSuperAdmin(fake.db, {
        target,
        credentials,
        allowProductionFlag: false,
        env: {},
        confirmOperator: async () => 'PROVISION SUPER_ADMIN',
      }),
    ).rejects.toMatchObject({
      code: 'DUPLICATE_PLATFORM_ADMIN',
    });
  });

  it('refuses bootstrap when an active SUPER_ADMIN already exists', async () => {
    const fake = createFakeProvisioningDb({
      initialAdmins: [
        {
          id: randomUUID(),
          email: 'existing-super@example.com',
          name: 'Existing Super',
          passwordHash: '$argon2id$existing',
          role: PlatformRole.SUPER_ADMIN,
          status: PlatformAdminStatus.ACTIVE,
          createdAt: new Date(),
        },
      ],
    });

    const target = inspectDatabaseTarget(validLocalUrl, 'development');
    const credentials = parseProvisioningCredentials({
      PLATFORM_ADMIN_EMAIL: 'second-super@example.com',
      PLATFORM_ADMIN_NAME: 'Second Super',
      PLATFORM_ADMIN_PASSWORD: strongPassword,
    });

    await expect(
      provisionFirstSuperAdmin(fake.db, {
        target,
        credentials,
        allowProductionFlag: false,
        env: {},
        confirmOperator: async () => 'PROVISION SUPER_ADMIN',
      }),
    ).rejects.toMatchObject({
      code: 'ACTIVE_SUPER_ADMIN_EXISTS',
    });

    expect(fake.admins).toHaveLength(1);
    expect(fake.auditLogs).toHaveLength(0);
  });

  it('allows recovery bootstrap when existing SUPER_ADMIN is SUSPENDED and email differs', async () => {
    const fake = createFakeProvisioningDb({
      initialAdmins: [
        {
          id: randomUUID(),
          email: 'suspended-super@example.com',
          name: 'Old Super',
          passwordHash: '$argon2id$existing',
          role: PlatformRole.SUPER_ADMIN,
          status: PlatformAdminStatus.SUSPENDED,
          createdAt: new Date(),
        },
      ],
    });

    const target = inspectDatabaseTarget(validLocalUrl, 'development');
    const credentials = parseProvisioningCredentials({
      PLATFORM_ADMIN_EMAIL: 'replacement-super@example.com',
      PLATFORM_ADMIN_NAME: 'Replacement Super',
      PLATFORM_ADMIN_PASSWORD: strongPassword,
    });

    const result = await provisionFirstSuperAdmin(fake.db, {
      target,
      credentials,
      allowProductionFlag: false,
      env: {},
      confirmOperator: async () => 'PROVISION SUPER_ADMIN',
    });

    expect(result.status).toBe('provisioned');
    expect(fake.admins).toHaveLength(2);
  });

  it('refuses production or remote target without explicit opt-in flag and env var', async () => {
    const fake = createFakeProvisioningDb({
      inspectionRow: {
        databaseName: 'neondb',
        platformAdminTable: 'PlatformAdmin',
        auditLogTable: 'AuditLog',
      },
    });
    const remoteTarget = inspectDatabaseTarget(validRemoteUrl, 'development');
    expect(remoteTarget.isProductionTarget).toBe(true);

    const credentials = parseProvisioningCredentials({
      PLATFORM_ADMIN_EMAIL: 'prod-super@example.com',
      PLATFORM_ADMIN_NAME: 'Prod Super',
      PLATFORM_ADMIN_PASSWORD: strongPassword,
    });

    // Missing both flag and env var
    await expect(
      provisionFirstSuperAdmin(fake.db, {
        target: remoteTarget,
        credentials,
        allowProductionFlag: false,
        env: {},
        confirmOperator: async () => 'neondb:PROVISION',
      }),
    ).rejects.toMatchObject({
      code: 'PRODUCTION_OPT_IN_REQUIRED',
    });

    // Flag present, env var missing
    await expect(
      provisionFirstSuperAdmin(fake.db, {
        target: remoteTarget,
        credentials,
        allowProductionFlag: true,
        env: {},
        confirmOperator: async () => 'neondb:PROVISION',
      }),
    ).rejects.toMatchObject({
      code: 'PRODUCTION_OPT_IN_REQUIRED',
    });

    // Both opt-ins present, wrong confirmation phrase
    await expect(
      provisionFirstSuperAdmin(fake.db, {
        target: remoteTarget,
        credentials,
        allowProductionFlag: true,
        env: { PLATFORM_ADMIN_ALLOW_PRODUCTION: 'true' },
        confirmOperator: async () => 'PROVISION SUPER_ADMIN',
      }),
    ).rejects.toMatchObject({
      code: 'OPERATOR_CONFIRMATION_REQUIRED',
    });

    expect(fake.admins).toHaveLength(0);

    // Explicit opt-ins AND exact <dbName>:PROVISION confirmation succeed
    const okResult = await provisionFirstSuperAdmin(fake.db, {
      target: remoteTarget,
      credentials,
      allowProductionFlag: true,
      env: { PLATFORM_ADMIN_ALLOW_PRODUCTION: 'true' },
      confirmOperator: async ({ expectedConfirmation }) => {
        expect(expectedConfirmation).toBe('neondb:PROVISION');
        return expectedConfirmation;
      },
    });

    expect(okResult.status).toBe('provisioned');
    expect(fake.admins).toHaveLength(1);
  });

  it('detects NODE_ENV=production even on localhost as a production target', () => {
    const localProdTarget = inspectDatabaseTarget(validLocalUrl, 'production');
    expect(localProdTarget.isLocalHost).toBe(true);
    expect(localProdTarget.isProductionTarget).toBe(true);
  });

  it('verifies target database schema and database name before writing', async () => {
    const missingTableDb = createFakeProvisioningDb({
      inspectionRow: {
        databaseName: 'b2b_local',
        platformAdminTable: null,
        auditLogTable: 'AuditLog',
      },
    });

    const target = inspectDatabaseTarget(validLocalUrl, 'development');
    const credentials = parseProvisioningCredentials({
      PLATFORM_ADMIN_EMAIL: 'root@example.com',
      PLATFORM_ADMIN_NAME: 'Root Admin',
      PLATFORM_ADMIN_PASSWORD: strongPassword,
    });

    await expect(
      provisionFirstSuperAdmin(missingTableDb.db, {
        target,
        credentials,
        allowProductionFlag: false,
        env: {},
        confirmOperator: async () => 'PROVISION SUPER_ADMIN',
      }),
    ).rejects.toMatchObject({
      code: 'TARGET_DATABASE_VERIFICATION_FAILED',
    });
  });

  it('supports dry-run verification without creating admin or prompting for write confirmation', async () => {
    const fake = createFakeProvisioningDb();
    const target = inspectDatabaseTarget(validLocalUrl, 'development');
    const credentials = parseProvisioningCredentials({
      PLATFORM_ADMIN_EMAIL: 'dryrun@example.com',
      PLATFORM_ADMIN_NAME: 'Dry Run Admin',
      PLATFORM_ADMIN_PASSWORD: strongPassword,
    });
    const confirmOperator = vi.fn(async () => 'PROVISION SUPER_ADMIN');

    const result = await provisionFirstSuperAdmin(fake.db, {
      target,
      credentials,
      allowProductionFlag: false,
      dryRun: true,
      env: {},
      confirmOperator,
    });

    expect(result.status).toBe('dry_run');
    expect(confirmOperator).not.toHaveBeenCalled();
    expect(fake.admins).toHaveLength(0);
    expect(fake.auditLogs).toHaveLength(0);
  });

  it('never leaks credentials, passwords, or raw DB URLs in target summaries or errors', () => {
    const target = inspectDatabaseTarget(validRemoteUrl, 'production');
    const summary = formatSafeTargetSummary({
      target,
      verification: {
        verifiedDatabaseName: 'neondb',
        totalPlatformAdmins: 0,
        activeSuperAdmins: 0,
      },
      credentials: {
        email: 'admin@example.com',
        name: 'Platform Admin',
      },
    });

    expect(summary).toContain('ep-sample-pooler.us-east-2.aws.neon.tech:5432');
    expect(summary).toContain('neondb');
    expect(summary).not.toContain('TopSecretNeonPass');
    expect(summary).not.toContain('neondb_owner');
    expect(summary).not.toContain('postgresql://');

    let thrownMessage = '';
    try {
      inspectDatabaseTarget('not-a-valid-secret-url://user:secretpass', 'development');
    } catch (error) {
      thrownMessage =
        error instanceof PlatformAdminProvisioningError ? error.message : '';
    }
    expect(thrownMessage).not.toContain('secretpass');
  });

  it('validates email, name, password strength, and CLI flags strictly', () => {
    expect(() =>
      parseProvisioningCredentials({
        PLATFORM_ADMIN_EMAIL: 'invalid-email',
        PLATFORM_ADMIN_NAME: 'Admin',
        PLATFORM_ADMIN_PASSWORD: strongPassword,
      }),
    ).toThrow(PlatformAdminProvisioningError);

    expect(() =>
      parseProvisioningCredentials({
        PLATFORM_ADMIN_EMAIL: 'admin@example.com',
        PLATFORM_ADMIN_NAME: 'Admin',
        PLATFORM_ADMIN_PASSWORD: 'weakpassword',
      }),
    ).toThrow(PlatformAdminProvisioningError);

    expect(parseCliFlags(['--dry-run', '--allow-production'])).toEqual({
      allowProduction: true,
      dryRun: true,
      help: false,
    });

    expect(() => parseCliFlags(['--unknown-flag'])).toThrow(
      PlatformAdminProvisioningError,
    );
  });

  it('passes explicit maxWait and timeout options to $transaction after confirmation', async () => {
    const { db } = createFakeProvisioningDb();
    let capturedOptions: { maxWait?: number; timeout?: number } | undefined;
    const origTx = db.$transaction.bind(db);
    db.$transaction = async (fn, opts) => {
      capturedOptions = opts;
      return origTx(fn, opts);
    };

    const result = await provisionFirstSuperAdmin(db, {
      target: inspectDatabaseTarget('postgresql://postgres@127.0.0.1:5432/b2b_local', 'development'),
      credentials: parseProvisioningCredentials({
        PLATFORM_ADMIN_EMAIL: 'tx.test@example.com',
        PLATFORM_ADMIN_NAME: 'Tx Test Admin',
        PLATFORM_ADMIN_PASSWORD: 'StrongPassword!2026#9',
      }),
      allowProductionFlag: false,
      env: { NODE_ENV: 'development' },
      confirmOperator: async () => 'PROVISION SUPER_ADMIN',
    });

    expect(result.status).toBe('provisioned');
    expect(capturedOptions).toEqual({ maxWait: 10_000, timeout: 20_000 });
  });
});
