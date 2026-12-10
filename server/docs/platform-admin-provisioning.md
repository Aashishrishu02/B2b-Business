# Platform Admin First `SUPER_ADMIN` Provisioning & Password Rotation

## Security Model

- **No HTTP signup or bootstrap route:** `PlatformAdminController` (`server/src/platform-admin/platform-admin.controller.ts`) intentionally exposes only `login`, `refresh`, `logout`, and operator management endpoints. There is no public registration, bootstrap, or unauthenticated password-reset endpoint for platform operators.
- **Argon2id password hashing:** Passwords are hashed using `hashPassword()` in `server/src/common/utils/crypto.util.ts` (`argon2id`, 64 MiB memory, 3 passes, parallelism 1, 32-byte tag, 16-byte random salt).
- **One-time bootstrap lock:** Provisioning checks atomically inside a PostgreSQL transaction (guarded by `pg_advisory_xact_lock`) that:
  1. No `PlatformAdmin` record with the same normalized email already exists.
  2. No active (`status = 'ACTIVE'`) `SUPER_ADMIN` already exists.
- **Target database & production safeguards:**
  - Before any write, the CLI verifies `current_database()`, confirms `"PlatformAdmin"` and `"AuditLog"` tables exist, and inspects existing admin counts.
  - Non-local hosts (anything other than `localhost`, `127.0.0.1`, `::1`) or `NODE_ENV=production|staging` require **both** `--allow-production` and `PLATFORM_ADMIN_ALLOW_PRODUCTION=true`.
  - Every write requires explicit interactive terminal (TTY) confirmation.
  - Passwords, password hashes, database usernames/passwords, and raw `DATABASE_URL` strings are never printed to stdout/stderr or stored in `AuditLog` metadata.

---

## Required Environment Variables

| Variable | Required | Description |
|---|---|---|
| `DATABASE_URL` | Yes | Target PostgreSQL connection string |
| `PLATFORM_ADMIN_EMAIL` | Yes | Initial `SUPER_ADMIN` email address (trimmed & lowercased) |
| `PLATFORM_ADMIN_NAME` | Yes | Display name (`2–120` characters) |
| `PLATFORM_ADMIN_PASSWORD` | Yes | Strong password (`12–128` chars; uppercase, lowercase, number, and symbol; no leading/trailing spaces) |
| `PLATFORM_ADMIN_ALLOW_PRODUCTION` | Production only | Must equal `true` alongside `--allow-production` when targeting a remote or production/staging DB |

> **Security Tip:** Pass credentials via `read -s` into shell environment variables rather than inline command arguments so secrets are not recorded in `.zsh_history` / `.bash_history`, and `unset` them immediately afterward.

---

## Provisioning Workflow

### 1. Build the Backend

```bash
cd server
npm run build
```

### 2. Local Development Database Provisioning

1. Confirm Prisma migrations are applied to your local PostgreSQL database (`npx prisma migrate status`).
2. Read the credentials securely without saving the password in shell history:

```bash
export DATABASE_URL="postgresql://postgres:postgres@localhost:5432/b2b_local"
export PLATFORM_ADMIN_EMAIL="superadmin@your-domain.com"
export PLATFORM_ADMIN_NAME="Platform Owner"
printf "PLATFORM_ADMIN_PASSWORD: " && IFS= read -rs PLATFORM_ADMIN_PASSWORD && printf "\n" && export PLATFORM_ADMIN_PASSWORD
```

3. Run a non-mutating pre-flight verification (`--dry-run`):

```bash
npm run provision:super-admin -- --dry-run
```

4. Provision the account interactively (type `PROVISION SUPER_ADMIN` when prompted):

```bash
npm run provision:super-admin
```

5. Unset sensitive variables immediately:

```bash
unset PLATFORM_ADMIN_PASSWORD DATABASE_URL
```

### 3. Production Provisioning (Explicit Opt-In Required)

> Only perform this when authorized, after production migrations (`prisma migrate deploy`) have succeeded and you have verified the target database.

1. Set the target `DATABASE_URL` (pointing to production), operator details, and `PLATFORM_ADMIN_ALLOW_PRODUCTION=true` securely (`read -rs` for secrets).
2. Run a dry run first to verify the target host, database name, and existing admin count:

```bash
npm run provision:super-admin -- --allow-production --dry-run
```

3. Run the provisioning command in an interactive terminal and type `<database_name>:PROVISION` when prompted:

```bash
npm run provision:super-admin -- --allow-production
```

4. Immediately unset `PLATFORM_ADMIN_PASSWORD`, `PLATFORM_ADMIN_ALLOW_PRODUCTION`, and `DATABASE_URL`, and store the credential in your organization's password manager / vault.

---

## Safe Password Rotation Procedure

Because `PlatformAdmin` has no self-service reset endpoint by design, rotate an operator password out-of-band as follows:

1. **Generate a fresh Argon2id hash locally without writing the plaintext password to disk or history:**

```bash
cd server
node --input-type=module -e '
import { createInterface } from "node:readline/promises";
import { hashPassword } from "./dist/common/utils/crypto.util.js";
const rl = createInterface({ input: process.stdin, output: process.stdout });
const pw = await rl.question("New password (paste or enter): ");
rl.close();
console.log(await hashPassword(pw.trim()));
'
```

*(Prefer disabling terminal echo via `stty -echo` / `stty echo` before entering a production secret.)*

2. **Atomically update `"passwordHash"` and revoke all active refresh sessions in PostgreSQL:**

```sql
BEGIN;

UPDATE "PlatformAdmin"
SET "passwordHash" = '<GENERATED_ARGON2ID_HASH>',
    "updatedAt"    = NOW()
WHERE LOWER("email") = LOWER('<operator-email>');

UPDATE "PlatformRefreshSession"
SET "revokedAt" = NOW(),
    "updatedAt" = NOW()
WHERE "platformAdminId" = (
  SELECT "id" FROM "PlatformAdmin" WHERE LOWER("email") = LOWER('<operator-email>')
)
  AND "revokedAt" IS NULL;

INSERT INTO "AuditLog" (
  "id",
  "actorType",
  "platformAdminId",
  "action",
  "resourceType",
  "resourceId",
  "metadata",
  "createdAt"
)
SELECT
  gen_random_uuid(),
  'SYSTEM',
  "id",
  'PLATFORM_ADMIN_PASSWORD_ROTATED',
  'PlatformAdmin',
  "id",
  jsonb_build_object('source', 'operator-runbook', 'sessionsRevoked', true),
  NOW()
FROM "PlatformAdmin"
WHERE LOWER("email") = LOWER('<operator-email>');

COMMIT;
```

3. **Verify sign-in:** Log in at `/platform-admin/login` with the new password and confirm old refresh tokens can no longer call `/api/v1/platform/auth/refresh`.

### Emergency Recovery if the Only `SUPER_ADMIN` Is Locked Out or Compromised

1. Suspend the compromised/lost `SUPER_ADMIN` account and revoke its active `PlatformRefreshSession` rows:

```sql
BEGIN;
UPDATE "PlatformAdmin" SET "status" = 'SUSPENDED', "updatedAt" = NOW()
WHERE LOWER("email") = LOWER('<old-super-admin-email>');
UPDATE "PlatformRefreshSession" SET "revokedAt" = NOW(), "updatedAt" = NOW()
WHERE "platformAdminId" IN (
  SELECT "id" FROM "PlatformAdmin" WHERE LOWER("email") = LOWER('<old-super-admin-email>')
) AND "revokedAt" IS NULL;
COMMIT;
```

2. Re-run `npm run provision:super-admin` (adding `--allow-production` + `PLATFORM_ADMIN_ALLOW_PRODUCTION=true` if remote/production) with a new operator email — bootstrap is permitted once zero `ACTIVE` `SUPER_ADMIN` accounts remain.
