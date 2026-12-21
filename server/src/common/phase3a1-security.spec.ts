import 'reflect-metadata';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { isValidObserveTelemetryConfig } from '../app.module.js';
import { TenantAnalyticsController } from '../analytics/analytics.module.js';
import { TenantAccessPolicyService } from '../agency/tenant-access-policy.service.js';
import { PlatformAiReviewController } from '../ai/ai-review.controller.js';
import { AiReviewService } from '../ai/ai-review.service.js';
import { ApprovalQueueService } from '../automation/approval-queue.service.js';
import { AuthService } from '../auth/auth.service.js';
import {
  FUTURE_PLANNED_MODULES,
  PERMISSION_KEYS,
  UNIMPLEMENTED_PERMISSION_KEYS,
} from './constants/permissions.constants.js';
import { QuotaExceededException } from './exceptions/app.exceptions.js';
import { AuthController } from '../auth/auth.controller.js';
import { GoogleController } from '../google/google.controller.js';
import { TenantNotificationController } from '../notifications/notification-center.controller.js';
import { PermissionsService } from '../permissions/permissions.service.js';
import { PlatformUsersService } from '../platform-admin/platform-users.service.js';
import { TenantMediaController } from '../posts/media.controller.js';
import { TenantPostsController } from '../posts/posts.module.js';
import { PostsService } from '../posts/posts.service.js';
import { UsersService } from '../users/users.service.js';
import {
  LocationAccessMode,
  OrganizationRole,
  OrganizationStatus,
  OrganizationType,
  PlatformAdminStatus,
  PlatformRole,
  ReviewStatus,
  UserStatus,
} from '../generated/prisma/enums.js';

const ORG_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_ORG_ID = '22222222-2222-4222-8222-222222222222';
const LOC_ID = '33333333-3333-4333-8333-333333333333';
const OTHER_LOC_ID = '44444444-4444-4444-8444-444444444444';
const REVIEW_ID = '55555555-5555-4555-8555-555555555555';

describe('Phase 3A.1 Mandatory Security & Hardening Regressions', () => {
  describe('1. Telemetry configuration', () => {
    it('registers ObserveModule only when valid non-placeholder keys exist', () => {
      expect(isValidObserveTelemetryConfig(undefined, undefined)).toBe(false);
      expect(isValidObserveTelemetryConfig('', '')).toBe(false);
      expect(
        isValidObserveTelemetryConfig('YOUR_APP_KEY', 'YOUR_APP_SECRET'),
      ).toBe(false);
      expect(
        isValidObserveTelemetryConfig('real-key', 'YOUR_APP_SECRET'),
      ).toBe(false);
      expect(
        isValidObserveTelemetryConfig('real-app-key', 'real-app-secret'),
      ).toBe(true);

      const appModuleSrc = readFileSync(
        resolve(__dirname, '../app.module.ts'),
        'utf8',
      );
      expect(appModuleSrc).not.toMatch(/\|\|\s*['"]YOUR_APP_KEY['"]/);
      expect(appModuleSrc).not.toMatch(/\?\?\s*['"]YOUR_APP_KEY['"]/);
      expect(appModuleSrc).not.toMatch(/\|\|\s*['"]YOUR_APP_SECRET['"]/);
      expect(appModuleSrc).not.toMatch(/\?\?\s*['"]YOUR_APP_SECRET['"]/);
    });
  });

  describe('2. Password lifecycle & session revocation', () => {
    it('forces mustChangePassword on temporary-password provisioning and admin resets while revoking previous sessions', async () => {
      const users = new Map<string, any>();
      const admins = new Map<string, any>();
      const refreshSessions: any[] = [];
      const platformRefreshSessions: any[] = [];
      const memberships: any[] = [];

      const prismaMock: any = {
        $transaction: async (input: any) => {
          if (typeof input === 'function') {
            return input(prismaMock);
          }
          return Promise.all(input);
        },
        organization: {
          findMany: vi.fn().mockResolvedValue([
            { id: ORG_ID, name: 'Alpha', status: OrganizationStatus.ACTIVE },
          ]),
        },
        location: {
          findMany: vi.fn().mockResolvedValue([]),
        },
        user: {
          findUnique: vi.fn(async ({ where }: any) => {
            const u = where.id
              ? users.get(where.id)
              : where.email
                ? Array.from(users.values()).find((x) => x.email === where.email)
                : null;
            if (!u) return null;
            return {
              ...u,
              permissionGrants: [],
              memberships: memberships
                .filter((m) => m.userId === u.id)
                .map((m) => ({
                  ...m,
                  locationAssignments: [],
                  organization: { id: m.organizationId, name: 'Alpha' },
                })),
            };
          }),
          create: vi.fn(async ({ data }: any) => {
            const row = {
              id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
              sessionVersion: 1,
              status: UserStatus.ACTIVE,
              createdAt: new Date(),
              updatedAt: new Date(),
              ...data,
            };
            users.set(row.id, row);
            return row;
          }),
          update: vi.fn(async ({ where, data }: any) => {
            const cur = users.get(where.id);
            const next = {
              ...cur,
              ...data,
              sessionVersion:
                typeof data.sessionVersion?.increment === 'number'
                  ? (cur.sessionVersion ?? 1) + data.sessionVersion.increment
                  : (data.sessionVersion ?? cur.sessionVersion ?? 1),
            };
            users.set(where.id, next);
            return next;
          }),
        },
        platformAdmin: {
          findUnique: vi.fn(async ({ where }: any) => {
            if (where.id) return admins.get(where.id) ?? null;
            if (where.email) {
              return (
                Array.from(admins.values()).find(
                  (a) => a.email === where.email,
                ) ?? null
              );
            }
            return null;
          }),
          create: vi.fn(async ({ data }: any) => {
            const row = {
              id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1',
              sessionVersion: 1,
              status: PlatformAdminStatus.ACTIVE,
              createdAt: new Date(),
              updatedAt: new Date(),
              ...data,
            };
            admins.set(row.id, row);
            return row;
          }),
          update: vi.fn(async ({ where, data }: any) => {
            const cur = admins.get(where.id);
            const next = {
              ...cur,
              ...data,
              sessionVersion:
                typeof data.sessionVersion?.increment === 'number'
                  ? (cur.sessionVersion ?? 1) + data.sessionVersion.increment
                  : (data.sessionVersion ?? cur.sessionVersion ?? 1),
            };
            admins.set(where.id, next);
            return next;
          }),
        },
        organizationMembership: {
          create: vi.fn(async ({ data }: any) => {
            const row = { id: `mem-${memberships.length + 1}`, ...data };
            memberships.push(row);
            return row;
          }),
          findMany: vi.fn().mockResolvedValue([]),
          updateMany: vi.fn().mockResolvedValue({ count: 0 }),
          upsert: vi.fn().mockResolvedValue({ id: 'mem-1', organizationId: ORG_ID }),
        },
        locationAssignment: {
          deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
          createMany: vi.fn().mockResolvedValue({ count: 0 }),
        },
        userPermissionGrant: {
          deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
          createMany: vi.fn().mockResolvedValue({ count: 0 }),
          findMany: vi.fn().mockResolvedValue([]),
        },
        refreshSession: {
          updateMany: vi.fn(async ({ where, data }: any) => {
            let count = 0;
            for (const s of refreshSessions) {
              if (s.userId === where.userId && s.revokedAt === null) {
                s.revokedAt = data.revokedAt;
                count++;
              }
            }
            return { count };
          }),
        },
        platformRefreshSession: {
          updateMany: vi.fn(async ({ where, data }: any) => {
            let count = 0;
            for (const s of platformRefreshSessions) {
              if (
                s.platformAdminId === where.platformAdminId &&
                s.revokedAt === null
              ) {
                s.revokedAt = data.revokedAt;
                count++;
              }
            }
            return { count };
          }),
        },
        platformManagerBusinessAssignment: {
          createMany: vi.fn().mockResolvedValue({ count: 0 }),
          findMany: vi.fn().mockResolvedValue([]),
        },
        platformPermissionGrant: {
          createMany: vi.fn().mockResolvedValue({ count: 0 }),
          findMany: vi.fn().mockResolvedValue([]),
        },
        permissionChangeLog: {
          create: vi.fn().mockResolvedValue({ id: 'pcl-1' }),
          findMany: vi.fn().mockResolvedValue([]),
        },
        auditLog: {
          findMany: vi.fn().mockResolvedValue([]),
          create: vi.fn().mockResolvedValue({ id: 'audit-1' }),
        },
      };

      const auditMock: any = { record: vi.fn().mockResolvedValue(undefined) };
      const permissionsService = new PermissionsService(prismaMock);
      const platformUsersService = new PlatformUsersService(
        prismaMock,
        auditMock,
        permissionsService,
      );

      const createdUserRes = await platformUsersService.createManagedUser(
        'super-1',
        PlatformRole.SUPER_ADMIN,
        {
          name: 'Temp Business User',
          email: 'tempuser@alpha.test',
          temporaryPassword: 'TempUserPass123!',
          accountKind: 'BUSINESS_USER',
          role: OrganizationRole.BUSINESS_VIEWER,
          assignedBusinessIds: [ORG_ID],
        } as any,
        {},
      );
      const createdUser = createdUserRes.user!;
      expect(createdUser.mustChangePassword).toBe(true);
      const storedUser = users.get(createdUser.id);
      expect(storedUser.mustChangePassword).toBe(true);
      expect(storedUser.passwordHash.startsWith('$argon2id$')).toBe(true);

      const createdPmRes = await platformUsersService.createManagedUser(
        'super-1',
        PlatformRole.SUPER_ADMIN,
        {
          name: 'Temp PM',
          email: 'temppm@platform.test',
          temporaryPassword: 'TempPmPass123!',
          accountKind: 'PLATFORM_MANAGER',
          role: PlatformRole.PLATFORM_MANAGER,
          assignedBusinessIds: [ORG_ID],
        } as any,
        {},
      );
      const createdPm = createdPmRes.user!;
      expect(createdPm.mustChangePassword).toBe(true);
      expect(admins.get(createdPm.id).mustChangePassword).toBe(true);

      // Simulate active refresh sessions before user password change
      refreshSessions.push({ userId: createdUser.id, revokedAt: null });
      const usersService = new UsersService(prismaMock, auditMock);

      // Rejects wrong current password
      await expect(
        usersService.changePassword(createdUser.id, {
          currentPassword: 'WrongPassword1!',
          newPassword: 'NewStrongPassword123!',
        }),
      ).rejects.toBeInstanceOf(UnauthorizedException);

      // Rejects identical password
      await expect(
        usersService.changePassword(createdUser.id, {
          currentPassword: 'TempUserPass123!',
          newPassword: 'TempUserPass123!',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);

      const changedUser = await usersService.changePassword(createdUser.id, {
        currentPassword: 'TempUserPass123!',
        newPassword: 'NewStrongPassword123!',
      });
      expect(changedUser.mustChangePassword).toBe(false);
      expect(changedUser.revokedSessionsCount).toBe(1);
      expect(users.get(createdUser.id).mustChangePassword).toBe(false);
      expect(users.get(createdUser.id).sessionVersion).toBe(2);

      // Admin password reset sets mustChangePassword=true again & revokes sessions
      refreshSessions.push({ userId: createdUser.id, revokedAt: null });
      await platformUsersService.updateManagedUser(
        'super-1',
        PlatformRole.SUPER_ADMIN,
        'BUSINESS_USER',
        createdUser.id,
        { temporaryPassword: 'ResetTempPass123!' } as any,
        {},
      );
      expect(users.get(createdUser.id).mustChangePassword).toBe(true);
      expect(users.get(createdUser.id).sessionVersion).toBe(3);

      // SUPER_ADMIN protection: cannot create SUPER_ADMIN or suspend SUPER_ADMIN by PM
      await expect(
        platformUsersService.createManagedUser(
          'super-1',
          PlatformRole.SUPER_ADMIN,
          {
            name: 'Illegal Super',
            email: 'bad@platform.test',
            temporaryPassword: 'TempPassword123!',
            accountKind: 'PLATFORM_MANAGER',
            role: PlatformRole.SUPER_ADMIN,
            assignedBusinessIds: [],
          } as any,
          {},
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);

      // Public password reset remains disabled
      const authController = new AuthController({} as AuthService);
      await expect(
        authController.requestPasswordReset({} as any, {} as any),
      ).rejects.toBeInstanceOf(ForbiddenException);
      await expect(
        authController.confirmPasswordReset({} as any, {} as any),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });
  });

  describe('3. RBAC, TenantAccessPolicyService, unimplemented modules, and PostsService 403/401 semantics', () => {
    it('enforces explicit permission grants/revocations, ALL/SELECTED locations, cross-org sync isolation, and blocks unimplemented modules', async () => {
      const grants: Array<{
        userId: string;
        organizationId: string;
        permissionKey: string;
        granted: boolean;
      }> = [];
      const assignments: any[] = [];
      const locations = [
        { id: LOC_ID, organizationId: ORG_ID, agencyClientId: null },
        { id: OTHER_LOC_ID, organizationId: OTHER_ORG_ID, agencyClientId: null },
      ];

      const prismaMock: any = {
        userPermissionGrant: {
          findMany: vi.fn(async ({ where }: any) =>
            grants.filter(
              (g) =>
                g.userId === where.userId &&
                g.organizationId === where.organizationId,
            ),
          ),
        },
        platformPermissionGrant: {
          findMany: vi.fn().mockResolvedValue([]),
        },
        platformManagerBusinessAssignment: {
          findMany: vi.fn().mockResolvedValue([]),
        },
        locationAssignment: {
          findMany: vi.fn(async ({ where }: any) =>
            assignments.filter((a) => a.organizationId === where.organizationId),
          ),
          count: vi.fn().mockResolvedValue(0),
        },
        location: {
          findFirst: vi.fn(async ({ where }: any) =>
            locations.find(
              (l) =>
                l.id === where.id && l.organizationId === where.organizationId,
            ) ?? null,
          ),
          findMany: vi.fn().mockResolvedValue([]),
        },
        clientMembership: { findMany: vi.fn().mockResolvedValue([]) },
        agencyClient: { findFirst: vi.fn().mockResolvedValue(null) },
        organization: {
          findUnique: vi.fn().mockResolvedValue({
            id: OTHER_ORG_ID,
            status: OrganizationStatus.ACTIVE,
          }),
        },
        auditLog: { create: vi.fn().mockResolvedValue(undefined) },
      };

      const permissionsService = new PermissionsService(prismaMock);
      const policy = new TenantAccessPolicyService(prismaMock, permissionsService);

      const viewerAllCtx = {
        organizationId: ORG_ID,
        organizationType: OrganizationType.BUSINESS,
        membershipId: 'mem-viewer',
        role: OrganizationRole.BUSINESS_VIEWER,
        locationAccessMode: LocationAccessMode.ALL_LOCATIONS,
      };

      // Future module permission is stripped even if manually inserted into grants
      const futureUnimplementedKey =
        UNIMPLEMENTED_PERMISSION_KEYS[0] ?? 'future_module.view';
      grants.push({
        userId: 'user-viewer',
        organizationId: ORG_ID,
        permissionKey: futureUnimplementedKey,
        granted: true,
      });
      for (const futureModule of [
        'ga4',
        'search_console',
        'reports',
        'ranking',
        'instagram',
      ]) {
        expect(FUTURE_PLANNED_MODULES).toContain(futureModule);
      }
      const viewerResolved = await permissionsService.resolveTenantPermissions(
        'user-viewer',
        ORG_ID,
        OrganizationRole.BUSINESS_VIEWER,
      );
      expect(viewerResolved.effectivePermissions).not.toContain(
        futureUnimplementedKey,
      );

      // Viewer cannot draft replies by default, until granted REVIEWS_REPLY
      await expect(
        policy.assertLocationPermission(
          viewerAllCtx,
          'user-viewer',
          LOC_ID,
          'canDraftReply',
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);

      grants.push({
        userId: 'user-viewer',
        organizationId: ORG_ID,
        permissionKey: PERMISSION_KEYS.REVIEWS_REPLY,
        granted: true,
      });
      const grantedFlags = await policy.assertLocationPermission(
        viewerAllCtx,
        'user-viewer',
        LOC_ID,
        'canDraftReply',
      );
      expect(grantedFlags.canDraftReply).toBe(true);

      // ALL_LOCATIONS must still block locations belonging to another organization
      await expect(
        policy.assertLocationPermission(
          viewerAllCtx,
          'user-viewer',
          OTHER_LOC_ID,
          'canView',
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);

      // Explicit revocation blocks ADMIN / MANAGER sync (prevents revocation bypass)
      const adminAllCtx = {
        organizationId: ORG_ID,
        organizationType: OrganizationType.BUSINESS,
        membershipId: 'mem-admin',
        role: OrganizationRole.ADMIN,
        locationAccessMode: LocationAccessMode.ALL_LOCATIONS,
      };
      grants.push({
        userId: 'user-admin',
        organizationId: ORG_ID,
        permissionKey: PERMISSION_KEYS.LOCATIONS_ADD,
        granted: false,
      });
      await expect(
        policy.assertLocationPermission(
          adminAllCtx,
          'user-admin',
          LOC_ID,
          'canSync',
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(await policy.canSyncClient(adminAllCtx, 'user-admin')).toBe(false);

      // SELECTED_LOCATIONS blocks unassigned location and unauthorized Google sync
      const selectedManagerCtx = {
        organizationId: ORG_ID,
        organizationType: OrganizationType.BUSINESS,
        membershipId: 'mem-mgr',
        role: OrganizationRole.BUSINESS_MANAGER,
        locationAccessMode: LocationAccessMode.SELECTED_LOCATIONS,
      };
      assignments.push({
        organizationId: ORG_ID,
        membershipId: 'mem-mgr',
        locationId: LOC_ID,
        canView: true,
        canSync: false,
        canDraftReplies: true,
        canPublishReplies: false,
        canManageSettings: false,
        isActive: true,
      });
      await expect(
        policy.assertLocationPermission(
          selectedManagerCtx,
          'user-mgr',
          LOC_ID,
          'canSync',
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);

      // PostsService.access: 401 when unauthenticated, 403 on cross-org or unassigned location
      const postsService = new PostsService(
        {} as any,
        policy,
        prismaMock,
        permissionsService,
        {} as any,
        {} as any,
        {} as any,
      );
      await expect(
        postsService.access({} as any, ORG_ID, LOC_ID, PERMISSION_KEYS.POSTS_VIEW),
      ).rejects.toBeInstanceOf(UnauthorizedException);

      await expect(
        postsService.access(
          {
            user: { id: 'user-mgr' },
            organizationContext: {
              ...selectedManagerCtx,
              organizationId: OTHER_ORG_ID,
            },
          } as any,
          ORG_ID,
          LOC_ID,
          PERMISSION_KEYS.POSTS_VIEW,
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);

      // Scoped PLATFORM_MANAGER cannot access unassigned business
      await expect(
        permissionsService.assertPlatformAccess(
          'pm-1',
          PlatformRole.PLATFORM_MANAGER,
          [PERMISSION_KEYS.REVIEWS_VIEW],
          OTHER_ORG_ID,
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });
  });

  describe('4. Strict Request Validation across Posts, Media, Google, AI, Notifications, Analytics', () => {
    it('binds explicit DTOs on controller handlers and rejects unknown fields and invalid nested payloads via Nest ValidationPipe', async () => {
      const { ValidationPipe } = await import('@nestjs/common');
      const {
        CreatePostDto,
      } = await import('../posts/dto/studio.dto.js');
      const {
        UpdateMediaDto,
        PublishMediaDto,
      } = await import('../posts/dto/studio.dto.js');
      const { RetryFailedSyncDto } = await import('../google/dto/google.dto.js');
      const {
        GenerateDraftDto,
        SaveReviewDraftDto,
      } = await import('../ai/dto/ai-review.dto.js');
      const {
        UpdateNotificationPreferencesDto,
      } = await import('../notifications/dto/notifications.dto.js');
      const { AnalyticsQueryDto } = await import('../analytics/dto/analytics.dto.js');

      // Confirm controllers bind strict DTO classes rather than Object / any
      const postParams: any[] = Reflect.getMetadata(
        'design:paramtypes',
        TenantPostsController.prototype,
        'create',
      );
      expect(postParams).toContain(CreatePostDto);

      const mediaUpdateParams: any[] = Reflect.getMetadata(
        'design:paramtypes',
        TenantMediaController.prototype,
        'update',
      );
      expect(mediaUpdateParams).toContain(UpdateMediaDto);

      const mediaPublishParams: any[] = Reflect.getMetadata(
        'design:paramtypes',
        TenantMediaController.prototype,
        'publish',
      );
      expect(mediaPublishParams).toContain(PublishMediaDto);

      const googleRetryParams: any[] = Reflect.getMetadata(
        'design:paramtypes',
        GoogleController.prototype,
        'retryFailedSync',
      );
      expect(googleRetryParams).toContain(RetryFailedSyncDto);

      const aiGenParams: any[] = Reflect.getMetadata(
        'design:paramtypes',
        PlatformAiReviewController.prototype,
        'generateDraft',
      );
      expect(aiGenParams).toContain(GenerateDraftDto);

      const aiSaveParams: any[] = Reflect.getMetadata(
        'design:paramtypes',
        PlatformAiReviewController.prototype,
        'saveDraft',
      );
      expect(aiSaveParams).toContain(SaveReviewDraftDto);

      const notifParams: any[] = Reflect.getMetadata(
        'design:paramtypes',
        TenantNotificationController.prototype,
        'save',
      );
      expect(notifParams).toContain(UpdateNotificationPreferencesDto);

      const analyticsParams: any[] = Reflect.getMetadata(
        'design:paramtypes',
        TenantAnalyticsController.prototype,
        'get',
      );
      expect(analyticsParams).toContain(AnalyticsQueryDto);

      // Exact ValidationPipe configuration from configureApp() in app-setup.ts
      const pipe = new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: {
          enableImplicitConversion: true,
        },
      });

      const runPipe = (metatype: any, payload: unknown, type: 'body' | 'query' = 'body') =>
        pipe.transform(payload, { type, metatype });

      // Posts: unknown root field + invalid nested PostAiMetadataDto object
      await expect(
        runPipe(CreatePostDto, {
          type: 'UPDATE',
          caption: 'Promo post',
          unknownField: 'inject',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        runPipe(CreatePostDto, {
          type: 'OFFER',
          caption: 'Promo',
          ai: { caption: 'Nested', ctaSuggestions: ['INVALID_CTA'] },
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        runPipe(CreatePostDto, {
          type: 'UPDATE',
          caption: 'Valid promo post',
          cta: 'LEARN_MORE',
        }),
      ).resolves.toMatchObject({ type: 'UPDATE', caption: 'Valid promo post' });

      // Media: unknown field & invalid category
      await expect(
        runPipe(UpdateMediaDto, { altText: 'Front photo', rogueProp: true }),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        runPipe(PublishMediaDto, { category: 'INVALID_CATEGORY', rogueProp: true }),
      ).rejects.toBeInstanceOf(BadRequestException);

      // Google: unknown field & non-UUID locationId
      await expect(
        runPipe(RetryFailedSyncDto, { locationId: 'not-a-uuid', injectedAdmin: true }),
      ).rejects.toBeInstanceOf(BadRequestException);

      // AI reviews: unknown field & negative expectedDraftVersion
      await expect(
        runPipe(GenerateDraftDto, { tone: 'PROFESSIONAL', publishDirectly: true }),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        runPipe(SaveReviewDraftDto, { draft: 'Thank you!', expectedDraftVersion: -1 }),
      ).rejects.toBeInstanceOf(BadRequestException);

      // Notifications: unknown field
      await expect(
        runPipe(UpdateNotificationPreferencesDto, { inApp: false, extraEscalation: true }),
      ).rejects.toBeInstanceOf(BadRequestException);

      // Analytics: unknown query parameter & invalid enum
      await expect(
        runPipe(AnalyticsQueryDto, { days: 'invalid', inject: '1' }, 'query'),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        runPipe(AnalyticsQueryDto, { days: '30', organizationId: ORG_ID }, 'query'),
      ).resolves.toMatchObject({ days: '30', organizationId: ORG_ID });
    });
  });

  describe('5. Platform AI Security: Quota, Idempotency, Concurrency, Optimistic Locking, Remote-Deleted & Approvals', () => {
    it('enforces AI quota, prevents duplicate consumption, rejects stale draftVersion and remoteDeletedAt, and invalidates prior approvals without publishing', async () => {
      let reviewState = {
        id: REVIEW_ID,
        organizationId: ORG_ID,
        locationId: LOC_ID,
        reviewerName: 'Alice',
        starRating: 5,
        comment: 'Great service!',
        aiDraft: 'Old draft',
        finalReply: 'Approved old draft' as string | null,
        sentiment: 'POSITIVE',
        status: ReviewStatus.APPROVED as ReviewStatus,
        draftVersion: 2,
        automationVersion: 3,
        publishedReply: null as string | null,
        remoteDeletedAt: null as Date | null,
        autoPublishEligible: true,
        location: {
          id: LOC_ID,
          name: 'Alpha Cafe',
          primaryCategory: 'Cafe',
          phoneNumber: null,
        },
      };

      const prismaMock: any = {
        $transaction: async (fn: any) => fn(prismaMock),
        review: {
          findFirst: vi.fn(async () => ({ ...reviewState })),
          findUniqueOrThrow: vi.fn(async () => ({
            id: reviewState.id,
            aiDraft: reviewState.aiDraft,
            sentiment: reviewState.sentiment,
            status: reviewState.status,
            draftVersion: reviewState.draftVersion,
            automationVersion: reviewState.automationVersion,
          })),
          updateMany: vi.fn(async ({ where, data }: any) => {
            if (
              where.draftVersion !== reviewState.draftVersion ||
              reviewState.remoteDeletedAt !== null ||
              reviewState.publishedReply !== null
            ) {
              return { count: 0 };
            }
            reviewState = {
              ...reviewState,
              aiDraft: data.aiDraft ?? reviewState.aiDraft,
              sentiment: data.sentiment ?? reviewState.sentiment,
              status: data.status ?? reviewState.status,
              finalReply:
                'finalReply' in data ? data.finalReply : reviewState.finalReply,
              autoPublishEligible:
                'autoPublishEligible' in data
                  ? data.autoPublishEligible
                  : reviewState.autoPublishEligible,
              draftVersion:
                reviewState.draftVersion + (data.draftVersion?.increment ?? 0),
              automationVersion:
                reviewState.automationVersion +
                (data.automationVersion?.increment ?? 0),
            };
            return { count: 1 };
          }),
        },
        reviewAudit: { create: vi.fn().mockResolvedValue(undefined) },
      };

      const geminiMock: any = {
        generateReplyDraft: vi.fn().mockResolvedValue({
          replyDraft: 'Thank you for visiting Alpha Cafe!',
          sentiment: 'POSITIVE',
          riskLevel: 'LOW',
          model: 'gemini-2.5-flash',
        }),
      };

      const seenReservations = new Set<string>();
      let remainingQuota = 1;
      const usageMock: any = {
        reserveQuota: vi.fn(async ({ reservationId }: any) => {
          if (seenReservations.has(reservationId)) {
            return { deduplicated: true };
          }
          if (remainingQuota <= 0) {
            throw new QuotaExceededException('AI quota exhausted');
          }
          remainingQuota -= 1;
          seenReservations.add(reservationId);
          return { deduplicated: false };
        }),
        settleOrChargeReservation: vi.fn().mockResolvedValue(undefined),
        releaseQuotaReservation: vi.fn(async () => {
          remainingQuota += 1;
        }),
      };

      const permissionsMock: any = {
        assertPlatformAccess: vi.fn().mockResolvedValue(undefined),
      };

      const controller = new PlatformAiReviewController(
        geminiMock,
        permissionsMock,
        prismaMock,
        usageMock,
      );

      const adminCtx = {
        id: 'super-1',
        role: PlatformRole.SUPER_ADMIN,
        email: 'super@platform.local',
      } as any;

      // 1. Stale expectedDraftVersion is rejected BEFORE quota reservation
      await expect(
        controller.generateDraft(adminCtx, ORG_ID, REVIEW_ID, {
          expectedDraftVersion: 1,
        }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(usageMock.reserveQuota).not.toHaveBeenCalled();

      // 2. Concurrent in-flight request while Gemini is running triggers ConflictException lock
      let resolveSlowGemini!: (v: any) => void;
      geminiMock.generateReplyDraft.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveSlowGemini = resolve;
          }),
      );
      const idempKey = '77777777-7777-4777-8777-777777777777';
      const firstPromise = controller.generateDraft(adminCtx, ORG_ID, REVIEW_ID, {
        expectedDraftVersion: 2,
        idempotencyKey: idempKey,
      });
      await new Promise((r) => setTimeout(r, 10));
      await expect(
        controller.generateDraft(adminCtx, ORG_ID, REVIEW_ID, {
          expectedDraftVersion: 2,
          idempotencyKey: idempKey,
        }),
      ).rejects.toBeInstanceOf(ConflictException);

      resolveSlowGemini({
        replyDraft: 'Thank you for your feedback!',
        sentiment: 'POSITIVE',
        riskLevel: 'LOW',
        model: 'gemini-2.5-flash',
      });
      const generated = await firstPromise;
      expect(generated.draftVersion).toBe(3);
      // Prior APPROVED status invalidated back to PENDING_APPROVAL and never directly published
      expect(generated.status).toBe(ReviewStatus.PENDING_APPROVAL);
      expect(reviewState.autoPublishEligible).toBe(false);

      // 3. Replaying same idempotencyKey deduplicates without charging extra quota or calling Gemini
      const replayed = await controller.generateDraft(adminCtx, ORG_ID, REVIEW_ID, {
        expectedDraftVersion: 3,
        idempotencyKey: idempKey,
      });
      expect((replayed as any).deduplicated).toBe(true);
      expect(geminiMock.generateReplyDraft).toHaveBeenCalledTimes(1);

      // 4. Exhausted quota blocks new draft generation cleanly
      await expect(
        controller.generateDraft(adminCtx, ORG_ID, REVIEW_ID, {
          expectedDraftVersion: 3,
          idempotencyKey: '88888888-8888-4888-8888-888888888888',
        }),
      ).rejects.toBeInstanceOf(QuotaExceededException);

      // 5. saveDraft enforces draftVersion optimistic locking and increments version
      await expect(
        controller.saveDraft(adminCtx, ORG_ID, REVIEW_ID, {
          draft: 'Edited reply',
          expectedDraftVersion: 2,
        }),
      ).rejects.toBeInstanceOf(ConflictException);

      const saved = await controller.saveDraft(adminCtx, ORG_ID, REVIEW_ID, {
        draft: 'Edited reply thank you!',
        submitForApproval: true,
        expectedDraftVersion: 3,
      });
      expect(saved.draftVersion).toBe(4);

      // 6. Remotely deleted review rejects generateDraft, saveDraft, AiReviewService, and ApprovalQueueService
      reviewState.remoteDeletedAt = new Date();
      await expect(
        controller.generateDraft(adminCtx, ORG_ID, REVIEW_ID, {
          expectedDraftVersion: 4,
        }),
      ).rejects.toBeInstanceOf(ConflictException);
      await expect(
        controller.saveDraft(adminCtx, ORG_ID, REVIEW_ID, {
          draft: 'Blocked edit',
          expectedDraftVersion: 4,
        }),
      ).rejects.toBeInstanceOf(ConflictException);

      const aiReviewService = new AiReviewService(
        {
          review: {
            findFirst: vi.fn().mockResolvedValue({
              id: REVIEW_ID,
              locationId: LOC_ID,
              aiDraft: null,
              publishedReply: null,
              remoteDeletedAt: new Date(),
            }),
          },
        } as any,
        {} as any,
        usageMock,
        {} as any,
      );
      await expect(
        aiReviewService.enqueueGenerateDraft(
          { organizationId: ORG_ID } as any,
          'user-1',
          REVIEW_ID,
          {},
        ),
      ).rejects.toBeInstanceOf(ConflictException);

      const approvalQueue = new ApprovalQueueService(
        {
          review: {
            findUnique: vi.fn().mockResolvedValue({
              ...reviewState,
              organization: { id: ORG_ID, name: 'Alpha', type: OrganizationType.BUSINESS },
            }),
          },
        } as any,
        { record: vi.fn() } as any,
        { resolvePlatformAccessScope: vi.fn().mockResolvedValue({ unrestrictedBusinesses: true, effectivePermissions: [PERMISSION_KEYS.REVIEWS_APPROVE] }) } as any,
        {} as any,
        {} as any,
        geminiMock,
        usageMock,
      );
      await expect(
        approvalQueue.approveReview(
          { kind: 'PLATFORM_ADMIN', adminId: 'super-1', role: PlatformRole.SUPER_ADMIN } as any,
          REVIEW_ID,
          {
            expectedReviewRevision: 1,
            expectedAutomationVersion: 4,
            expectedDraftVersion: 4,
          },
        ),
      ).rejects.toBeInstanceOf(ConflictException);
    });
  });
});
