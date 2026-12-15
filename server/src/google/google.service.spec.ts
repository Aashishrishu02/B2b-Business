import { ConfigService } from '@nestjs/config';
import {
  ConflictException,
  ForbiddenException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { type Job, type Queue, UnrecoverableError } from 'bullmq';
import type { Auth } from 'googleapis';
import { InMemoryPrismaService } from '../../test/helpers/in-memory-prisma.js';
import { AuditService } from '../audit/audit.service.js';
import { DatabaseService } from '../database/database.service.js';
import {
  GoogleConnectionStatus,
  MembershipStatus,
  OrganizationRole,
  OrganizationStatus,
  ReviewStatus,
  SyncJobStatus,
  SyncJobType,
} from '../generated/prisma/enums.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { RedisService } from '../queue/redis.service.js';
import { vi } from 'vitest';
import { UsageService } from '../usage/usage.service.js';
import { GbpApiClientService } from './gbp-api-client.service.js';
import {
  buildSafeBullJobId,
  computeGbpBackoffDelayMs,
  GbpSyncProcessor,
  GbpSyncQueueService,
} from './gbp-sync.processor.js';
import { GbpSyncService } from './gbp-sync.service.js';
import { GoogleOAuthService } from './google-oauth.service.js';
import { TokenEncryptionService } from './token-encryption.service.js';

describe('Google Business Profile Integration Services', () => {
  it('encrypts and decrypts OAuth tokens via AES-256-GCM without leaking plaintext', () => {
    const cfg = new ConfigService({
      jwt: { accessSecret: 'test-access-secret-must-be-32-chars-minimum!' },
      google: {
        tokenEncryptionKey: 'dedicated-32-byte-google-token-encryption-key!',
      },
    });
    const svc = new TokenEncryptionService(cfg);
    const secret = 'ya29.a0AfH6SM-sample-access-token';
    const encrypted = svc.encrypt(secret);

    expect(encrypted.startsWith('v1:')).toBe(true);
    expect(encrypted).not.toContain(secret);
    expect(svc.decrypt(encrypted)).toBe(secret);
  });

  it('reports missing Google credentials cleanly with 503 and signs/consumes single-use OAuth state', async () => {
    const prisma = new InMemoryPrismaService();
    const redisStore = new Map<string, string>();
    const redisStub = {
      getClient: () => ({
        set: async (k: string, v: string) => {
          redisStore.set(k, v);
          return 'OK';
        },
        get: async (k: string) => redisStore.get(k) ?? null,
        del: async (k: string) => {
          redisStore.delete(k);
          return 1;
        },
      }),
    } as unknown as RedisService;

    const database = new DatabaseService(prisma as unknown as PrismaService);
    const auditService = new AuditService(
      prisma as unknown as PrismaService,
      database,
    );
    const usageService = new UsageService(prisma as unknown as PrismaService);

    const missingCfg = new ConfigService({
      port: 5001,
      jwt: { accessSecret: 'test-access-secret-must-be-32-chars-minimum!' },
      google: {
        clientId: 'your-google-client-id',
        clientSecret: 'your-google-client-secret',
        redirectUri: 'http://localhost:5001/api/v1/google/callback',
      },
    });

    const unconfiguredOAuth = new GoogleOAuthService(
      missingCfg,
      prisma as unknown as PrismaService,
      redisStub,
      new TokenEncryptionService(missingCfg),
      auditService,
      usageService,
    );

    expect(unconfiguredOAuth.getConfigurationStatus().configured).toBe(false);
    await expect(
      unconfiguredOAuth.createAuthorizationUrl('org-1', 'user-1'),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);

    // Valid config generates state in Redis and enforces single-use signature check
    const validCfg = new ConfigService({
      port: 5001,
      jwt: { accessSecret: 'test-access-secret-must-be-32-chars-minimum!' },
      google: {
        clientId: '1234567890-abc.apps.googleusercontent.com',
        clientSecret: 'GOCSPX-test-secret-value',
        redirectUri: 'http://localhost:5001/api/v1/google/callback',
      },
    });

    const configuredOAuth = new GoogleOAuthService(
      validCfg,
      prisma as unknown as PrismaService,
      redisStub,
      new TokenEncryptionService(validCfg),
      auditService,
      usageService,
    );

    const { authorizationUrl } = await configuredOAuth.createAuthorizationUrl(
      'org-1',
      'user-1',
      '/locations',
    );
    const urlObj = new URL(authorizationUrl);
    const state = urlObj.searchParams.get('state')!;
    expect(urlObj.searchParams.get('scope')).toContain(
      'https://www.googleapis.com/auth/business.manage',
    );
    expect(redisStore.size).toBe(1);

    // Tampered state signature is rejected
    await expect(
      configuredOAuth.handleCallback('auth-code', `${state}tampered`),
    ).rejects.toThrow(/Invalid OAuth state signature/);

    // Valid state is consumed once, then rejects missing membership in DB
    await expect(
      configuredOAuth.handleCallback('auth-code', state),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(redisStore.size).toBe(0);
  });

  it('syncs accounts, locations, and reviews without duplicates and enforces org isolation', async () => {
    const prismaRecords = {
      googleConnections: [
        {
          id: 'conn-1',
          organizationId: 'org-a',
          googleSubjectId: 'sub-1',
          googleEmail: 'owner@acme.com',
          status: GoogleConnectionStatus.ACTIVE,
        },
      ],
      googleAccounts: [] as Array<Record<string, unknown>>,
      locations: [] as Array<Record<string, unknown>>,
      reviews: [] as Array<Record<string, unknown>>,
      checkpoints: [] as Array<Record<string, unknown>>,
    };

    const mockPrisma = {
      googleConnection: {
        findFirst: async ({ where }: { where: { id: string; organizationId: string } }) =>
          prismaRecords.googleConnections.find(
            (c) =>
              c.id === where.id && c.organizationId === where.organizationId,
          ) ?? null,
        update: async ({ where, data }: any) => {
          const row = prismaRecords.googleConnections.find(
            (c) => c.id === where.id,
          );
          if (row) Object.assign(row, data);
          return row;
        },
      },
      googleAccount: {
        upsert: async ({ where, create, update }: any) => {
          const existing = prismaRecords.googleAccounts.find(
            (a) =>
              a.organizationId ===
                where.organizationId_accountResourceName.organizationId &&
              a.accountResourceName ===
                where.organizationId_accountResourceName.accountResourceName,
          );
          if (existing) {
            Object.assign(existing, update);
            return existing;
          }
          const created = { id: `acct-${prismaRecords.googleAccounts.length + 1}`, ...create };
          prismaRecords.googleAccounts.push(created);
          return created;
        },
        findMany: async ({ where }: any) =>
          prismaRecords.googleAccounts.filter(
            (a) =>
              a.organizationId === where.organizationId &&
              a.status === where.status,
          ),
        update: async ({ where, data }: any) => {
          const row = prismaRecords.googleAccounts.find((a) => a.id === where.id);
          if (row) Object.assign(row, data);
          return row;
        },
      },
      location: {
        findUnique: async ({ where }: any) =>
          prismaRecords.locations.find(
            (l) =>
              l.googleAccountId ===
                where.googleAccountId_googleLocationId.googleAccountId &&
              l.googleLocationId ===
                where.googleAccountId_googleLocationId.googleLocationId,
          ) ?? null,
        findFirst: async ({ where }: any) =>
          prismaRecords.locations.find(
            (l) =>
              l.id === where.id && l.organizationId === where.organizationId,
          ) ?? null,
        upsert: async ({ where, create, update }: any) => {
          const existing = prismaRecords.locations.find(
            (l) =>
              l.googleAccountId ===
                where.googleAccountId_googleLocationId.googleAccountId &&
              l.googleLocationId ===
                where.googleAccountId_googleLocationId.googleLocationId,
          );
          if (existing) {
            Object.assign(existing, update);
            return existing;
          }
          const created = { id: `loc-${prismaRecords.locations.length + 1}`, ...create };
          prismaRecords.locations.push(created);
          return created;
        },
        update: async ({ where, data }: any) => {
          const row = prismaRecords.locations.find((l) => l.id === where.id);
          if (row) Object.assign(row, data);
          return row;
        },
      },
      review: {
        findMany: async () => [],
        findUnique: async ({ where }: any) =>
          prismaRecords.reviews.find(
            (r) =>
              r.locationId === where.locationId_googleReviewId.locationId &&
              r.googleReviewId === where.locationId_googleReviewId.googleReviewId,
          ) ?? null,
        create: async ({ data }: any) => {
          const created = { id: `rev-${prismaRecords.reviews.length + 1}`, ...data };
          prismaRecords.reviews.push(created);
          return created;
        },
        update: async ({ where, data }: any) => {
          const row = prismaRecords.reviews.find((r) => r.id === where.id);
          if (row) Object.assign(row, data);
          return row;
        },
      },
      syncCheckpoint: {
        upsert: async ({ where, create, update }: any) => {
          const existing = prismaRecords.checkpoints.find(
            (c) =>
              c.locationId === where.locationId_syncType.locationId &&
              c.syncType === where.locationId_syncType.syncType,
          );
          if (existing) {
            Object.assign(existing, update);
            return existing;
          }
          const created = { id: 'cp-1', ...create };
          prismaRecords.checkpoints.push(created);
          return created;
        },
      },
      subscription: { findFirst: async () => null },
      usageRecord: {
        upsert: async () => ({}),
      },
      auditLog: { create: async () => ({}) },
      reviewAudit: { create: async () => ({}) },
      outboxEvent: { create: async () => ({}) },
      $transaction: async (ops: any) =>
        typeof ops === 'function' ? ops(mockPrisma) : Promise.all(ops),
    };

    const mockOAuth = {
      getAuthorizedClient: async () => ({}) as Auth.OAuth2Client,
      markReauthRequired: async () => undefined,
    } as unknown as GoogleOAuthService;

    const mockApiClient = {
      listAccounts: async () => [
        {
          name: 'accounts/111222',
          accountName: 'Acme Business Group',
          type: 'ORGANIZATION',
        },
      ],
      listLocations: async () => [
        {
          name: 'locations/999888',
          title: 'Acme Downtown',
          phoneNumbers: { primaryPhone: '+1-555-0100' },
          websiteUri: 'https://acme.example.com',
          categories: { primaryCategory: { displayName: 'Dentist' } },
          storefrontAddress: {
            addressLines: ['100 Main St'],
            locality: 'Austin',
            administrativeArea: 'TX',
            postalCode: '78701',
            regionCode: 'US',
          },
        },
      ],
      getLocationAttributes: async () => ({ attributes: [] }),
      listReviews: async () => ({
        averageRating: 4.5,
        totalReviewCount: 2,
        reviews: [
          {
            reviewId: 'r-1',
            reviewer: { displayName: 'Jane Customer' },
            starRating: 'FIVE',
            comment: 'Great service!',
            createTime: '2026-12-01T10:00:00Z',
          },
          {
            reviewId: 'r-2',
            reviewer: { displayName: 'Mark Reviewer' },
            starRating: 'FOUR',
            comment: 'Good experience.',
            reviewReply: {
              comment: 'Thank you Mark!',
              updateTime: '2026-12-02T10:00:00Z',
            },
          },
        ],
      }),
    } as unknown as GbpApiClientService;

    const database = new DatabaseService(mockPrisma as unknown as PrismaService);
    const syncService = new GbpSyncService(
      mockPrisma as unknown as PrismaService,
      database,
      mockOAuth,
      mockApiClient,
      new AuditService(mockPrisma as unknown as PrismaService, database),
      new UsageService(mockPrisma as unknown as PrismaService),
    );

    const accounts = await syncService.syncAccountsForConnection('org-a', 'conn-1');
    expect(accounts).toHaveLength(1);

    const locResult = await syncService.syncLocationsForOrganization('org-a');
    expect(locResult.locationsSynced).toBe(1);

    // Re-syncing locations must upsert without duplicating
    const locResult2 = await syncService.syncLocationsForOrganization('org-a');
    expect(locResult2.locationsSynced).toBe(1);
    expect(prismaRecords.locations).toHaveLength(1);

    // Syncing reviews for org-a succeeds and separates answered vs unanswered
    const locationId = prismaRecords.locations[0].id as string;
    (prismaRecords.locations[0] as any).googleAccount =
      prismaRecords.googleAccounts[0];
    const revRes = await syncService.syncLocationReviews('org-a', locationId);
    expect(revRes.totalFetched).toBe(2);
    expect(revRes.newlyInserted).toBe(2);
    expect(prismaRecords.reviews[0].status).toBe(ReviewStatus.NEW);
    expect(prismaRecords.reviews[1].status).toBe(ReviewStatus.PUBLISHED);

    // Cross-tenant org-b cannot sync or read org-a's location
    await expect(
      syncService.syncLocationReviews('org-b', locationId),
    ).rejects.toThrow(/not found/);

    // Verify MembershipStatus / OrganizationRole enums imported cleanly
    expect(MembershipStatus.ACTIVE).toBe('ACTIVE');
    expect(OrganizationRole.OWNER).toBe('OWNER');
    expect(OrganizationStatus.ACTIVE).toBe('ACTIVE');
  });

  it('prevents concurrent account syncs with Redis lock and preserves existing connection on API failure', async () => {
    const connections = [
      {
        id: 'conn-1',
        organizationId: 'org-a',
        googleEmail: 'owner@acme.com',
        status: GoogleConnectionStatus.ACTIVE,
        lastError: null as string | null,
      },
    ];
    const locks = new Map<string, string>();
    const redisStub = {
      getClient: () => ({
        set: async (k: string, v: string, _ex: string, _ttl: number, nx: string) => {
          if (nx === 'NX' && locks.has(k)) return null;
          locks.set(k, v);
          return 'OK';
        },
        eval: async (_script: string, _numKeys: number, key: string, val: string) => {
          if (locks.get(key) === val) {
            locks.delete(key);
            return 1;
          }
          return 0;
        },
      }),
    } as unknown as RedisService;

    const mockPrisma = {
      googleConnection: {
        findFirst: async ({ where }: any) =>
          connections.find(
            (c) => c.id === where.id && c.organizationId === where.organizationId,
          ) ?? null,
        update: async ({ where, data }: any) => {
          const row = connections.find((c) => c.id === where.id);
          if (row) Object.assign(row, data);
          return row;
        },
      },
    } as unknown as PrismaService;

    const mockOAuth = {
      getAuthorizedClient: async () => ({}) as Auth.OAuth2Client,
      markReauthRequired: async () => undefined,
    } as unknown as GoogleOAuthService;

    let releaseFirstCall!: () => void;
    const firstCallGate = new Promise<void>((resolve) => {
      releaseFirstCall = resolve;
    });

    const mockApiClient = {
      listAccounts: async () => {
        await firstCallGate;
        throw {
          response: {
            status: 429,
            headers: { 'retry-after': '15' },
            data: {
              error: {
                code: 429,
                status: 'RESOURCE_EXHAUSTED',
                message: 'Quota exceeded for quota metric Requests per minute.',
                details: [
                  {
                    reason: 'RATE_LIMIT_EXCEEDED',
                    metadata: { quota_limit_value: '0', service: 'mybusinessaccountmanagement.googleapis.com' },
                  },
                ],
              },
            },
          },
        };
      },
    } as unknown as GbpApiClientService;

    const database = new DatabaseService(mockPrisma);
    const syncService = new GbpSyncService(
      mockPrisma,
      database,
      mockOAuth,
      mockApiClient,
      new AuditService(mockPrisma, database),
      new UsageService(mockPrisma),
      redisStub,
    );

    const firstAttempt = syncService.syncAccountsForConnection('org-a', 'conn-1');
    await Promise.resolve();
    await Promise.resolve();

    // Concurrent second call while first holds lock must reject with ConflictException
    await expect(
      syncService.syncAccountsForConnection('org-a', 'conn-1'),
    ).rejects.toBeInstanceOf(ConflictException);

    releaseFirstCall();
    await expect(firstAttempt).rejects.toBeInstanceOf(ForbiddenException);
    // Lock released and ACTIVE status preserved
    expect(locks.size).toBe(0);
    expect(connections[0].status).toBe(GoogleConnectionStatus.ACTIVE);
    expect(connections[0].lastError).toContain('quota is 0');
  });

  it('builds colon-free BullMQ jobIds, deduplicates active jobs, and retries only transient errors', async () => {
    const jobId = buildSafeBullJobId('org:1:ACCOUNTS_SYNC:conn:1', 'sync-uuid-1');
    expect(jobId).not.toContain(':');

    const syncJobs: Array<Record<string, any>> = [];
    const bullJobs = new Map<string, { id: string; state: string }>();

    const mockPrisma = {
      organization: {
        findUnique: async ({ where }: any) =>
          where.id === 'org-a'
            ? { id: 'org-a', status: 'ACTIVE' }
            : null,
      },
      googleConnection: {
        findFirst: async ({ where }: any) =>
          where.id === 'conn-1' && where.organizationId === 'org-a'
            ? { id: 'conn-1' }
            : null,
      },
      syncJob: {
        findMany: async ({ where }: any) =>
          syncJobs.filter((j) => {
            if (where.organizationId && j.organizationId !== where.organizationId) {
              return false;
            }
            if (where.jobType) {
              if (Array.isArray(where.jobType.in)) {
                if (!where.jobType.in.includes(j.jobType)) return false;
              } else if (j.jobType !== where.jobType) {
                return false;
              }
            }
            if (
              where.googleConnectionId !== undefined &&
              j.googleConnectionId !== where.googleConnectionId
            ) {
              return false;
            }
            if (where.status?.in && !where.status.in.includes(j.status)) {
              return false;
            }
            return true;
          }),
        findUnique: async ({ where }: any) =>
          syncJobs.find((j) => j.id === where.id) ?? null,
        create: async ({ data }: any) => {
          const row = {
            id: `job-${syncJobs.length + 1}`,
            bullmqJobId: null,
            createdAt: new Date(),
            updatedAt: new Date(),
            ...data,
          };
          syncJobs.push(row);
          return row;
        },
        update: async ({ where, data }: any) => {
          const row = syncJobs.find((j) => j.id === where.id);
          if (row) Object.assign(row, { ...data, updatedAt: new Date() });
          return row;
        },
      },
      location: { findMany: async () => [] },
    } as unknown as PrismaService;

    let addedCount = 0;
    const mockQueue = {
      add: async (_name: string, _data: unknown, opts: { jobId?: string }) => {
        expect(opts.jobId).toBeDefined();
        expect(opts.jobId).not.toContain(':');
        addedCount++;
        const id = opts.jobId!;
        bullJobs.set(id, { id, state: 'waiting' });
        return { id };
      },
      getJob: async (id: string) => {
        const entry = bullJobs.get(id);
        return entry ? { id: entry.id, getState: async () => entry.state } : null;
      },
    } as unknown as Queue<any>;

    const queueService = new GbpSyncQueueService(mockQueue, mockPrisma);
    const first = await queueService.enqueueSyncJob({
      organizationId: 'org-a',
      jobType: SyncJobType.ACCOUNTS_SYNC,
      googleConnectionId: 'conn-1',
    });
    const second = await queueService.enqueueSyncJob({
      organizationId: 'org-a',
      jobType: SyncJobType.ACCOUNTS_SYNC,
      googleConnectionId: 'conn-1',
    });

    expect(addedCount).toBe(1);
    expect(second.id).toBe(first.id);

    // An account-only job must not replace a full sync.
    const fullSync = await queueService.enqueueSyncJob({
      organizationId: 'org-a',
      jobType: SyncJobType.FULL_SYNC,
      googleConnectionId: 'conn-1',
    });

    expect(fullSync.id).not.toBe(first.id);
    expect(addedCount).toBe(2);

    const duplicateFull = await queueService.enqueueSyncJob({
      organizationId: 'org-a',
      jobType: SyncJobType.FULL_SYNC,
      googleConnectionId: 'conn-1',
    });

    expect(duplicateFull.id).toBe(fullSync.id);
    expect(addedCount).toBe(2);

    // Retry-After backoff computation
    const transientErr = {
      response: {
        status: 429,
        headers: { 'retry-after': '12' },
        data: { error: { code: 429, message: 'Too many requests' } },
      },
    };
    expect(
      computeGbpBackoffDelayMs(1, 'gbpRetryAfter', transientErr as unknown as Error),
    ).toBe(12_000);
    expect(computeGbpBackoffDelayMs(2)).toBe(10_000);

    // Processor keeps SyncJob QUEUED on transient 429 attempt 1/5
    const transientSyncService = {
      syncAccountsForConnection: async () => {
        throw transientErr;
      },
    } as unknown as GbpSyncService;
    const processor = new GbpSyncProcessor(mockPrisma, transientSyncService);

    await expect(
      processor.process({
        data: {
          syncJobId: first.id,
          organizationId: 'org-a',
          jobType: SyncJobType.ACCOUNTS_SYNC,
          googleConnectionId: 'conn-1',
        },
        attemptsMade: 0,
        opts: { attempts: 5 },
      } as Job<any>),
    ).rejects.toBe(transientErr);
    expect(syncJobs[0].status).toBe(SyncJobStatus.QUEUED);
    expect(syncJobs[0].metadata.retryScheduled).toBe(true);

    // Final exhausted attempt marks FAILED without claiming automatic retry
    await expect(
      processor.process({
        data: {
          syncJobId: first.id,
          organizationId: 'org-a',
          jobType: SyncJobType.ACCOUNTS_SYNC,
          googleConnectionId: 'conn-1',
        },
        attemptsMade: 4,
        opts: { attempts: 5 },
      } as Job<any>),
    ).rejects.toBe(transientErr);
    expect(syncJobs[0].status).toBe(SyncJobStatus.FAILED);
    expect(syncJobs[0].errorMessage).not.toContain('retry automatically');

    // Non-transient QUOTA_ZERO fails immediately as UnrecoverableError
    const quotaZeroService = {
      syncAccountsForConnection: async () => {
        throw {
          response: {
            status: 429,
            headers: {},
            data: {
              error: {
                code: 429,
                status: 'RESOURCE_EXHAUSTED',
                message: 'Quota limit 0',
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
      },
    } as unknown as GbpSyncService;
    const processor2 = new GbpSyncProcessor(mockPrisma, quotaZeroService);
    const secondJob = await mockPrisma.syncJob.create({
      data: {
        organizationId: 'org-a',
        jobType: SyncJobType.ACCOUNTS_SYNC,
        googleConnectionId: 'conn-1',
        status: SyncJobStatus.QUEUED,
      },
    });
    await expect(
      processor2.process({
        data: {
          syncJobId: secondJob.id,
          organizationId: 'org-a',
          jobType: SyncJobType.ACCOUNTS_SYNC,
          googleConnectionId: 'conn-1',
        },
        attemptsMade: 0,
        opts: { attempts: 5 },
      } as Job<any>),
    ).rejects.toBeInstanceOf(UnrecoverableError);
    expect(secondJob.status).toBe(SyncJobStatus.FAILED);
    expect(secondJob.metadata.category).toBe('QUOTA_ZERO');
    expect(secondJob.metadata.unrecoverable).toBe(true);

    // onWorkerFailed recovers crashed BullMQ worker jobs safely
    const crashedJob = await mockPrisma.syncJob.create({
      data: {
        organizationId: 'org-a',
        jobType: SyncJobType.FULL_SYNC,
        googleConnectionId: 'conn-1',
        status: SyncJobStatus.RUNNING,
      },
    });
    await processor2.onWorkerFailed(
      {
        data: {
          syncJobId: crashedJob.id,
          organizationId: 'org-a',
          jobType: SyncJobType.FULL_SYNC,
          googleConnectionId: 'conn-1',
        },
        attemptsMade: 5,
        opts: { attempts: 5 },
      } as Job<any>,
      new Error('Worker process killed'),
    );
    expect(crashedJob.status).toBe(SyncJobStatus.FAILED);
    expect(crashedJob.errorMessage).toContain('Worker process killed');
  });

  it('recovers stale QUEUED/RUNNING SyncJobs against BullMQ without deleting records and blocks cross-type overlap', async () => {
    const oldTime = new Date(Date.now() - 20 * 60_000);
    const syncJobs: Array<Record<string, any>> = [
      {
        id: 'stale-null-bullid',
        organizationId: 'org-a',
        googleConnectionId: 'conn-1',
        locationId: null,
        bullmqJobId: null,
        jobType: SyncJobType.FULL_SYNC,
        status: SyncJobStatus.QUEUED,
        errorMessage: null,
        startedAt: null,
        completedAt: null,
        createdAt: oldTime,
        updatedAt: oldTime,
      },
      {
        id: 'stale-missing-redis',
        organizationId: 'org-a',
        googleConnectionId: 'conn-1',
        locationId: null,
        bullmqJobId: 'missing-in-redis-id',
        jobType: SyncJobType.ACCOUNTS_SYNC,
        status: SyncJobStatus.RUNNING,
        errorMessage: null,
        startedAt: oldTime,
        completedAt: null,
        createdAt: oldTime,
        updatedAt: oldTime,
      },
    ];

    const bullJobs = new Map<string, { id: string; state: string; failedReason?: string }>();
    const mockQueue = {
      add: async (_name: string, _data: unknown, opts: { jobId?: string }) => {
        const id = opts.jobId!;
        bullJobs.set(id, { id, state: 'waiting' });
        return { id };
      },
      getJob: async (id: string) => {
        const entry = bullJobs.get(id);
        return entry
          ? {
              id: entry.id,
              failedReason: entry.failedReason,
              getState: async () => entry.state,
            }
          : null;
      },
    } as unknown as Queue<any>;

    const mockPrisma = {
      organization: {
        findUnique: async ({ where }: any) =>
          where.id === 'org-a'
            ? { id: 'org-a', status: 'ACTIVE' }
            : null,
      },
      syncJob: {
        findMany: async ({ where }: any) =>
          syncJobs.filter((j) => {
            if (where.organizationId && j.organizationId !== where.organizationId) {
              return false;
            }
            if (where.jobType) {
              if (Array.isArray(where.jobType.in)) {
                if (!where.jobType.in.includes(j.jobType)) return false;
              } else if (j.jobType !== where.jobType) {
                return false;
              }
            }
            if (
              where.googleConnectionId !== undefined &&
              j.googleConnectionId !== where.googleConnectionId
            ) {
              return false;
            }
            if (where.status?.in && !where.status.in.includes(j.status)) {
              return false;
            }
            return true;
          }),
        create: async ({ data }: any) => {
          const row = {
            id: `job-${syncJobs.length + 1}`,
            bullmqJobId: null,
            createdAt: new Date(),
            updatedAt: new Date(),
            ...data,
          };
          syncJobs.push(row);
          return row;
        },
        update: async ({ where, data }: any) => {
          const row = syncJobs.find((j) => j.id === where.id);
          if (row) Object.assign(row, { ...data, updatedAt: new Date() });
          return row;
        },
      },
    } as unknown as PrismaService;

    const queueService = new GbpSyncQueueService(mockQueue, mockPrisma);
    const listed = await queueService.listSyncJobs('org-a');

    // Both stale records recovered to FAILED and preserved (not deleted)
    expect(listed).toHaveLength(2);
    expect(syncJobs[0].status).toBe(SyncJobStatus.FAILED);
    expect(syncJobs[1].status).toBe(SyncJobStatus.FAILED);

    // Enqueuing FULL_SYNC prevents simultaneous ACCOUNTS_SYNC on same connection
    const fullJob = await queueService.enqueueSyncJob({
      organizationId: 'org-a',
      jobType: SyncJobType.FULL_SYNC,
      googleConnectionId: 'conn-1',
    });
    const overlapAttempt = await queueService.enqueueSyncJob({
      organizationId: 'org-a',
      jobType: SyncJobType.ACCOUNTS_SYNC,
      googleConnectionId: 'conn-1',
    });
    expect(overlapAttempt.id).toBe(fullJob.id);
  });

  it('retries GBP 429 and transient 5xx with bounded backoff and Retry-After while failing fast on 403', async () => {
    const client = new GbpApiClientService();
    const sleepSpy = vi
      .spyOn(client as unknown as { sleep: (ms: number) => Promise<void> }, 'sleep')
      .mockResolvedValue(undefined);

    let calls = 0;
    const result = await client.requestWithRetry('performance.test', async () => {
      calls++;
      if (calls === 1) {
        throw {
          response: {
            status: 500,
            headers: {},
            data: { error: { code: 500, message: 'Internal error encountered.' } },
          },
        };
      }
      if (calls === 2) {
        throw {
          response: {
            status: 429,
            headers: { 'retry-after': '3' },
            data: { error: { code: 429, message: 'Rate limit exceeded.' } },
          },
        };
      }
      return { ok: true };
    });

    expect(result).toEqual({ ok: true });
    expect(calls).toBe(3);
    const backoffSleeps = sleepSpy.mock.calls.filter(([ms]) => ms >= 1000);
    expect(backoffSleeps).toHaveLength(2);
    expect(backoffSleeps[0][0]).toBeGreaterThanOrEqual(1000);
    expect(backoffSleeps[1][0]).toBeGreaterThanOrEqual(3000);

    // Non-transient permission denied fails immediately without sleeping/retrying
    sleepSpy.mockClear();
    let forbiddenCalls = 0;
    await expect(
      client.requestWithRetry('forbidden.test', async () => {
        forbiddenCalls++;
        throw {
          response: {
            status: 403,
            headers: {},
            data: { error: { code: 403, message: 'Permission denied' } },
          },
        };
      }),
    ).rejects.toBeDefined();
    expect(forbiddenCalls).toBe(1);
    expect(sleepSpy.mock.calls.filter(([ms]) => ms >= 1000)).toHaveLength(0);
  });

  it('checkpoints succeeded scopes on FULL_SYNC, retries only failed scopes, and supports retryFailedScopes', async () => {
    const syncJobs: Array<Record<string, any>> = [
      {
        id: 'sync-partial-1',
        organizationId: 'org-a',
        googleConnectionId: 'conn-1',
        locationId: null,
        bullmqJobId: 'bull-partial-1',
        jobType: SyncJobType.FULL_SYNC,
        status: SyncJobStatus.QUEUED,
        itemsProcessed: 0,
        errorMessage: null,
        startedAt: null,
        completedAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        metadata: { attempt: 0, maxAttempts: 5 },
      },
    ];
    const bullJobs = new Map<string, { id: string; state: string }>([
      ['bull-partial-1', { id: 'bull-partial-1', state: 'active' }],
    ]);

    const mockQueue = {
      add: async (_name: string, _payload: unknown, opts?: { jobId?: string }) => {
        const id = opts?.jobId ?? `bull-${bullJobs.size + 1}`;
        bullJobs.set(id, { id, state: 'waiting' });
        return { id };
      },
      getJob: async (id: string) => {
        const entry = bullJobs.get(id);
        return entry ? { id: entry.id, getState: async () => entry.state } : null;
      },
    } as unknown as Queue<any>;

    const mockPrisma = {
      organization: {
        findUnique: async () => ({ status: OrganizationStatus.ACTIVE }),
      },
      location: {
        findMany: async () => [{ id: 'loc-1' }],
      },
      googleConnection: {
        findFirst: async () => ({ id: 'conn-1' }),
        updateMany: async () => ({ count: 1 }),
      },
      syncJob: {
        findMany: async ({ where }: any) =>
          syncJobs.filter((j) => {
            if (where.organizationId && j.organizationId !== where.organizationId) return false;
            if (where.status?.in && !where.status.in.includes(j.status)) return false;
            return true;
          }),
        findUnique: async ({ where }: any) =>
          syncJobs.find((j) => j.id === where.id) ?? null,
        create: async ({ data }: any) => {
          const row = {
            id: `job-${syncJobs.length + 1}`,
            bullmqJobId: null,
            createdAt: new Date(),
            updatedAt: new Date(),
            ...data,
          };
          syncJobs.push(row);
          return row;
        },
        update: async ({ where, data }: any) => {
          const row = syncJobs.find((j) => j.id === where.id);
          if (row) Object.assign(row, { ...data, updatedAt: new Date() });
          return row;
        },
        updateMany: async () => ({ count: 1 }),
      },
    } as unknown as PrismaService;

    let failPosts = true;
    let failAnalytics = true;
    const callCounts = {
      connectionFull: 0,
      reviews: 0,
      media: 0,
      posts: 0,
      analytics: 0,
    };

    const gbpSyncMock = {
      syncConnectionFull: async () => {
        callCounts.connectionFull++;
        return { locationsSynced: 1 };
      },
      syncLocationReviews: async () => {
        callCounts.reviews++;
        return { totalFetched: 3 };
      },
      syncLocationMedia: async () => {
        callCounts.media++;
        return { mediaSynced: 2 };
      },
      syncLocationPosts: async () => {
        callCounts.posts++;
        if (failPosts) {
          throw {
            response: {
              status: 429,
              headers: { 'retry-after': '4' },
              data: { error: { code: 429, message: 'Rate limit exceeded' } },
            },
          };
        }
        return { postsSynced: 1 };
      },
      syncLocationPerformance: async () => {
        callCounts.analytics++;
        if (failAnalytics) {
          throw {
            response: {
              status: 500,
              headers: {},
              data: { error: { code: 500, message: 'Internal error encountered.' } },
            },
          };
        }
        return { rowsUpserted: 30 };
      },
    } as unknown as GbpSyncService;

    const processor = new GbpSyncProcessor(mockPrisma, gbpSyncMock);
    const payload = {
      syncJobId: 'sync-partial-1',
      organizationId: 'org-a',
      jobType: SyncJobType.FULL_SYNC,
      googleConnectionId: 'conn-1',
    };

    // Attempt 1: ACCOUNTS/LOCATIONS/REVIEWS/MEDIA succeed, POSTS & ANALYTICS fail transiently -> schedules retry
    await expect(
      processor.process({ data: payload, attemptsMade: 0, opts: { attempts: 5 } } as Job<any>),
    ).rejects.toBeDefined();
    expect(syncJobs[0].status).toBe(SyncJobStatus.QUEUED);
    expect(syncJobs[0].metadata.retryScheduled).toBe(true);
    expect(syncJobs[0].metadata.scopeSummary.succeededScopes).toEqual(
      expect.arrayContaining(['ACCOUNTS', 'LOCATIONS', 'REVIEWS', 'MEDIA']),
    );
    expect(syncJobs[0].metadata.scopeSummary.failedScopes).toEqual(
      expect.arrayContaining(['POSTS', 'ANALYTICS']),
    );

    // Attempt 2: POSTS recovers, ANALYTICS still fails; already-succeeded scopes MUST NOT repeat
    failPosts = false;
    await expect(
      processor.process({ data: payload, attemptsMade: 1, opts: { attempts: 5 } } as Job<any>),
    ).rejects.toBeDefined();
    expect(callCounts.connectionFull).toBe(1);
    expect(callCounts.reviews).toBe(1);
    expect(callCounts.media).toBe(1);
    expect(callCounts.posts).toBe(2);
    expect(callCounts.analytics).toBe(2);

    // Attempt 5 exhausted while ANALYTICS still fails -> marks PARTIAL (not wiping completed scopes)
    await processor.process({
      data: payload,
      attemptsMade: 4,
      opts: { attempts: 5 },
    } as Job<any>);
    expect(syncJobs[0].status).toBe(SyncJobStatus.PARTIAL);
    expect(syncJobs[0].metadata.scopeSummary.failedScopes).toEqual(['ANALYTICS']);
    expect(syncJobs[0].metadata.scopeSummary.succeededScopes).toEqual(
      expect.arrayContaining(['ACCOUNTS', 'LOCATIONS', 'REVIEWS', 'MEDIA', 'POSTS']),
    );

    // Targeted retryFailedScopes enqueues ONLY ANALYTICS
    bullJobs.get('bull-partial-1')!.state = 'completed';
    const queueService = new GbpSyncQueueService(mockQueue, mockPrisma);
    const retryJob = await queueService.retryFailedScopes({
      organizationId: 'org-a',
      googleConnectionId: 'conn-1',
      jobId: 'sync-partial-1',
    });
    expect(retryJob.metadata.targetScopes).toEqual(['ANALYTICS']);

    const duplicateRetry = await queueService.enqueueSyncJob({
      organizationId: 'org-a',
      jobType: SyncJobType.FULL_SYNC,
      googleConnectionId: 'conn-1',
      targetScopes: ['ANALYTICS'],
    });

    expect(duplicateRetry.id).toBe(retryJob.id);

    const unrestrictedSync = await queueService.enqueueSyncJob({
      organizationId: 'org-a',
      jobType: SyncJobType.FULL_SYNC,
      googleConnectionId: 'conn-1',
    });

    expect(unrestrictedSync.id).not.toBe(retryJob.id);

    // Processing that targeted retry recovers ANALYTICS without calling other scopes
    failAnalytics = false;
    await processor.process({
      data: {
        syncJobId: retryJob.id,
        organizationId: 'org-a',
        jobType: SyncJobType.FULL_SYNC,
        googleConnectionId: 'conn-1',
        targetScopes: ['ANALYTICS'],
      },
      attemptsMade: 0,
      opts: { attempts: 5 },
    } as Job<any>);
    expect(callCounts.posts).toBe(2); // skipped on attempt 5 (`locDone` had POSTS) + skipped in targeted ANALYTICS retry
    expect(callCounts.analytics).toBe(4);
    expect(retryJob.status).toBe(SyncJobStatus.COMPLETED);

    // A temporary account lock conflict must schedule a retry.
    const conflict = new ConflictException(
      'An account sync for this Google connection is already in progress. Please wait for it to finish.',
    );

    const conflictJob = await mockPrisma.syncJob.create({
      data: {
        organizationId: 'org-a',
        googleConnectionId: 'conn-1',
        jobType: SyncJobType.FULL_SYNC,
        status: SyncJobStatus.QUEUED,
      },
    });

    const syncSpy = vi.spyOn(gbpSyncMock, 'syncConnectionFull')
      .mockRejectedValueOnce(conflict);

    const conflictPayload = {
      ...payload,
      syncJobId: conflictJob.id,
    };

    await expect(
      processor.process({
        data: conflictPayload,
        attemptsMade: 0,
        opts: { attempts: 5 },
      } as Job<any>),
    ).rejects.toBeDefined();

    expect(conflictJob.status).toBe(SyncJobStatus.QUEUED);
    expect(conflictJob.metadata.retryScheduled).toBe(true);

    await processor.process({
      data: conflictPayload,
      attemptsMade: 1,
      opts: { attempts: 5 },
    } as Job<any>);

    expect(conflictJob.status).toBe(SyncJobStatus.COMPLETED);
    expect(conflictJob.errorMessage).toBeNull();

    syncSpy.mockRestore();
  });
});
