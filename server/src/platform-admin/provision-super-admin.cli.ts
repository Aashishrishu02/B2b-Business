import { config as loadDotenv } from 'dotenv';
import { createInterface } from 'node:readline/promises';
import { pathToFileURL } from 'node:url';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client.js';
import {
  formatSafeTargetSummary,
  inspectDatabaseTarget,
  parseProvisioningCredentials,
  PlatformAdminProvisioningError,
  provisionFirstSuperAdmin,
  type ProvisioningDbClient,
  validateProductionOptIn,
} from './platform-admin-provisioning.js';

export interface CliFlags {
  allowProduction: boolean;
  dryRun: boolean;
  help: boolean;
}

export function parseCliFlags(argv: string[]): CliFlags {
  const flags: CliFlags = {
    allowProduction: false,
    dryRun: false,
    help: false,
  };

  for (const arg of argv) {
    if (arg === '--allow-production') {
      flags.allowProduction = true;
    } else if (arg === '--dry-run') {
      flags.dryRun = true;
    } else if (arg === '--help' || arg === '-h') {
      flags.help = true;
    } else {
      throw new PlatformAdminProvisioningError(
        'INVALID_CONFIG',
        `Unknown CLI option: ${arg}`,
      );
    }
  }

  return flags;
}

function printUsage(): void {
  console.log(
    [
      'Provision the initial Platform SUPER_ADMIN account (one-time CLI bootstrap).',
      '',
      'Required environment variables:',
      '  DATABASE_URL                  Target PostgreSQL connection URL',
      '  PLATFORM_ADMIN_EMAIL          Initial SUPER_ADMIN email address',
      '  PLATFORM_ADMIN_NAME           Initial SUPER_ADMIN display name (2-120 chars)',
      '  PLATFORM_ADMIN_PASSWORD       Strong password (12-128 chars: upper, lower, digit, symbol)',
      '',
      'Production opt-in (required together for remote or NODE_ENV=production/staging DBs):',
      '  --allow-production            Explicit CLI flag opt-in',
      '  PLATFORM_ADMIN_ALLOW_PRODUCTION=true',
      '',
      'Options:',
      '  --dry-run                     Verify target DB and pre-flight checks without writing',
      '  --allow-production            Allow targeting production/remote PostgreSQL',
      '  -h, --help                    Show this help message',
    ].join('\n'),
  );
}

async function promptInteractiveConfirmation(params: {
  summary: string;
  expectedConfirmation: string;
}): Promise<string> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new PlatformAdminProvisioningError(
      'OPERATOR_CONFIRMATION_REQUIRED',
      'Interactive terminal (TTY) confirmation is required to provision a SUPER_ADMIN account.',
    );
  }

  console.log(`\n${params.summary}\n`);

  const rl = createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  try {
    return await rl.question(
      `Type "${params.expectedConfirmation}" to confirm and create this SUPER_ADMIN: `,
    );
  } finally {
    rl.close();
  }
}

export async function runCli(argv: string[] = process.argv.slice(2)): Promise<number> {
  loadDotenv({ quiet: true });

  let flags: CliFlags;
  try {
    flags = parseCliFlags(argv);
  } catch (error) {
    if (error instanceof PlatformAdminProvisioningError) {
      console.error(`[${error.code}] ${error.message}`);
      return 1;
    }
    throw error;
  }

  if (flags.help) {
    printUsage();
    return 0;
  }

  let prisma: PrismaClient | null = null;
  try {
    // Prefer DIRECT_URL for one-time CLI bootstrap so PgBouncer transaction poolers
    // do not interfere with interactive transactions or advisory locks.
    const connectionString =
      process.env.DIRECT_URL?.trim() || process.env.DATABASE_URL?.trim();

    const target = inspectDatabaseTarget(
      connectionString,
      process.env.NODE_ENV,
    );

    validateProductionOptIn(target, {
      allowProductionFlag: flags.allowProduction,
      env: process.env,
    });

    const credentials = parseProvisioningCredentials(process.env);

    const adapter = new PrismaPg({ connectionString: connectionString! });
    prisma = new PrismaClient({ adapter });
    await prisma.$connect();

    const result = await provisionFirstSuperAdmin(
      prisma as unknown as ProvisioningDbClient,
      {
        target,
        credentials,
        allowProductionFlag: flags.allowProduction,
        dryRun: flags.dryRun,
        env: process.env,
        confirmOperator: async ({ summary, expectedConfirmation }) =>
          promptInteractiveConfirmation({ summary, expectedConfirmation }),
      },
    );

    if (result.status === 'dry_run') {
      console.log(
        formatSafeTargetSummary({
          target: result.target,
          verification: result.verification,
          credentials: {
            email: result.admin.email,
            name: result.admin.name,
          },
        }),
      );
      console.log('\nDry run passed. Pre-flight checks succeeded; no changes were written.');
      return 0;
    }

    console.log('\nFirst SUPER_ADMIN provisioned successfully.');
    console.log(`  Email  : ${result.admin.email}`);
    console.log(`  Role   : ${result.admin.role}`);
    console.log(`  Status : ${result.admin.status}`);
    return 0;
  } catch (error) {
    if (error instanceof PlatformAdminProvisioningError) {
      console.error(`[${error.code}] ${error.message}`);
      return 1;
    }

    const errorCode =
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      typeof (error as { code?: unknown }).code === 'string'
        ? (error as { code: string }).code
        : 'UNKNOWN';

    console.error(
      `[PROVISIONING_FAILED] Unexpected error (${errorCode}). Secrets and connection details are omitted.`,
    );
    return 1;
  } finally {
    if (prisma) {
      await prisma.$disconnect();
    }
  }
}

const isDirectExecution =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectExecution) {
  runCli()
    .then((exitCode) => {
      process.exitCode = exitCode;
    })
    .catch(() => {
      console.error('[PROVISIONING_FAILED] Fatal CLI execution error.');
      process.exitCode = 1;
    });
}
