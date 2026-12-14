import { randomUUID } from 'node:crypto';
import {
  BadGatewayException,
  ConflictException,
  ForbiddenException,
  ServiceUnavailableException,
  UnauthorizedException,
  ValidationPipe,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Auth } from 'googleapis';
import { AgencyClientsService } from '../agency/agency-clients.service.js';
import { LocationAssignmentsService } from '../agency/location-assignments.service.js';
import { TenantAccessPolicyService } from '../agency/tenant-access-policy.service.js';
import { AuditService } from '../audit/audit.service.js';
import { QuotaExceededException } from '../common/exceptions/app.exceptions.js';
import { AllExceptionsFilter } from '../common/filters/all-exceptions.filter.js';
import { DatabaseService } from '../database/database.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { GoogleCallbackQueryDto } from './dto/google.dto.js';
import {
  AgencyClientStatus,
  ClientAccessRole,
  GoogleConnectionStatus,
  MembershipStatus,
  OrganizationRole,
  OrganizationStatus,
  OrganizationType,
  PlanInterval,
  SubscriptionStatus,
  UsageMetricType,
} from '../generated/prisma/enums.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { RedisService } from '../queue/redis.service.js';
import { UsageService } from '../usage/usage.service.js';
import type { GbpApiClientService } from './gbp-api-client.service.js';
import type { GbpRetentionService } from './gbp-retention.service.js';
import { GbpSyncService } from './gbp-sync.service.js';
import { GoogleOAuthService } from './google-oauth.service.js';
import { TokenEncryptionService } from './token-encryption.service.js';

function createTestHarness() {
  const store = {
    organizations: [
      {
        id: 'org-cust',
        name: 'Acme Bakery',
        slug: 'acme-bakery',
        type: OrganizationType.BUSINESS,
        status: OrganizationStatus.ACTIVE,
      },
      {
        id: 'org-agency',
        name: 'Summit Digital Agency',
        slug: 'summit-agency',
        type: OrganizationType.AGENCY,
        status: OrganizationStatus.ACTIVE,
      },
    ],
    memberships: [
      {
        id: 'mem-cust-owner',
        organizationId: 'org-cust',
        userId: 'user-cust',
        role: OrganizationRole.OWNER,
        status: MembershipStatus.ACTIVE,
      },
      {
        id: 'mem-agency-owner',
        organizationId: 'org-agency',
        userId: 'user-agency-owner',
        role: OrganizationRole.OWNER,
        status: MembershipStatus.ACTIVE,
      },
      {
        id: 'mem-agency-manager',
        organizationId: 'org-agency',
        userId: 'user-agency-manager',
        role: OrganizationRole.MANAGER,
        status: MembershipStatus.ACTIVE,
      },
      {
        id: 'mem-client-a-owner',
        organizationId: 'org-agency',
        userId: 'user-client-a',
        role: OrganizationRole.VIEWER,
        status: MembershipStatus.ACTIVE,
      },
      {
        id: 'mem-client-b-viewer',
        organizationId: 'org-agency',
        userId: 'user-client-b-viewer',
        role: OrganizationRole.VIEWER,
        status: MembershipStatus.ACTIVE,
      },
    ],
    agencyClients: [] as Array<Record<string, any>>,
    clientMemberships: [] as Array<Record<string, any>>,
    locationAssignments: [] as Array<Record<string, any>>,
    googleConnections: [] as Array<Record<string, any>>,
    googleAccounts: [] as Array<Record<string, any>>,
    locations: [] as Array<Record<string, any>>,
    plans: [] as Array<Record<string, any>>,
    planLimits: [] as Array<Record<string, any>>,
    subscriptions: [] as Array<Record<string, any>>,
    usageRecords: [] as Array<Record<string, any>>,
    auditLogs: [] as Array<Record<string, any>>,
  };

  const redisKV = new Map<string, string>();
  const redisStub = {
    getClient: () => ({
      set: async (k: string, v: string, ...args: unknown[]) => {
        if (args.includes('NX') && redisKV.has(k)) {
          return null;
        }
        redisKV.set(k, v);
        return 'OK';
      },
      get: async (k: string) => redisKV.get(k) ?? null,
      del: async (k: string) => {
        redisKV.delete(k);
        return 1;
      },
      eval: async (_script: string, _numKeys: number, key: string, token: string) => {
        if (redisKV.get(key) === token) {
          redisKV.delete(key);
          return 1;
        }
        return 0;
      },
    }),
  } as unknown as RedisService;

  const prisma = {
    organization: {
      findUnique: async ({ where }: any) =>
        store.organizations.find(
          (o) => o.id === where.id,
        ) ?? null,
    },
    $transaction: async (input: unknown) => {
      if (Array.isArray(input)) {
        return Promise.all(input);
      }
      if (typeof input === 'function') {
        return (input as (tx: unknown) => Promise<unknown>)(prisma);
      }
      return input;
    },
    organizationMembership: {
      findUnique: async ({ where }: any) => {
        const key = where.organizationId_userId;
        const m = store.memberships.find(
          (row) =>
            row.organizationId === key.organizationId &&
            row.userId === key.userId,
        );
        if (!m) return null;
        const org = store.organizations.find((o) => o.id === m.organizationId);
        return { ...m, organization: org };
      },
      findFirst: async ({ where }: any) =>
        store.memberships.find(
          (m) =>
            (!where.id || m.id === where.id) &&
            (!where.organizationId || m.organizationId === where.organizationId),
        ) ?? null,
    },
    agencyClient: {
      findMany: async ({ where }: any) =>
        store.agencyClients
          .filter(
            (c) =>
              c.organizationId === where.organizationId &&
              (!where.id?.in || where.id.in.includes(c.id)),
          )
          .map((c) => ({
            ...c,
            _count: {
              googleConnections: store.googleConnections.filter(
                (g) => g.agencyClientId === c.id,
              ).length,
              googleAccounts: store.googleAccounts.filter(
                (a) => a.agencyClientId === c.id,
              ).length,
              locations: store.locations.filter(
                (l) => l.agencyClientId === c.id,
              ).length,
              memberships: store.clientMemberships.filter(
                (m) => m.agencyClientId === c.id,
              ).length,
              invitations: 0,
            },
          })),
      findFirst: async ({ where }: any) => {
        const c = store.agencyClients.find(
          (row) =>
            (!where.id || row.id === where.id) &&
            (!where.organizationId ||
              row.organizationId === where.organizationId),
        );
        if (!c) return null;
        return {
          ...c,
          googleConnections: store.googleConnections.filter(
            (g) => g.agencyClientId === c.id,
          ),
          googleAccounts: store.googleAccounts.filter(
            (a) => a.agencyClientId === c.id,
          ),
          locations: store.locations.filter((l) => l.agencyClientId === c.id),
          memberships: store.clientMemberships.filter(
            (m) => m.agencyClientId === c.id,
          ),
          invitations: [],
        };
      },
      findUnique: async ({ where }: any) => {
        const k = where.organizationId_slug;
        if (!k) return null;
        return (
          store.agencyClients.find(
            (c) =>
              c.organizationId === k.organizationId && c.slug === k.slug,
          ) ?? null
        );
      },
      create: async ({ data }: any) => {
        const row = {
          id: randomUUID(),
          createdAt: new Date(),
          updatedAt: new Date(),
          offboardingStatus: 'NONE',
          ...data,
        };
        store.agencyClients.push(row);
        return row;
      },
      count: async ({ where }: any) =>
        store.agencyClients.filter((c) => {
          if (c.organizationId !== where.organizationId) return false;
          if (where.status?.not && c.status === where.status.not) return false;
          return true;
        }).length,
    },
    clientMembership: {
      findMany: async ({ where }: any) =>
        store.clientMemberships
          .filter(
            (m) =>
              m.organizationId === where.organizationId &&
              m.userId === where.userId &&
              m.status === where.status,
          )
          .map((m) => ({
            ...m,
            agencyClient: store.agencyClients.find(
              (c) => c.id === m.agencyClientId,
            ),
          })),
      findUnique: async ({ where }: any) => {
        const k = where.agencyClientId_userId;
        const m = store.clientMemberships.find(
          (row) =>
            row.agencyClientId === k.agencyClientId && row.userId === k.userId,
        );
        if (!m) return null;
        return {
          ...m,
          agencyClient: store.agencyClients.find(
            (c) => c.id === m.agencyClientId,
          ),
        };
      },
    },
    locationAssignment: {
      findMany: async ({ where }: any) =>
        store.locationAssignments.filter((a) => {
          if (a.organizationId !== where.organizationId) return false;
          if (where.isActive !== undefined && a.isActive !== where.isActive) {
            return false;
          }
          if (where.membershipId && a.membershipId !== where.membershipId) {
            return false;
          }
          if (where.agencyClientId?.in) {
            return Boolean(
              a.agencyClientId &&
                where.agencyClientId.in.includes(a.agencyClientId),
            );
          }
          return true;
        }),
      count: async ({ where }: any) =>
        store.locationAssignments.filter(
          (a) =>
            a.organizationId === where.organizationId &&
            (where.isActive === undefined || a.isActive === where.isActive),
        ).length,
      upsert: async ({ where, create, update }: any) => {
        const key =
          where.locationId_membershipId ?? where.locationId_agencyClientId;
        const existing = store.locationAssignments.find((a) =>
          where.locationId_membershipId
            ? a.locationId === key.locationId &&
              a.membershipId === key.membershipId
            : a.locationId === key.locationId &&
              a.agencyClientId === key.agencyClientId,
        );
        if (existing) {
          Object.assign(existing, update, { updatedAt: new Date() });
          return existing;
        }
        const row = {
          id: randomUUID(),
          createdAt: new Date(),
          updatedAt: new Date(),
          ...create,
        };
        store.locationAssignments.push(row);
        return row;
      },
    },
    googleConnection: {
      findUnique: async ({ where }: any) => {
        const k = where.organizationId_googleSubjectId;
        const row = store.googleConnections.find(
          (c) =>
            c.organizationId === k.organizationId &&
            c.googleSubjectId === k.googleSubjectId,
        );
        if (!row) return null;
        return {
          ...row,
          _count: {
            googleAccounts: store.googleAccounts.filter(
              (a) => a.googleConnectionId === row.id,
            ).length,
          },
        };
      },
      findFirst: async ({ where }: any) =>
        store.googleConnections.find(
          (c) =>
            (!where.id || c.id === where.id) &&
            (!where.organizationId || c.organizationId === where.organizationId),
        ) ?? null,
      findMany: async ({ where, select }: any) =>
        store.googleConnections
          .filter((c) => {
            if (where.organizationId && c.organizationId !== where.organizationId) {
              return false;
            }
            if (where.status && c.status !== where.status) return false;
            if (
              where.agencyClientId !== undefined &&
              typeof where.agencyClientId === 'string' &&
              c.agencyClientId !== where.agencyClientId
            ) {
              return false;
            }
            if (
              where.agencyClientId?.in &&
              !where.agencyClientId.in.includes(c.agencyClientId)
            ) {
              return false;
            }
            return true;
          })
          .map((c) => {
            const accts = store.googleAccounts
              .filter((a) => a.googleConnectionId === c.id)
              .map((a) => ({
                ...a,
                _count: {
                  locations: store.locations.filter(
                    (l) => l.googleAccountId === a.id,
                  ).length,
                },
              }));
            const full = {
              ...c,
              googleAccounts: accts,
              agencyClient:
                store.agencyClients.find((cl) => cl.id === c.agencyClientId) ??
                null,
              _count: { googleAccounts: accts.length },
            };
            if (!select) return full;
            const projected: Record<string, unknown> = {};
            for (const key of Object.keys(select)) {
              if (select[key]) projected[key] = full[key as keyof typeof full];
            }
            return projected;
          }),
      count: async ({ where }: any) =>
        store.googleConnections.filter((c) => {
          if (where.organizationId && c.organizationId !== where.organizationId) {
            return false;
          }
          if (where.status?.in && !where.status.in.includes(c.status)) {
            return false;
          }
          return true;
        }).length,
      upsert: async ({ where, create, update }: any) => {
        const k = where.organizationId_googleSubjectId;
        const existing = store.googleConnections.find(
          (c) =>
            c.organizationId === k.organizationId &&
            c.googleSubjectId === k.googleSubjectId,
        );
        if (existing) {
          Object.assign(existing, update, { updatedAt: new Date() });
          return existing;
        }
        const row = {
          id: randomUUID(),
          lastSyncedAt: null,
          lastError: null,
          disconnectedAt: null,
          createdAt: new Date(),
          updatedAt: new Date(),
          ...create,
        };
        store.googleConnections.push(row);
        return row;
      },
      update: async ({ where, data }: any) => {
        const row = store.googleConnections.find((c) => c.id === where.id);
        if (!row) throw new Error('Connection not found');
        Object.assign(row, data, { updatedAt: new Date() });
        return row;
      },
    },
    googleAccount: {
      findFirst: async ({ where }: any) =>
        store.googleAccounts.find(
          (a) =>
            (!where.id || a.id === where.id) &&
            (!where.organizationId || a.organizationId === where.organizationId),
        ) ?? null,
      findMany: async ({ where, select }: any) =>
        store.googleAccounts
          .filter((a) => {
            if (where.organizationId && a.organizationId !== where.organizationId) {
              return false;
            }
            if (where.id && a.id !== where.id) return false;
            if (where.status && a.status !== where.status) return false;
            if (
              where.googleConnectionId &&
              a.googleConnectionId !== where.googleConnectionId
            ) {
              return false;
            }
            if (where.googleConnection?.status) {
              const conn = store.googleConnections.find(
                (c) => c.id === a.googleConnectionId,
              );
              if (!conn || conn.status !== where.googleConnection.status) {
                return false;
              }
            }
            if (
              where.agencyClientId &&
              typeof where.agencyClientId === 'string' &&
              a.agencyClientId !== where.agencyClientId
            ) {
              return false;
            }
            if (
              where.agencyClientId?.in &&
              !where.agencyClientId.in.includes(a.agencyClientId)
            ) {
              return false;
            }
            return true;
          })
          .map((a) => {
            if (!select?.googleConnection) return a;
            const conn =
              store.googleConnections.find(
                (c) => c.id === a.googleConnectionId,
              ) ?? null;
            return {
              ...a,
              googleConnection: conn
                ? {
                    id: conn.id,
                    googleEmail: conn.googleEmail,
                    status: conn.status,
                  }
                : null,
            };
          }),
      upsert: async ({ where, create, update }: any) => {
        const k = where.organizationId_accountResourceName;
        const existing = store.googleAccounts.find(
          (a) =>
            a.organizationId === k.organizationId &&
            a.accountResourceName === k.accountResourceName,
        );
        if (existing) {
          Object.assign(existing, update, { updatedAt: new Date() });
          return existing;
        }
        const row = {
          id: randomUUID(),
          lastSyncError: null,
          lastSyncedAt: null,
          createdAt: new Date(),
          updatedAt: new Date(),
          ...create,
        };
        store.googleAccounts.push(row);
        return row;
      },
      update: async ({ where, data }: any) => {
        const row = store.googleAccounts.find((a) => a.id === where.id);
        if (row) Object.assign(row, data, { updatedAt: new Date() });
        return row;
      },
      updateMany: async ({ where, data }: any) => {
        let count = 0;
        for (const a of store.googleAccounts) {
          if (
            (!where.googleConnectionId ||
              a.googleConnectionId === where.googleConnectionId) &&
            (!where.organizationId || a.organizationId === where.organizationId)
          ) {
            Object.assign(a, data, { updatedAt: new Date() });
            count++;
          }
        }
        return { count };
      },
    },
    location: {
      findFirst: async ({ where }: any) =>
        store.locations.find(
          (l) =>
            (!where.id || l.id === where.id) &&
            (!where.organizationId || l.organizationId === where.organizationId),
        ) ?? null,
      findUnique: async ({ where }: any) => {
        const k = where.googleAccountId_googleLocationId;
        if (!k) return null;
        return (
          store.locations.find(
            (l) =>
              l.googleAccountId === k.googleAccountId &&
              l.googleLocationId === k.googleLocationId,
          ) ?? null
        );
      },
      findMany: async ({ where }: any) =>
        store.locations.filter((l) => {
          if (where.organizationId && l.organizationId !== where.organizationId) {
            return false;
          }
          if (where.isActive !== undefined && l.isActive !== where.isActive) {
            return false;
          }
          if (
            where.googleAccountId &&
            l.googleAccountId !== where.googleAccountId
          ) {
            return false;
          }
          if (
            where.agencyClientId?.in &&
            !where.agencyClientId.in.includes(l.agencyClientId)
          ) {
            return false;
          }
          if (where.id?.in && !where.id.in.includes(l.id)) {
            return false;
          }
          return true;
        }),
      count: async ({ where }: any) =>
        store.locations.filter((l) => {
          if (where.organizationId && l.organizationId !== where.organizationId) {
            return false;
          }
          if (
            where.agencyClientId !== undefined &&
            l.agencyClientId !== where.agencyClientId
          ) {
            return false;
          }
          if (where.isActive !== undefined && l.isActive !== where.isActive) {
            return false;
          }
          return true;
        }).length,
      groupBy: async ({ where }: any) => {
        const counts = new Map<string, number>();
        for (const l of store.locations) {
          if (where.organizationId && l.organizationId !== where.organizationId) {
            continue;
          }
          if (!l.agencyClientId || !l.isActive) continue;
          counts.set(
            l.agencyClientId,
            (counts.get(l.agencyClientId) ?? 0) + 1,
          );
        }
        return Array.from(counts.entries()).map(([agencyClientId, count]) => ({
          agencyClientId,
          _count: { id: count },
        }));
      },
      upsert: async ({ where, create, update }: any) => {
        const k = where.googleAccountId_googleLocationId;
        const existing = store.locations.find(
          (l) =>
            l.googleAccountId === k.googleAccountId &&
            l.googleLocationId === k.googleLocationId,
        );
        if (existing) {
          Object.assign(existing, update, { updatedAt: new Date() });
          return existing;
        }
        const row = {
          id: randomUUID(),
          totalReviewCount: 0,
          averageRating: null,
          createdAt: new Date(),
          updatedAt: new Date(),
          ...create,
        };
        store.locations.push(row);
        return row;
      },
      update: async ({ where, data }: any) => {
        const row = store.locations.find((l) => l.id === where.id);
        if (row) Object.assign(row, data, { updatedAt: new Date() });
        return row;
      },
    },
    plan: {
      findFirst: async ({ where }: any) => {
        const p = store.plans.find(
          (row) =>
            (where.isDefault === undefined || row.isDefault === where.isDefault) &&
            (where.isActive === undefined || row.isActive === where.isActive),
        );
        if (!p) return null;
        return {
          ...p,
          limits: store.planLimits.filter((l) => l.planId === p.id),
        };
      },
    },
    subscription: {
      findFirst: async ({ where }: any) =>
        store.subscriptions.find(
          (s) =>
            s.organizationId === where.organizationId &&
            (!where.status?.in || where.status.in.includes(s.status)),
        ) ?? null,
      findUnique: async ({ where }: any) => {
        const sub = store.subscriptions.find((s) => s.id === where.id);
        if (!sub) return null;
        const plan = store.plans.find((p) => p.id === sub.planId);
        return {
          ...sub,
          plan: plan
            ? {
                ...plan,
                limits: store.planLimits.filter((l) => l.planId === plan.id),
              }
            : null,
        };
      },
    },
    usageRecord: {
      findMany: async ({ where }: any) =>
        store.usageRecords.filter(
          (r) => r.organizationId === where.organizationId,
        ),
      findUnique: async ({ where }: any) => {
        const k = where.organizationId_metricType_periodStart_periodEnd;
        return (
          store.usageRecords.find(
            (r) =>
              r.organizationId === k.organizationId &&
              r.metricType === k.metricType,
          ) ?? null
        );
      },
      upsert: async ({ where, create, update }: any) => {
        const k = where.organizationId_metricType_periodStart_periodEnd;
        const existing = store.usageRecords.find(
          (r) =>
            r.organizationId === k.organizationId &&
            r.metricType === k.metricType,
        );
        if (existing) {
          existing.quantity += update.quantity.increment;
          return existing;
        }
        const row = { id: randomUUID(), ...create };
        store.usageRecords.push(row);
        return row;
      },
    },
    auditLog: {
      create: async ({ data }: any) => {
        const row = { id: randomUUID(), createdAt: new Date(), ...data };
        store.auditLogs.push(row);
        return row;
      },
    },
  } as unknown as PrismaService;

  const configService = new ConfigService({
    port: 5001,
    jwt: { accessSecret: 'test-access-secret-must-be-at-least-32-chars!!' },
    google: {
      clientId: '1234567890-test.apps.googleusercontent.com',
      clientSecret: 'GOCSPX-test-secret',
      redirectUri: 'http://localhost:5001/api/v1/google/callback',
      tokenEncryptionKey: 'test-32-byte-token-encryption-key-material!',
    },
  });

  const database = new DatabaseService(prisma);
  const auditService = new AuditService(prisma, database);
  const usageService = new UsageService(prisma);
  const tokenEncryption = new TokenEncryptionService(configService);
  const accessPolicy = new TenantAccessPolicyService(prisma);
  const oauthService = new GoogleOAuthService(
    configService,
    prisma,
    redisStub,
    tokenEncryption,
    auditService,
    usageService,
  );

  return {
    store,
    prisma,
    redisKV,
    redisStub,
    configService,
    auditService,
    usageService,
    tokenEncryption,
    accessPolicy,
    oauthService,
  };
}

function makeIdToken(sub: string, email: string): string {
  const header = Buffer.from(JSON.stringify({ alg: 'none' })).toString(
    'base64url',
  );
  const payload = Buffer.from(JSON.stringify({ sub, email })).toString(
    'base64url',
  );
  return `${header}.${payload}.sig`;
}

describe('Multiple Google Accounts & Agency GBP Integration', () => {
  it('1 & 2. allows a customer to connect multiple Google accounts and prevents duplicates without accidental overwrite', async () => {
    const h = createTestHarness();

    let nextIdentity = { sub: 'sub-google-1', email: 'owner1@gmail.com' };
    let nextRefreshToken = 'refresh-token-1';

    vi.spyOn(h.oauthService, 'createOAuth2Client').mockImplementation(
      () =>
        ({
          generateAuthUrl: (opts: { state: string; prompt?: string }) =>
            `https://accounts.google.com/o/oauth2/v2/auth?prompt=${encodeURIComponent(opts.prompt ?? '')}&state=${encodeURIComponent(opts.state)}&scope=https%3A%2F%2Fwww.googleapis.com%2Fauth%2Fbusiness.manage`,
          getToken: async () => ({
            tokens: {
              access_token: `access-${nextIdentity.sub}`,
              refresh_token: nextRefreshToken,
              expiry_date: Date.now() + 3600_000,
              id_token: makeIdToken(nextIdentity.sub, nextIdentity.email),
              scope:
                'https://www.googleapis.com/auth/business.manage https://www.googleapis.com/auth/userinfo.email',
            },
          }),
          setCredentials: () => undefined,
          revokeToken: async () => undefined,
        }) as unknown as Auth.OAuth2Client,
    );

    // Connect first Google account
    const { authorizationUrl: url1 } =
      await h.oauthService.createAuthorizationUrl('org-cust', 'user-cust');
    expect(url1).toContain('prompt=select_account');
    const state1 = new URL(url1).searchParams.get('state')!;
    const cb1 = await h.oauthService.handleCallback('code-1', state1);
    expect(cb1.connection.googleEmail).toBe('owner1@gmail.com');

    // Connect second distinct Google account for the same customer
    nextIdentity = { sub: 'sub-google-2', email: 'owner2@gmail.com' };
    nextRefreshToken = 'refresh-token-2';
    const { authorizationUrl: url2 } =
      await h.oauthService.createAuthorizationUrl('org-cust', 'user-cust');
    const state2 = new URL(url2).searchParams.get('state')!;
    const cb2 = await h.oauthService.handleCallback('code-2', state2);
    expect(cb2.connection.googleEmail).toBe('owner2@gmail.com');

    const connections = await h.oauthService.listConnections('org-cust');
    expect(connections).toHaveLength(2);
    // Refresh tokens must never be returned in listConnections
    expect((connections[0] as Record<string, unknown>).refreshTokenEncrypted).toBeUndefined();

    // Attempting to add owner1@gmail.com again via Add flow is rejected as duplicate
    nextIdentity = { sub: 'sub-google-1', email: 'owner1@gmail.com' };
    const { authorizationUrl: urlDup } =
      await h.oauthService.createAuthorizationUrl('org-cust', 'user-cust');
    const stateDup = new URL(urlDup).searchParams.get('state')!;
    await expect(
      h.oauthService.handleCallback('code-dup', stateDup),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('3 & 11. syncs multiple GBP locations under one account and handles empty GBP accounts/locations gracefully', async () => {
    const h = createTestHarness();
    h.store.googleConnections.push(
      {
        id: 'conn-rich',
        organizationId: 'org-cust',
        googleSubjectId: 'sub-rich',
        googleEmail: 'rich@gmail.com',
        accessTokenEncrypted: h.tokenEncryption.encrypt('valid-access'),
        refreshTokenEncrypted: h.tokenEncryption.encrypt('valid-refresh'),
        accessTokenExpiresAt: new Date(Date.now() + 3600_000),
        status: GoogleConnectionStatus.ACTIVE,
        agencyClientId: null,
      },
      {
        id: 'conn-empty',
        organizationId: 'org-cust',
        googleSubjectId: 'sub-empty',
        googleEmail: 'empty@gmail.com',
        accessTokenEncrypted: h.tokenEncryption.encrypt('valid-access-2'),
        refreshTokenEncrypted: h.tokenEncryption.encrypt('valid-refresh-2'),
        accessTokenExpiresAt: new Date(Date.now() + 3600_000),
        status: GoogleConnectionStatus.ACTIVE,
        agencyClientId: null,
      },
    );

    vi.spyOn(h.oauthService, 'createOAuth2Client').mockReturnValue({
      setCredentials: () => undefined,
    } as unknown as Auth.OAuth2Client);

    const mockApiClient = {
      listAccounts: async () => [],
      listLocations: async (_auth: unknown, accountName: string) => {
        if (accountName === 'accounts/acc-rich') {
          return [
            { name: 'locations/loc-101', title: 'Bakery Downtown' },
            { name: 'locations/loc-102', title: 'Bakery Uptown' },
          ];
        }
        return [];
      },
      getLocationAttributes: async () => ({ attributes: [] }),
    } as unknown as GbpApiClientService;

    let callIdx = 0;
    vi.spyOn(mockApiClient, 'listAccounts').mockImplementation(async () => {
      callIdx++;
      if (callIdx === 1) {
        return [
          { name: 'accounts/acc-rich', accountName: 'Rich Bakery Group' },
          { name: 'accounts/acc-empty-locs', accountName: 'Empty Locations Group' },
        ];
      }
      return [];
    });

    const syncService = new GbpSyncService(
      h.prisma,
      new DatabaseService(h.prisma),
      h.oauthService,
      mockApiClient,
      h.auditService,
      h.usageService,
    );

    // Sync rich connection: 2 GBP accounts, 2 locations under acc-rich and 0 under acc-empty-locs
    const richRes = await syncService.syncConnectionFull('org-cust', 'conn-rich', {
      actorUserId: 'user-cust',
    });
    expect(richRes.accountsSynced).toBe(2);
    expect(richRes.locationsSynced).toBe(2);
    expect(h.store.locations).toHaveLength(2);
    expect(h.store.googleAccounts[0].lastSyncedAt).toBeInstanceOf(Date);

    // Sync empty GBP connection (0 GBP accounts returned): succeeds gracefully
    const emptyRes = await syncService.syncConnectionFull('org-cust', 'conn-empty', {
      actorUserId: 'user-cust',
    });
    expect(emptyRes.accountsSynced).toBe(0);
    expect(emptyRes.locationsSynced).toBe(0);

    const listed = await h.oauthService.listConnections('org-cust');
    const richListed = listed.find((c) => c.id === 'conn-rich');
    const emptyListed = listed.find((c) => c.id === 'conn-empty');
    expect(richListed?.lastSyncedAt).toBeInstanceOf(Date);
    expect(emptyListed?.lastSyncedAt).toBeNull();
  });

  it('4, 5 & 6. isolates agency clients, client Google accounts, syncs, and blocks unauthorized access', async () => {
    const h = createTestHarness();
    const clientsService = new AgencyClientsService(
      h.prisma,
      h.auditService,
      h.accessPolicy,
      h.oauthService,
      {} as GbpRetentionService,
      h.usageService,
    );

    const ownerCtx = {
      organizationId: 'org-agency',
      organizationName: 'Summit Digital Agency',
      organizationSlug: 'summit-agency',
      organizationStatus: OrganizationStatus.ACTIVE,
      organizationType: OrganizationType.AGENCY,
      membershipId: 'mem-agency-owner',
      role: OrganizationRole.OWNER,
    };

    const clientA = await clientsService.createClient(
      ownerCtx,
      'user-agency-owner',
      { name: 'Client Alpha' },
    );
    const clientB = await clientsService.createClient(
      ownerCtx,
      'user-agency-owner',
      { name: 'Client Beta' },
    );

    h.store.clientMemberships.push(
      {
        id: 'cm-a',
        organizationId: 'org-agency',
        agencyClientId: clientA.id,
        userId: 'user-client-a',
        clientRole: ClientAccessRole.CLIENT_OWNER,
        status: MembershipStatus.ACTIVE,
        canViewAnalytics: true,
        canViewReviews: true,
        canDraftReplies: true,
        canPublishReplies: true,
        canManageConnections: true,
        canTriggerSync: true,
      },
      {
        id: 'cm-b-viewer',
        organizationId: 'org-agency',
        agencyClientId: clientB.id,
        userId: 'user-client-b-viewer',
        clientRole: ClientAccessRole.CLIENT_VIEWER,
        status: MembershipStatus.ACTIVE,
        canViewAnalytics: true,
        canViewReviews: true,
        canDraftReplies: false,
        canPublishReplies: false,
        canManageConnections: false,
        canTriggerSync: false,
      },
    );

    h.store.googleConnections.push(
      {
        id: 'conn-a1',
        organizationId: 'org-agency',
        agencyClientId: clientA.id,
        googleSubjectId: 'sub-a1',
        googleEmail: 'alpha1@client.com',
        accessTokenEncrypted: h.tokenEncryption.encrypt('tok-a1'),
        refreshTokenEncrypted: h.tokenEncryption.encrypt('ref-a1'),
        accessTokenExpiresAt: new Date(Date.now() + 3600_000),
        status: GoogleConnectionStatus.ACTIVE,
      },
      {
        id: 'conn-a2',
        organizationId: 'org-agency',
        agencyClientId: clientA.id,
        googleSubjectId: 'sub-a2',
        googleEmail: 'alpha2@client.com',
        accessTokenEncrypted: h.tokenEncryption.encrypt('tok-a2'),
        refreshTokenEncrypted: h.tokenEncryption.encrypt('ref-a2'),
        accessTokenExpiresAt: new Date(Date.now() + 3600_000),
        status: GoogleConnectionStatus.ACTIVE,
      },
      {
        id: 'conn-b1',
        organizationId: 'org-agency',
        agencyClientId: clientB.id,
        googleSubjectId: 'sub-b1',
        googleEmail: 'beta1@client.com',
        accessTokenEncrypted: h.tokenEncryption.encrypt('tok-b1'),
        refreshTokenEncrypted: h.tokenEncryption.encrypt('ref-b1'),
        accessTokenExpiresAt: new Date(Date.now() + 3600_000),
        status: GoogleConnectionStatus.ACTIVE,
      },
    );

    // Client A owner only sees Client A connections and cannot access Client B
    const clientACtx = {
      organizationId: 'org-agency',
      organizationName: 'Summit Digital Agency',
      organizationSlug: 'summit-agency',
      organizationStatus: OrganizationStatus.ACTIVE,
      organizationType: OrganizationType.AGENCY,
      membershipId: 'mem-client-a-owner',
      role: OrganizationRole.VIEWER,
    };

    const visibleClientsForA = await clientsService.listClients(
      clientACtx,
      'user-client-a',
    );
    expect(visibleClientsForA.map((c) => c.id)).toEqual([clientA.id]);

    await expect(
      clientsService.getClientDetails(clientACtx, 'user-client-a', clientB.id),
    ).rejects.toBeInstanceOf(ForbiddenException);

    // Client A owner can manage & sync Client A, NOT Client B
    expect(
      await h.accessPolicy.canManageClientConnection(
        clientACtx,
        'user-client-a',
        clientA.id,
      ),
    ).toBe(true);
    expect(
      await h.accessPolicy.canManageClientConnection(
        clientACtx,
        'user-client-a',
        clientB.id,
      ),
    ).toBe(false);
    expect(
      await h.accessPolicy.canSyncClient(
        clientACtx,
        'user-client-a',
        clientB.id,
      ),
    ).toBe(false);

    // Unassigned agency MANAGER cannot automatically manage/sync client Google connections
    const unassignedManagerCtx = {
      ...ownerCtx,
      membershipId: 'mem-agency-manager',
      role: OrganizationRole.MANAGER,
    };
    expect(
      await h.accessPolicy.canManageClientConnection(
        unassignedManagerCtx,
        'user-agency-manager',
        clientA.id,
      ),
    ).toBe(false);
    expect(
      await h.accessPolicy.canSyncClient(
        unassignedManagerCtx,
        'user-agency-manager',
        clientA.id,
      ),
    ).toBe(false);

    // CLIENT_VIEWER on Client B cannot manage or sync Client B
    const viewerCtx = {
      ...ownerCtx,
      membershipId: 'mem-client-b-viewer',
      role: OrganizationRole.VIEWER,
    };
    expect(
      await h.accessPolicy.canSyncClient(
        viewerCtx,
        'user-client-b-viewer',
        clientB.id,
      ),
    ).toBe(false);
  });

  it('7 & 8. refreshes expired tokens safely under concurrency, validates OAuth state, and marks revoked tokens REAUTH_REQUIRED', async () => {
    const h = createTestHarness();
    h.store.googleConnections.push({
      id: 'conn-exp',
      organizationId: 'org-cust',
      googleSubjectId: 'sub-exp',
      googleEmail: 'exp@gmail.com',
      accessTokenEncrypted: h.tokenEncryption.encrypt('stale-access'),
      refreshTokenEncrypted: h.tokenEncryption.encrypt('valid-refresh'),
      accessTokenExpiresAt: new Date(Date.now() - 60_000),
      status: GoogleConnectionStatus.ACTIVE,
    });

    let refreshCount = 0;
    vi.spyOn(h.oauthService, 'createOAuth2Client').mockImplementation(
      () =>
        ({
          setCredentials: () => undefined,
          refreshAccessToken: async () => {
            refreshCount++;
            await new Promise((r) => setTimeout(r, 25));
            return {
              credentials: {
                access_token: 'fresh-access-token',
                expiry_date: Date.now() + 3600_000,
              },
            };
          },
        }) as unknown as Auth.OAuth2Client,
    );

    // Concurrent calls execute only a single refresh against Google
    const [c1, c2, c3] = await Promise.all([
      h.oauthService.getAuthorizedClient('org-cust', 'conn-exp'),
      h.oauthService.getAuthorizedClient('org-cust', 'conn-exp'),
      h.oauthService.getAuthorizedClient('org-cust', 'conn-exp'),
    ]);
    expect(refreshCount).toBe(1);
    expect(c1).toBeDefined();
    expect(c2).toBeDefined();
    expect(c3).toBeDefined();

    // Revoked refresh token transitions connection to REAUTH_REQUIRED cleanly
    h.store.googleConnections[0].accessTokenExpiresAt = new Date(
      Date.now() - 60_000,
    );
    vi.spyOn(h.oauthService, 'createOAuth2Client').mockImplementation(
      () =>
        ({
          setCredentials: () => undefined,
          refreshAccessToken: async () => {
            throw new Error('invalid_grant');
          },
        }) as unknown as Auth.OAuth2Client,
    );
    await expect(
      h.oauthService.getAuthorizedClient('org-cust', 'conn-exp'),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(h.store.googleConnections[0].status).toBe(
      GoogleConnectionStatus.REAUTH_REQUIRED,
    );

    // OAuth state validation rejects tampered or expired state
    await expect(
      h.oauthService.handleCallback('code-x', 'bad-state'),
    ).rejects.toThrow(/Malformed OAuth state/);
  });

  it('9. disconnects one Google account without affecting other connections and supports reconnect', async () => {
    const h = createTestHarness();
    h.store.googleConnections.push(
      {
        id: 'conn-1',
        organizationId: 'org-cust',
        googleSubjectId: 'sub-1',
        googleEmail: 'one@gmail.com',
        accessTokenEncrypted: h.tokenEncryption.encrypt('a1'),
        refreshTokenEncrypted: h.tokenEncryption.encrypt('r1'),
        accessTokenExpiresAt: new Date(Date.now() + 3600_000),
        status: GoogleConnectionStatus.ACTIVE,
        agencyClientId: null,
      },
      {
        id: 'conn-2',
        organizationId: 'org-cust',
        googleSubjectId: 'sub-2',
        googleEmail: 'two@gmail.com',
        accessTokenEncrypted: h.tokenEncryption.encrypt('a2'),
        refreshTokenEncrypted: h.tokenEncryption.encrypt('r2'),
        accessTokenExpiresAt: new Date(Date.now() + 3600_000),
        status: GoogleConnectionStatus.ACTIVE,
        agencyClientId: null,
      },
    );
    h.store.googleAccounts.push(
      {
        id: 'acct-1',
        organizationId: 'org-cust',
        googleConnectionId: 'conn-1',
        accountResourceName: 'accounts/1',
        status: GoogleConnectionStatus.ACTIVE,
      },
      {
        id: 'acct-2',
        organizationId: 'org-cust',
        googleConnectionId: 'conn-2',
        accountResourceName: 'accounts/2',
        status: GoogleConnectionStatus.ACTIVE,
      },
    );

    vi.spyOn(h.oauthService, 'createOAuth2Client').mockReturnValue({
      revokeToken: async () => undefined,
      generateAuthUrl: (opts: { state: string }) =>
        `https://accounts.google.com/o/oauth2/v2/auth?state=${encodeURIComponent(opts.state)}`,
      getToken: async () => ({
        tokens: {
          access_token: 'reconnected-access',
          refresh_token: 'reconnected-refresh',
          expiry_date: Date.now() + 3600_000,
          id_token: makeIdToken('sub-1', 'one@gmail.com'),
        },
      }),
      setCredentials: () => undefined,
    } as unknown as Auth.OAuth2Client);

    await h.oauthService.disconnectConnection('org-cust', 'conn-1', 'user-cust');

    expect(h.store.googleConnections[0].status).toBe(
      GoogleConnectionStatus.DISCONNECTED,
    );
    expect(h.store.googleAccounts[0].status).toBe(
      GoogleConnectionStatus.DISCONNECTED,
    );
    // Second connection remains completely untouched
    expect(h.store.googleConnections[1].status).toBe(
      GoogleConnectionStatus.ACTIVE,
    );
    expect(h.store.googleAccounts[1].status).toBe(
      GoogleConnectionStatus.ACTIVE,
    );

    // Reconnect conn-1 restores ACTIVE on both connection and its GBP account
    const { authorizationUrl } = await h.oauthService.createAuthorizationUrl(
      'org-cust',
      'user-cust',
      '/locations',
      { reconnectConnectionId: 'conn-1' },
    );
    const state = new URL(authorizationUrl).searchParams.get('state')!;
    const reconnected = await h.oauthService.handleCallback('code-re', state);
    expect(reconnected.reconnected).toBe(true);
    expect(h.store.googleConnections[0].status).toBe(
      GoogleConnectionStatus.ACTIVE,
    );
    expect(h.store.googleAccounts[0].status).toBe(
      GoogleConnectionStatus.ACTIVE,
    );
  });

  it('10. enforces configurable database subscription limits for Google accounts, locations, locations/client, and agency clients', async () => {
    const h = createTestHarness();
    h.store.plans.push({
      id: 'plan-starter',
      code: 'starter',
      name: 'Starter',
      interval: PlanInterval.MONTHLY,
      isActive: true,
      isDefault: false,
    });
    h.store.planLimits.push(
      {
        id: 'lim-1',
        planId: 'plan-starter',
        metricType: UsageMetricType.CONNECTED_GOOGLE_ACCOUNTS,
        limitValue: 1,
        isUnlimited: false,
      },
      {
        id: 'lim-2',
        planId: 'plan-starter',
        metricType: UsageMetricType.MANAGED_LOCATIONS,
        limitValue: 2,
        isUnlimited: false,
      },
      {
        id: 'lim-3',
        planId: 'plan-starter',
        metricType: UsageMetricType.LOCATIONS_PER_CLIENT,
        limitValue: 1,
        isUnlimited: false,
      },
      {
        id: 'lim-4',
        planId: 'plan-starter',
        metricType: UsageMetricType.AGENCY_CLIENTS,
        limitValue: 1,
        isUnlimited: false,
      },
    );
    h.store.subscriptions.push({
      id: 'sub-agency',
      organizationId: 'org-agency',
      planId: 'plan-starter',
      status: SubscriptionStatus.ACTIVE,
      currentPeriodStart: new Date(Date.now() - 86400_000),
      currentPeriodEnd: new Date(Date.now() + 30 * 86400_000),
    });

    const clientsService = new AgencyClientsService(
      h.prisma,
      h.auditService,
      h.accessPolicy,
      h.oauthService,
      {} as GbpRetentionService,
      h.usageService,
    );
    const assignmentsService = new LocationAssignmentsService(
      h.prisma,
      h.auditService,
      h.usageService,
    );

    const ownerCtx = {
      organizationId: 'org-agency',
      organizationName: 'Summit Digital Agency',
      organizationSlug: 'summit-agency',
      organizationStatus: OrganizationStatus.ACTIVE,
      organizationType: OrganizationType.AGENCY,
      membershipId: 'mem-agency-owner',
      role: OrganizationRole.OWNER,
    };

    // 1st agency client succeeds; 2nd exceeds AGENCY_CLIENTS limit (1)
    const c1 = await clientsService.createClient(ownerCtx, 'user-agency-owner', {
      name: 'Client One',
    });
    await expect(
      clientsService.createClient(ownerCtx, 'user-agency-owner', {
        name: 'Client Two',
      }),
    ).rejects.toBeInstanceOf(QuotaExceededException);

    // 1st Google connection allowed; 2nd exceeds CONNECTED_GOOGLE_ACCOUNTS limit (1)
    vi.spyOn(h.oauthService, 'createOAuth2Client').mockReturnValue({
      generateAuthUrl: (opts: { state: string; scope?: string[] }) =>
        `https://accounts.google.com/o/oauth2/v2/auth?state=${opts.state}&scope=${encodeURIComponent((opts.scope ?? []).join(' '))}`,
    } as unknown as Auth.OAuth2Client);
    await h.oauthService.createAuthorizationUrl('org-agency', 'user-agency-owner');

    h.store.googleConnections.push({
      id: 'conn-limit-1',
      organizationId: 'org-agency',
      agencyClientId: c1.id,
      googleSubjectId: 'sub-lim-1',
      status: GoogleConnectionStatus.ACTIVE,
    });
    await expect(
      h.oauthService.createAuthorizationUrl('org-agency', 'user-agency-owner'),
    ).rejects.toBeInstanceOf(QuotaExceededException);

    // Locations per client limit (1) enforced on assignment
    h.store.locations.push(
      {
        id: 'loc-c1',
        organizationId: 'org-agency',
        agencyClientId: c1.id,
        googleAccountId: 'acc-1',
        googleLocationId: 'l1',
        googleResourceName: 'locations/l1',
        name: 'Loc 1',
        isActive: true,
      },
      {
        id: 'loc-unassigned',
        organizationId: 'org-agency',
        agencyClientId: null,
        googleAccountId: 'acc-1',
        googleLocationId: 'l2',
        googleResourceName: 'locations/l2',
        name: 'Loc 2',
        isActive: true,
      },
    );
    await expect(
      assignmentsService.assignLocation(ownerCtx, 'user-agency-owner', {
        locationId: 'loc-unassigned',
        agencyClientId: c1.id,
      }),
    ).rejects.toBeInstanceOf(QuotaExceededException);
  });

  it('12. isolates Google API quota/permission errors on one account so other accounts continue syncing', async () => {
    const h = createTestHarness();
    h.store.agencyClients.push({
      id: 'client-iso',
      organizationId: 'org-agency',
      name: 'Iso Client',
      slug: 'iso-client',
      status: AgencyClientStatus.ACTIVE,
    });
    h.store.googleConnections.push(
      {
        id: 'conn-fail',
        organizationId: 'org-agency',
        agencyClientId: 'client-iso',
        googleSubjectId: 'sub-fail',
        googleEmail: 'quota@gmail.com',
        accessTokenEncrypted: h.tokenEncryption.encrypt('tok-fail'),
        refreshTokenEncrypted: h.tokenEncryption.encrypt('ref-fail'),
        accessTokenExpiresAt: new Date(Date.now() + 3600_000),
        status: GoogleConnectionStatus.ACTIVE,
      },
      {
        id: 'conn-ok',
        organizationId: 'org-agency',
        agencyClientId: 'client-iso',
        googleSubjectId: 'sub-ok',
        googleEmail: 'healthy@gmail.com',
        accessTokenEncrypted: h.tokenEncryption.encrypt('tok-ok'),
        refreshTokenEncrypted: h.tokenEncryption.encrypt('ref-ok'),
        accessTokenExpiresAt: new Date(Date.now() + 3600_000),
        status: GoogleConnectionStatus.ACTIVE,
      },
    );

    vi.spyOn(h.oauthService, 'getAuthorizedClient').mockImplementation(
      async (_orgId, connId) =>
        ({ _connId: connId }) as unknown as Auth.OAuth2Client,
    );

    const mockApiClient = {
      listAccounts: async (auth: Auth.OAuth2Client & { _connId?: string }) => {
        if (auth._connId === 'conn-fail') {
          throw {
            response: {
              status: 429,
              headers: {},
              data: {
                error: {
                  code: 429,
                  status: 'RESOURCE_EXHAUSTED',
                  message: 'Quota exceeded for quota metric Requests per minute.',
                  details: [
                    {
                      reason: 'RATE_LIMIT_EXCEEDED',
                      metadata: { quota_limit_value: '0' },
                    },
                  ],
                },
              },
            },
          };
        }
        return [{ name: 'accounts/healthy-1', accountName: 'Healthy GBP' }];
      },
      listLocations: async () => [
        { name: 'locations/healthy-loc', title: 'Healthy Store' },
      ],
      getLocationAttributes: async () => ({ attributes: [] }),
    } as unknown as GbpApiClientService;

    const syncService = new GbpSyncService(
      h.prisma,
      new DatabaseService(h.prisma),
      h.oauthService,
      mockApiClient,
      h.auditService,
      h.usageService,
    );

    const result = await syncService.syncClientConnections(
      'org-agency',
      'client-iso',
      { actorUserId: 'user-agency-owner' },
    );

    expect(result.connectionsProcessed).toBe(2);
    expect(result.accountsSynced).toBe(1);
    expect(result.locationsSynced).toBe(1);
    expect(result.results.find((r) => r.connectionId === 'conn-fail')?.status).toBe(
      'failed',
    );
    expect(result.results.find((r) => r.connectionId === 'conn-ok')?.status).toBe(
      'ok',
    );
    expect(h.store.locations).toHaveLength(1);
  });

  it('13. regression: works cleanly without unapplied GoogleConnection.lastSyncedAt column and handles Redis/OAuth/crypto errors without 500s', async () => {
    const h = createTestHarness();
    const clientsService = new AgencyClientsService(
      h.prisma,
      h.auditService,
      h.accessPolicy,
      h.oauthService,
      {} as GbpRetentionService,
      h.usageService,
    );

    // Assert every googleConnection query uses an explicit select omitting lastSyncedAt
    // and never writes lastSyncedAt directly, simulating Neon before migration 20261207040000
    const assertSafeConnectionQuery = (args: any) => {
      if (!args?.select || args.select.lastSyncedAt === true) {
        throw new Prisma.PrismaClientKnownRequestError(
          'The column `GoogleConnection.lastSyncedAt` does not exist in the current database.',
          { code: 'P2022', clientVersion: '7.0.0' },
        );
      }
      if (args.data && 'lastSyncedAt' in args.data) {
        throw new Prisma.PrismaClientKnownRequestError(
          'The column `GoogleConnection.lastSyncedAt` does not exist in the current database.',
          { code: 'P2022', clientVersion: '7.0.0' },
        );
      }
    };

    const origGc = h.prisma.googleConnection as any;
    const origFindFirst = origGc.findFirst.bind(origGc);
    const origFindMany = origGc.findMany.bind(origGc);
    const origUpdate = origGc.update.bind(origGc);
    const origUpsert = origGc.upsert.bind(origGc);
    origGc.findFirst = async (args: any) => {
      assertSafeConnectionQuery(args);
      return origFindFirst(args);
    };
    origGc.findMany = async (args: any) => {
      assertSafeConnectionQuery(args);
      return origFindMany(args);
    };
    origGc.update = async (args: any) => {
      assertSafeConnectionQuery(args);
      return origUpdate(args);
    };
    origGc.upsert = async (args: any) => {
      assertSafeConnectionQuery({ select: args.select, data: { ...args.create, ...args.update } });
      return origUpsert(args);
    };

    const origClientFindFirst = (h.prisma.agencyClient as any).findFirst.bind(
      h.prisma.agencyClient,
    );
    (h.prisma.agencyClient as any).findFirst = async (args: any) => {
      if (args?.include?.googleConnections) {
        assertSafeConnectionQuery(args.include.googleConnections);
      }
      return origClientFindFirst(args);
    };

    const origGaFindMany = (h.prisma.googleAccount as any).findMany.bind(
      h.prisma.googleAccount,
    );
    (h.prisma.googleAccount as any).findMany = async (args: any) => {
      if (args?.select?.googleConnection) {
        assertSafeConnectionQuery(args.select.googleConnection);
      }
      return origGaFindMany(args);
    };

    vi.spyOn(h.oauthService, 'createOAuth2Client').mockReturnValue({
      generateAuthUrl: (opts: { state: string; scope?: string[] }) =>
        `https://accounts.google.com/o/oauth2/v2/auth?state=${opts.state}&scope=${encodeURIComponent((opts.scope ?? []).join(' '))}`,
      getToken: async () => ({
        tokens: {
          access_token: 'access-unmigrated',
          refresh_token: 'refresh-unmigrated',
          expiry_date: Date.now() + 3600_000,
        },
      }),
      setCredentials: () => undefined,
      revokeToken: async () => undefined,
    } as unknown as Auth.OAuth2Client);

    vi.spyOn(
      h.oauthService as unknown as {
        fetchGoogleIdentity: () => Promise<{ subjectId: string; email: string }>;
      },
      'fetchGoogleIdentity',
    ).mockResolvedValue({
      subjectId: 'sub-unmigrated',
      email: 'safe@gmail.com',
    });

    const ownerCtx = {
      organizationId: 'org-agency',
      organizationName: 'Summit Digital Agency',
      organizationSlug: 'summit-agency',
      organizationStatus: OrganizationStatus.ACTIVE,
      organizationType: OrganizationType.AGENCY,
      membershipId: 'mem-agency-owner',
      role: OrganizationRole.OWNER,
    };
    const client = await clientsService.createClient(ownerCtx, 'user-agency-owner', {
      name: 'Unmigrated Client',
    });

    const authRes = await h.oauthService.createAuthorizationUrl(
      'org-agency',
      'user-agency-owner',
      '/locations',
      { agencyClientId: client.id },
    );
    const authUrl = new URL(authRes.authorizationUrl);
    const scopeParam = authUrl.searchParams.get('scope') ?? '';
    expect(scopeParam).toContain('openid');
    expect(scopeParam).toContain('https://www.googleapis.com/auth/userinfo.email');
    expect(scopeParam).toContain('https://www.googleapis.com/auth/business.manage');
    const state = authUrl.searchParams.get('state')!;
    const callbackRes = await h.oauthService.handleCallback('code-ok', state);
    expect(callbackRes.connection.googleEmail).toBe('safe@gmail.com');
    expect(callbackRes.connection.lastSyncedAt).toBeNull();

    const syncService = new GbpSyncService(
      h.prisma,
      new DatabaseService(h.prisma),
      h.oauthService,
      {
        listAccounts: async () => [
          { name: 'accounts/unmig-1', accountName: 'Unmigrated GBP' },
        ],
        listLocations: async () => [],
        getLocationAttributes: async () => ({ attributes: [] }),
      } as unknown as GbpApiClientService,
      h.auditService,
      h.usageService,
    );

    await syncService.syncConnectionFull('org-agency', callbackRes.connection.id, {
      actorUserId: 'user-agency-owner',
    });

    const conns = await h.oauthService.listConnections('org-agency');
    expect(conns[0].lastSyncedAt).toBeInstanceOf(Date);
    const accounts = await syncService.listAccounts('org-agency');
    expect(accounts[0].googleConnection?.lastSyncedAt).toBeInstanceOf(Date);
    const details = await clientsService.getClientDetails(
      ownerCtx,
      'user-agency-owner',
      client.id,
    );
    expect(details.googleConnections[0].lastSyncedAt).toBeInstanceOf(Date);

    // Reconnect and disconnect must also avoid unmigrated column
    const reconnAuth = await h.oauthService.createAuthorizationUrl(
      'org-agency',
      'user-agency-owner',
      '/locations',
      { reconnectConnectionId: callbackRes.connection.id },
    );
    const reconnState = new URL(reconnAuth.authorizationUrl).searchParams.get('state')!;
    const reconnRes = await h.oauthService.handleCallback('code-reconn', reconnState);
    expect(reconnRes.reconnected).toBe(true);

    const discRes = await h.oauthService.disconnectConnection(
      'org-agency',
      callbackRes.connection.id,
      'user-agency-owner',
    );
    expect(discRes.disconnected).toBe(true);

    // Decryption mismatch marks REAUTH_REQUIRED and returns 401 instead of 500
    h.store.googleConnections.push({
      id: 'conn-bad-cipher',
      organizationId: 'org-cust',
      googleSubjectId: 'sub-bad-cipher',
      googleEmail: 'badcipher@gmail.com',
      accessTokenEncrypted: 'v1:invalid:cipher:payload',
      refreshTokenEncrypted: 'v1:invalid:cipher:refresh',
      accessTokenExpiresAt: new Date(Date.now() + 3600_000),
      status: GoogleConnectionStatus.ACTIVE,
      connectedAt: new Date(),
    });
    await expect(
      h.oauthService.getAuthorizedClient('org-cust', 'conn-bad-cipher'),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(
      h.store.googleConnections.find((c) => c.id === 'conn-bad-cipher')?.status,
    ).toBe(GoogleConnectionStatus.REAUTH_REQUIRED);

    // Redis outage during OAuth connect throws 503 ServiceUnavailableException (never 500)
    vi.spyOn(h.redisStub, 'getClient').mockReturnValueOnce({
      set: async () => {
        throw new Error('ECONNREFUSED redis');
      },
    } as never);
    await expect(
      h.oauthService.createAuthorizationUrl('org-cust', 'user-cust'),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);

    // Google userinfo API failure throws BadGatewayException cleanly
    vi.restoreAllMocks();
    const brokenClient = {
      credentials: { access_token: 'tok-only' },
    } as unknown as Auth.OAuth2Client;
    await expect(
      (
        h.oauthService as unknown as {
          fetchGoogleIdentity: (
            c: Auth.OAuth2Client,
            t: Auth.Credentials,
          ) => Promise<{ subjectId: string; email: string | null }>;
        }
      ).fetchGoogleIdentity(brokenClient, { access_token: 'tok-only' }),
    ).rejects.toBeInstanceOf(BadGatewayException);

    // Callback DTO accepts Google Workspace hd/session_state/flowName params under forbidNonWhitelisted
    const validationPipe = new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    });
    const parsedQuery = (await validationPipe.transform(
      {
        code: 'abc',
        state: 'n.s',
        hd: 'company.com',
        session_state: 'sess-1',
        flowName: 'GeneralOAuthFlow',
      },
      { type: 'query', metatype: GoogleCallbackQueryDto },
    )) as GoogleCallbackQueryDto;
    expect(parsedQuery.hd).toBe('company.com');

    // AllExceptionsFilter maps P2022 and P2007 to 503 Service Unavailable
    const filter = new AllExceptionsFilter();
    let sentStatus = 0;
    let sentBody: any = null;
    const mockHost = {
      switchToHttp: () => ({
        getResponse: () => ({
          status: (s: number) => {
            sentStatus = s;
            return {
              json: (body: unknown) => {
                sentBody = body;
              },
            };
          },
        }),
        getRequest: () => ({
          method: 'GET',
          originalUrl: '/api/v1/google/connections',
          requestId: 'req-p2022',
        }),
      }),
    };
    filter.catch(
      new Prisma.PrismaClientKnownRequestError('Column missing', {
        code: 'P2022',
        clientVersion: '7.0.0',
      }),
      mockHost as any,
    );
    expect(sentStatus).toBe(503);
    expect(sentBody.message).toContain('pending migration');
  });
});
