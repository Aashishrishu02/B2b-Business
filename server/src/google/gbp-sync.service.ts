import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  forwardRef,
} from '@nestjs/common';
import type { mybusinessbusinessinformation_v1 } from 'googleapis';
import { TenantAccessPolicyService } from '../agency/tenant-access-policy.service.js';
import { parseReviewAiAnalysisFromAudit } from '../ai/ai-review.service.js';
import { invalidateAnalyticsCache } from '../analytics/analytics-cache.util.js';
import { AuditService } from '../audit/audit.service.js';
import { EmergencyStopService } from '../automation/emergency-stop.service.js';
import { ReplyPublishingService } from '../automation/reply-publishing.service.js';
import {
  REVIEW_PROCESSING_OUTBOX_EVENT,
  ReviewProcessingService,
} from '../automation/review-processing.service.js';
import { QuotaExceededException } from '../common/exceptions/app.exceptions.js';
import type { OrganizationContext } from '../common/types/auth.types.js';
import { DatabaseService } from '../database/database.service.js';
import {
  computeLocationProfileStrength,
  resolveLocationVerificationStatus,
} from './profile-strength.util.js';
import { Prisma } from '../generated/prisma/client.js';
import {
  AuditActorType,
  GoogleConnectionStatus,
  OutboxStatus,
  PerformanceMetricType,
  ReviewAuditAction,
  ReviewStatus,
  Sentiment,
  UsageMetricType,
} from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RedisService } from '../queue/redis.service.js';
import { UsageService } from '../usage/usage.service.js';
import { GbpApiClientService } from './gbp-api-client.service.js';
import {
  parseGoogleApiError,
  sanitizeGoogleErrorForLog,
  toNestGoogleException,
} from './gbp-error.util.js';
import { computeRetentionExpiry } from './gbp-retention.service.js';
import { GoogleOAuthService } from './google-oauth.service.js';

export interface GbpSyncExecutionOptions {
  isBackgroundJob?: boolean;
  googleConnectionId?: string;
  agencyClientId?: string;
  allowedClientIds?: string[] | null;
  actorUserId?: string;
}

const RELEASE_LOCK_LUA =
  'if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) else return 0 end';

const STAR_RATING_MAP: Record<string, number> = {
  ONE: 1,
  TWO: 2,
  THREE: 3,
  FOUR: 4,
  FIVE: 5,
};

const VALID_PERFORMANCE_METRICS = new Set<string>(
  Object.values(PerformanceMetricType),
);

function formatPostalAddress(
  addr?: mybusinessbusinessinformation_v1.Schema$PostalAddress | null,
): string | null {
  if (!addr) return null;
  const parts = [
    ...(addr.addressLines ?? []),
    addr.locality,
    addr.administrativeArea,
    addr.postalCode,
    addr.regionCode,
  ].filter((p): p is string => Boolean(p && p.trim().length > 0));
  return parts.length > 0 ? parts.join(', ') : null;
}

function deriveSentimentFromRating(starRating: number): Sentiment {
  if (starRating >= 4) return Sentiment.POSITIVE;
  if (starRating === 3) return Sentiment.NEUTRAL;
  if (starRating >= 1) return Sentiment.NEGATIVE;
  return Sentiment.UNKNOWN;
}

function extractLocationId(resourceName: string): string {
  const parts = resourceName.split('/');
  return parts[parts.length - 1] || resourceName;
}

function toPrismaJson(
  value: unknown,
): Prisma.InputJsonValue | Prisma.NullableJsonNullValueInput {
  if (value === undefined || value === null) {
    return Prisma.JsonNull;
  }
  return value as Prisma.InputJsonValue;
}

@Injectable()
export class GbpSyncService {
  private readonly logger = new Logger(GbpSyncService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly database: DatabaseService,
    private readonly oauthService: GoogleOAuthService,
    private readonly apiClient: GbpApiClientService,
    private readonly auditService: AuditService,
    private readonly usageService: UsageService,
    @Optional() private readonly redisService?: RedisService,
    @Optional()
    @Inject(forwardRef(() => TenantAccessPolicyService))
    private readonly accessPolicy?: TenantAccessPolicyService,
    @Optional()
    @Inject(forwardRef(() => ReviewProcessingService))
    private readonly reviewProcessingService?: ReviewProcessingService,
    @Optional()
    @Inject(forwardRef(() => EmergencyStopService))
    private readonly emergencyStopService?: EmergencyStopService,
    @Optional()
    @Inject(forwardRef(() => ReplyPublishingService))
    private readonly replyPublishingService?: ReplyPublishingService,
  ) {}

  private async acquireSyncLock(
    lockKey: string,
    ttlSeconds = 45,
    conflictMessage = 'A sync operation for this Google resource is already in progress. Please wait for it to complete.',
    required = false,
  ): Promise<() => Promise<void>> {
    const client = this.redisService?.getClient();
    if (!client) {
      if (required) {
        throw new ConflictException(
          'Distributed GBP synchronization lock is unavailable',
        );
      }
      return async () => undefined;
    }

    const token = randomUUID();
    const acquired = await client.set(lockKey, token, 'EX', ttlSeconds, 'NX');
    if (acquired !== 'OK') {
      throw new ConflictException(conflictMessage);
    }

    return async () => {
      try {
        await client.eval(RELEASE_LOCK_LUA, 1, lockKey, token);
      } catch (releaseErr) {
        const msg =
          releaseErr instanceof Error ? releaseErr.message : 'Unknown error';
        this.logger.warn(`Failed to release sync lock ${lockKey}: ${msg}`);
      }
    };
  }

  private async handleGoogleSyncError(
    error: unknown,
    context: {
      operation: string;
      organizationId: string;
      connectionId?: string;
      googleAccountId?: string;
      locationId?: string;
      isBackgroundJob?: boolean;
    },
  ): Promise<never> {
    const parsed = parseGoogleApiError(error);
    const sanitized = sanitizeGoogleErrorForLog(error, {
      operation: context.operation,
      organizationId: context.organizationId,
      connectionId: context.connectionId,
      googleAccountId: context.googleAccountId,
      locationId: context.locationId,
    });
    this.logger.warn(
      `Google Business Profile API error [${parsed.category}]: ${JSON.stringify(sanitized)}`,
    );

    const exception = toNestGoogleException(error, {
      isBackgroundJob: context.isBackgroundJob,
    });

    if (context.connectionId) {
      if (parsed.isAuthRevoked) {
        await this.oauthService.markReauthRequired(
          context.connectionId,
          exception.message,
        );
      } else {
        await this.prisma.googleConnection
          .update?.({
            where: { id: context.connectionId },
            data: { lastError: exception.message },
            select: { id: true },
          })
          .catch(() => undefined);
      }
    }

    throw exception;
  }

  async syncAccountsForConnection(
    organizationId: string,
    connectionId: string,
    options?: GbpSyncExecutionOptions,
  ) {
    const connection = await this.prisma.googleConnection.findFirst({
      where: { id: connectionId, organizationId },
      select: { id: true, googleEmail: true, agencyClientId: true },
    });

    if (!connection) {
      throw new NotFoundException('Google connection not found');
    }

    const releaseLock = await this.acquireSyncLock(
      `gbp:sync-lock:accounts:${organizationId}:${connectionId}`,
      900,
      'An account sync for this Google connection is already in progress. Please wait for it to finish.',
      options?.isBackgroundJob,
    );

    try {
      const auth = await this.oauthService.getAuthorizedClient(
        organizationId,
        connectionId,
      );

      let remoteAccounts: Awaited<
        ReturnType<GbpApiClientService['listAccounts']>
      >;
      try {
        remoteAccounts = await this.apiClient.listAccounts(auth);
      } catch (error) {
        throw await this.handleGoogleSyncError(error, {
          operation: 'accounts.list',
          organizationId,
          connectionId,
          isBackgroundJob: options?.isBackgroundJob,
        });
      }

      const now = new Date();
      const syncedAccounts = [];

      for (const remote of remoteAccounts) {
        if (!remote.name) continue;
        const account = await this.prisma.googleAccount.upsert({
          where: {
            organizationId_accountResourceName: {
              organizationId,
              accountResourceName: remote.name,
            },
          },
          create: {
            organizationId,
            googleConnectionId: connection.id,
            agencyClientId: connection.agencyClientId ?? null,
            accountResourceName: remote.name,
            accountName: remote.accountName ?? null,
            accountNumber: remote.accountNumber ?? null,
            accountType: remote.type ?? null,
            role: remote.role ?? null,
            permissionLevel: remote.permissionLevel ?? null,
            verificationState: remote.verificationState ?? null,
            vettedState: remote.vettedState ?? null,
            googleEmail: connection.googleEmail,
            metadata: (remote.organizationInfo ??
              Prisma.JsonNull) as Prisma.InputJsonValue,
            status: GoogleConnectionStatus.ACTIVE,
            lastUsedAt: now,
            lastSyncedAt: now,
          },
          update: {
            googleConnectionId: connection.id,
            ...(connection.agencyClientId !== undefined
              ? { agencyClientId: connection.agencyClientId }
              : {}),
            accountName: remote.accountName ?? null,
            accountNumber: remote.accountNumber ?? null,
            accountType: remote.type ?? null,
            role: remote.role ?? null,
            permissionLevel: remote.permissionLevel ?? null,
            verificationState: remote.verificationState ?? null,
            vettedState: remote.vettedState ?? null,
            googleEmail: connection.googleEmail ?? undefined,
            metadata: (remote.organizationInfo ??
              Prisma.JsonNull) as Prisma.InputJsonValue,
            status: GoogleConnectionStatus.ACTIVE,
            lastUsedAt: now,
            lastSyncedAt: now,
            lastSyncError: null,
          },
        });
        syncedAccounts.push(account);
      }

      await this.prisma.googleConnection
        .update?.({
          where: { id: connection.id },
          data: { lastError: null },
          select: { id: true },
        })
        .catch(() => undefined);

      await this.auditService
        .record({
          actorType: options?.actorUserId
            ? AuditActorType.USER
            : AuditActorType.SYSTEM,
          userId: options?.actorUserId ?? null,
          organizationId,
          action: 'GOOGLE_CONNECTION_ACCOUNTS_SYNCED',
          resourceType: 'GoogleConnection',
          resourceId: connection.id,
          metadata: {
            accountsFound: syncedAccounts.length,
            agencyClientId: connection.agencyClientId,
          },
        })
        .catch(() => undefined);

      return syncedAccounts;
    } finally {
      await releaseLock();
    }
  }

  async syncConnectionFull(
    organizationId: string,
    connectionId: string,
    options?: GbpSyncExecutionOptions,
  ) {
    const accounts = await this.syncAccountsForConnection(
      organizationId,
      connectionId,
      options,
    );

    const locResult = await this.syncLocationsForOrganization(
      organizationId,
      undefined,
      {
        ...options,
        googleConnectionId: connectionId,
      },
    );

    await this.prisma.googleConnection
      .update?.({
        where: { id: connectionId },
        data: { lastError: null },
        select: { id: true },
      })
      .catch(() => undefined);

    await this.auditService
      .record({
        actorType: options?.actorUserId
          ? AuditActorType.USER
          : AuditActorType.SYSTEM,
        userId: options?.actorUserId ?? null,
        organizationId,
        action: 'GOOGLE_CONNECTION_SYNCED',
        resourceType: 'GoogleConnection',
        resourceId: connectionId,
        metadata: {
          accountsSynced: accounts.length,
          locationsSynced: locResult.locationsSynced,
          warningsCount: locResult.warnings.length,
        },
      })
      .catch(() => undefined);

    return {
      connectionId,
      accountsSynced: accounts.length,
      locationsSynced: locResult.locationsSynced,
      warnings: locResult.warnings,
    };
  }

  async syncClientConnections(
    organizationId: string,
    agencyClientId: string,
    options?: GbpSyncExecutionOptions,
  ) {
    const connections = await this.prisma.googleConnection.findMany({
      where: {
        organizationId,
        agencyClientId,
        status: GoogleConnectionStatus.ACTIVE,
      },
      select: { id: true, googleEmail: true },
      orderBy: { connectedAt: 'asc' },
    });

    if (connections.length === 0) {
      return {
        agencyClientId,
        connectionsProcessed: 0,
        accountsSynced: 0,
        locationsSynced: 0,
        results: [] as Array<{
          connectionId: string;
          googleEmail: string | null;
          status: 'ok' | 'failed';
          accountsSynced: number;
          locationsSynced: number;
          error?: string;
        }>,
        warnings: [] as string[],
      };
    }

    let totalAccounts = 0;
    let totalLocations = 0;
    const warnings: string[] = [];
    const results: Array<{
      connectionId: string;
      googleEmail: string | null;
      status: 'ok' | 'failed';
      accountsSynced: number;
      locationsSynced: number;
      error?: string;
    }> = [];

    for (const conn of connections) {
      try {
        const res = await this.syncConnectionFull(organizationId, conn.id, {
          ...options,
          agencyClientId,
        });
        totalAccounts += res.accountsSynced;
        totalLocations += res.locationsSynced;
        warnings.push(...res.warnings);
        results.push({
          connectionId: conn.id,
          googleEmail: conn.googleEmail,
          status: 'ok',
          accountsSynced: res.accountsSynced,
          locationsSynced: res.locationsSynced,
        });
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : 'Google connection sync failed';
        warnings.push(`${conn.googleEmail ?? conn.id}: ${msg}`);
        results.push({
          connectionId: conn.id,
          googleEmail: conn.googleEmail,
          status: 'failed',
          accountsSynced: 0,
          locationsSynced: 0,
          error: msg,
        });
      }
    }

    await this.auditService
      .record({
        actorType: options?.actorUserId
          ? AuditActorType.USER
          : AuditActorType.SYSTEM,
        userId: options?.actorUserId ?? null,
        organizationId,
        action: 'AGENCY_CLIENT_GBP_SYNCED',
        resourceType: 'AgencyClient',
        resourceId: agencyClientId,
        metadata: {
          connectionsProcessed: connections.length,
          accountsSynced: totalAccounts,
          locationsSynced: totalLocations,
          failuresCount: results.filter((r) => r.status === 'failed').length,
        },
      })
      .catch(() => undefined);

    return {
      agencyClientId,
      connectionsProcessed: connections.length,
      accountsSynced: totalAccounts,
      locationsSynced: totalLocations,
      results,
      warnings,
    };
  }

  async syncLocationsForOrganization(
    organizationId: string,
    googleAccountId?: string,
    options?: GbpSyncExecutionOptions,
  ) {
    const accounts = await this.prisma.googleAccount.findMany({
      where: {
        organizationId,
        status: GoogleConnectionStatus.ACTIVE,
        googleConnection: { status: GoogleConnectionStatus.ACTIVE },
        ...(googleAccountId ? { id: googleAccountId } : {}),
        ...(options?.googleConnectionId
          ? { googleConnectionId: options.googleConnectionId }
          : {}),
        ...(options?.agencyClientId
          ? { agencyClientId: options.agencyClientId }
          : {}),
        ...(options?.allowedClientIds !== undefined &&
        options?.allowedClientIds !== null
          ? { agencyClientId: { in: options.allowedClientIds } }
          : {}),
      },
    });

    if (accounts.length === 0) {
      return {
        accountsSynced: 0,
        locationsSynced: 0,
        warnings: [] as string[],
      };
    }

    let locationsSynced = 0;
    const warnings: string[] = [];

    for (const account of accounts) {
      if (!account.googleConnectionId) {
        warnings.push(
          `Account ${account.accountResourceName} has no active OAuth connection`,
        );
        continue;
      }

      const releaseLock = await this.acquireSyncLock(
        `gbp:sync-lock:locations:${organizationId}:${account.id}`,
        900,
        'A location profile sync for this Google account is already in progress.',
        options?.isBackgroundJob,
      );

      try {
        const auth = await this.oauthService.getAuthorizedClient(
          organizationId,
          account.googleConnectionId,
        );
        const remoteLocations = await this.apiClient.listLocations(
          auth,
          account.accountResourceName,
        );

        for (const loc of remoteLocations) {
          if (!loc.name) continue;
          const googleLocationId = extractLocationId(loc.name);

          const existing = await this.prisma.location.findUnique({
            where: {
              googleAccountId_googleLocationId: {
                googleAccountId: account.id,
                googleLocationId,
              },
            },
            select: { id: true },
          });

          if (!existing) {
            await this.usageService.checkQuota(
              organizationId,
              UsageMetricType.MANAGED_LOCATIONS,
              1,
            );
            if (account.agencyClientId) {
              await this.usageService.checkQuota(
                organizationId,
                UsageMetricType.LOCATIONS_PER_CLIENT,
                1,
                { agencyClientId: account.agencyClientId },
              );
            }
          }

          let attributesPayload: Prisma.InputJsonValue | undefined;
          try {
            const attrRes = await this.apiClient.getLocationAttributes(
              auth,
              loc.name,
            );
            attributesPayload =
              (attrRes.attributes as unknown as Prisma.InputJsonValue) ??
              undefined;
          } catch (attrErr) {
            const parsedAttr = parseGoogleApiError(attrErr);
            warnings.push(
              `Attributes unavailable for ${loc.name}: ${parsedAttr.message}`,
            );
          }

          const now = new Date();
          const retentionExpiresAt = computeRetentionExpiry(now);
          await this.prisma.location.upsert({
            where: {
              googleAccountId_googleLocationId: {
                googleAccountId: account.id,
                googleLocationId,
              },
            },
            create: {
              organizationId,
              googleAccountId: account.id,
              agencyClientId: account.agencyClientId ?? null,
              googleLocationId,
              googleResourceName: loc.name,
              name: loc.title ?? googleLocationId,
              storeCode: loc.storeCode ?? null,
              languageCode: loc.languageCode ?? null,
              description: loc.profile?.description ?? null,
              address: formatPostalAddress(loc.storefrontAddress),
              phoneNumber: loc.phoneNumbers?.primaryPhone ?? null,
              additionalPhones: loc.phoneNumbers?.additionalPhones ?? [],
              websiteUri: loc.websiteUri ?? null,
              primaryCategory: loc.categories?.primaryCategory?.displayName ?? null,
              additionalCategories: toPrismaJson(
                loc.categories?.additionalCategories,
              ),
              storefrontAddress: toPrismaJson(loc.storefrontAddress),
              regularHours: toPrismaJson(loc.regularHours),
              specialHours: toPrismaJson(loc.specialHours),
              ...(attributesPayload !== undefined
                ? { attributes: attributesPayload }
                : {}),
              openInfo: toPrismaJson(loc.openInfo),
              metadata: toPrismaJson(loc.metadata),
              serviceArea: toPrismaJson(loc.serviceArea),
              latitude: loc.latlng?.latitude ?? null,
              longitude: loc.latlng?.longitude ?? null,
              isActive: true,
              lastProfileSyncAt: now,
              contentCachedAt: now,
              retentionExpiresAt,
            },
            update: {
              ...(account.agencyClientId !== undefined &&
              account.agencyClientId !== null
                ? { agencyClientId: account.agencyClientId }
                : {}),
              name: loc.title ?? googleLocationId,
              storeCode: loc.storeCode ?? null,
              languageCode: loc.languageCode ?? null,
              description: loc.profile?.description ?? null,
              address: formatPostalAddress(loc.storefrontAddress),
              phoneNumber: loc.phoneNumbers?.primaryPhone ?? null,
              additionalPhones: loc.phoneNumbers?.additionalPhones ?? [],
              websiteUri: loc.websiteUri ?? null,
              primaryCategory: loc.categories?.primaryCategory?.displayName ?? null,
              additionalCategories: toPrismaJson(
                loc.categories?.additionalCategories,
              ),
              storefrontAddress: toPrismaJson(loc.storefrontAddress),
              regularHours: toPrismaJson(loc.regularHours),
              specialHours: toPrismaJson(loc.specialHours),
              ...(attributesPayload !== undefined
                ? { attributes: attributesPayload }
                : {}),
              openInfo: toPrismaJson(loc.openInfo),
              metadata: toPrismaJson(loc.metadata),
              serviceArea: toPrismaJson(loc.serviceArea),
              latitude: loc.latlng?.latitude ?? null,
              longitude: loc.latlng?.longitude ?? null,
              lastProfileSyncAt: now,
              contentCachedAt: now,
              retentionExpiresAt,
              lastSyncError: null,
            },
          });

          if (!existing) {
            await this.usageService.incrementUsage(
              organizationId,
              UsageMetricType.MANAGED_LOCATIONS,
              1,
            );
          }

          locationsSynced++;
        }

        const syncedAt = new Date();
        await this.prisma.googleAccount.update({
          where: { id: account.id },
          data: { lastSyncedAt: syncedAt, lastSyncError: null },
        });
        await this.prisma.googleConnection
          .update?.({
            where: { id: account.googleConnectionId },
            data: { lastError: null },
            select: { id: true },
          })
          .catch(() => undefined);
      } catch (error) {
        if (error instanceof QuotaExceededException) {
          await this.prisma.googleAccount
            .update({
              where: { id: account.id },
              data: { lastSyncError: error.message },
            })
            .catch(() => undefined);
          throw error;
        }
        const parsed = parseGoogleApiError(error);
        const sanitized = sanitizeGoogleErrorForLog(error, {
          operation: 'accounts.locations.list',
          organizationId,
          connectionId: account.googleConnectionId,
          googleAccountId: account.id,
        });
        this.logger.warn(
          `Location sync failed [${parsed.category}] for account ${account.id}: ${JSON.stringify(sanitized)}`,
        );
        await this.prisma.googleAccount.update({
          where: { id: account.id },
          data: { lastSyncError: parsed.message },
        });
        warnings.push(
          `Account ${account.accountName ?? account.accountResourceName}: ${parsed.message}`,
        );
        if (accounts.length === 1) {
          throw await this.handleGoogleSyncError(error, {
            operation: 'accounts.locations.list',
            organizationId,
            connectionId: account.googleConnectionId,
            googleAccountId: account.id,
            isBackgroundJob: options?.isBackgroundJob,
          });
        }
      } finally {
        await releaseLock();
      }
    }

    return {
      accountsSynced: accounts.length,
      locationsSynced,
      warnings,
    };
  }

  async syncLocationReviews(
    organizationId: string,
    locationId: string,
    options?: GbpSyncExecutionOptions,
  ) {
    const location = await this.prisma.location.findFirst({
      where: { id: locationId, organizationId, isActive: true },
      include: {
        googleAccount: true,
      },
    });

    if (!location) {
      throw new NotFoundException('Location not found in this organization');
    }

    if (!location.googleAccount.googleConnectionId) {
      throw new BadRequestException(
        'Location Google account does not have an active OAuth connection',
      );
    }

    const auth = await this.oauthService.getAuthorizedClient(
      organizationId,
      location.googleAccount.googleConnectionId,
    );
    const releaseLock = await this.acquireSyncLock(
      `gbp:sync-lock:reviews:${organizationId}:${location.id}`,
      900,
      'A review sync for this Google location is already in progress.',
      options?.isBackgroundJob,
    );

    let pageToken: string | undefined;
    const seenPageTokens = new Set<string>();
    const seenReviewIds = new Set<string>();
    let totalFetched = 0;
    let newlyInserted = 0;
    let latestAverageRating: number | null = null;
    let latestTotalCount: number | null = null;
    let remoteDeleted = 0;
    let remoteRepliesRemoved = 0;
    const remoteReviews = new Map<
      string,
      Awaited<ReturnType<GbpApiClientService['getReview']>>
    >();

    try {
      const localReviews = await this.prisma.review.findMany({
        where: {
          organizationId,
          locationId: location.id,
          remoteDeletedAt: null,
        },
        select: {
          id: true,
          googleReviewId: true,
          publishedReply: true,
          status: true,
        },
      });

      do {
        if (pageToken) {
          if (seenPageTokens.has(pageToken)) {
            throw new Error('Repeated Google review pagination token');
          }
          seenPageTokens.add(pageToken);
        }

        const page = await this.apiClient.listReviews(
          auth,
          location.googleAccount.accountResourceName,
          location.googleLocationId,
          pageToken,
        );

        if (typeof page.averageRating === 'number') {
          latestAverageRating = page.averageRating;
        }
        if (typeof page.totalReviewCount === 'number') {
          latestTotalCount = page.totalReviewCount;
        }

        for (const rev of page.reviews ?? []) {
          const googleReviewId =
            rev.reviewId ?? (rev.name ? extractLocationId(rev.name) : null);
          if (!googleReviewId) {
            throw new Error('Google returned a review without an identifier');
          }

          remoteReviews.set(googleReviewId, rev);
          if (seenReviewIds.has(googleReviewId)) continue;
          seenReviewIds.add(googleReviewId);

          const starRating = STAR_RATING_MAP[rev.starRating ?? ''] ?? 0;
          const replyComment = rev.reviewReply?.comment ?? null;
          const replyUpdatedAt = rev.reviewReply?.updateTime
            ? new Date(rev.reviewReply.updateTime)
            : null;
          const googleCreatedAt = rev.createTime
            ? new Date(rev.createTime)
            : null;
          const googleUpdatedAt = rev.updateTime
            ? new Date(rev.updateTime)
            : null;

          const existing = await this.prisma.review.findUnique({
            where: {
              locationId_googleReviewId: {
                locationId: location.id,
                googleReviewId,
              },
            },
            select: {
              id: true,
              status: true,
              starRating: true,
              comment: true,
              publishedReply: true,
              googleUpdatedAt: true,
              reviewRevision: true,
            },
          });

          if (!existing) {
            const cachedAt = new Date();
            await this.prisma.$transaction(async (tx) => {
              const createdReview = await tx.review.create({
                data: {
                  organizationId,
                  locationId: location.id,
                  googleReviewId,
                  googleReviewName: rev.name ?? null,
                  reviewerName: rev.reviewer?.displayName ?? null,
                  reviewerPhotoUrl: rev.reviewer?.profilePhotoUrl ?? null,
                  isAnonymous: Boolean(rev.reviewer?.isAnonymous),
                  starRating,
                  comment: rev.comment ?? null,
                  sentiment: deriveSentimentFromRating(starRating),
                  publishedReply: replyComment,
                  publishedReplyUpdatedAt: replyUpdatedAt,
                  publishedAt: replyUpdatedAt,
                  status: replyComment
                    ? ReviewStatus.PUBLISHED
                    : ReviewStatus.NEW,
                  reviewRevision: 1,
                  googleCreatedAt,
                  googleUpdatedAt,
                  contentCachedAt: cachedAt,
                  retentionExpiresAt: computeRetentionExpiry(cachedAt),
                },
              });

              await tx.reviewAudit.create({
                data: {
                  reviewId: createdReview.id,
                  action: ReviewAuditAction.REVIEW_INGESTED,
                  toStatus: createdReview.status,
                  details: {
                    trigger: 'NEW_REVIEW',
                    reviewRevision: 1,
                    hasExistingReply: Boolean(replyComment),
                  },
                },
              });

              if (!replyComment) {
                await tx.outboxEvent.create({
                  data: {
                    reviewId: createdReview.id,
                    eventType: REVIEW_PROCESSING_OUTBOX_EVENT,
                    status: OutboxStatus.PENDING,
                    payload: {
                      organizationId,
                      locationId: location.id,
                      reviewId: createdReview.id,
                      reviewRevision: 1,
                      trigger: 'NEW_REVIEW',
                    },
                  },
                });
              }
            });
            newlyInserted++;
          } else {
            const cachedAt = new Date();
            const hasExistingPublishedReply = Boolean(
              replyComment ||
                existing.publishedReply !== null ||
                existing.status === ReviewStatus.PUBLISHED,
            );
            const meaningfulUpdate =
              existing.starRating !== starRating ||
              (existing.comment ?? null) !== (rev.comment ?? null) ||
              (existing.googleUpdatedAt?.getTime() ?? null) !==
                (googleUpdatedAt?.getTime() ?? null);
            const shouldQueueUpdate =
              meaningfulUpdate && !hasExistingPublishedReply;
            const nextRevision = shouldQueueUpdate
              ? existing.reviewRevision + 1
              : existing.reviewRevision;

            await this.prisma.$transaction(async (tx) => {
              await tx.review.update({
                where: { id: existing.id },
                data: {
                  organizationId,
                  googleReviewName: rev.name ?? undefined,
                  reviewerName: rev.reviewer?.displayName ?? null,
                  reviewerPhotoUrl: rev.reviewer?.profilePhotoUrl ?? null,
                  isAnonymous: Boolean(rev.reviewer?.isAnonymous),
                  starRating,
                  comment: rev.comment ?? null,
                  sentiment: deriveSentimentFromRating(starRating),
                  ...(replyComment
                    ? {
                        publishedReply: replyComment,
                        publishedReplyUpdatedAt: replyUpdatedAt,
                        status: ReviewStatus.PUBLISHED,
                        publishedAt: replyUpdatedAt ?? new Date(),
                      }
                    : {}),
                  ...(shouldQueueUpdate
                    ? {
                        reviewRevision: nextRevision,
                        status: ReviewStatus.NEW,
                        autoPublishEligible: false,
                        autoProcessedAt: null,
                        processingReason: null,
                        approvedByUserId: null,
                        approvedByAdminId: null,
                        approvedAt: null,
                        approvedReviewRevision: null,
                        approvedDraftVersion: null,
                        approvalSource: null,
                        finalReply: null,
                        automationVersion: { increment: 1 },
                      }
                    : {}),
                  googleCreatedAt,
                  googleUpdatedAt,
                  contentCachedAt: cachedAt,
                  retentionExpiresAt: computeRetentionExpiry(cachedAt),
                },
              });

              if (shouldQueueUpdate) {
                await tx.reviewAudit.create({
                  data: {
                    reviewId: existing.id,
                    action: ReviewAuditAction.REVIEW_INGESTED,
                    fromStatus: existing.status,
                    toStatus: ReviewStatus.NEW,
                    details: {
                      trigger: 'REVIEW_UPDATED',
                      reviewRevision: nextRevision,
                    },
                  },
                });
                await tx.outboxEvent.create({
                  data: {
                    reviewId: existing.id,
                    eventType: REVIEW_PROCESSING_OUTBOX_EVENT,
                    status: OutboxStatus.PENDING,
                    payload: {
                      organizationId,
                      locationId: location.id,
                      reviewId: existing.id,
                      reviewRevision: nextRevision,
                      trigger: 'REVIEW_UPDATED',
                    },
                  },
                });
              }
            });
          }

          totalFetched++;
        }

        pageToken = page.nextPageToken ?? undefined;
      } while (pageToken);

      for (const localReview of localReviews) {
        const googleReviewId = localReview.googleReviewId;
        if (!googleReviewId) continue;

        const listedReview = remoteReviews.get(googleReviewId);
        const hadPublishedReply =
          localReview.publishedReply !== null ||
          localReview.status === ReviewStatus.PUBLISHED;
        if (listedReview?.reviewReply?.comment?.trim() || (!hadPublishedReply && listedReview)) {
          continue;
        }

        if (!this.replyPublishingService) {
          throw new Error(
            'Reply publishing reconciliation is unavailable; refusing to mutate review state',
          );
        }

        const result =
          await this.replyPublishingService.reconcileRemoteReviewState({
            reviewId: localReview.id,
            organizationId,
            locationId: location.id,
            verifyRemote: async () => {
              try {
                const verified = await this.apiClient.getReview(
                  auth,
                  location.googleAccount.accountResourceName,
                  location.googleLocationId,
                  googleReviewId,
                );
                return {
                  exists: true,
                  hasReply: Boolean(verified.reviewReply?.comment?.trim()),
                };
              } catch (error) {
                if (parseGoogleApiError(error).statusCode === 404) {
                  return { exists: false, hasReply: false };
                }
                throw error;
              }
            },
          });

        if (result === 'REMOTE_DELETED') remoteDeleted++;
        if (result === 'REMOTE_REPLY_REMOVED') remoteRepliesRemoved++;
      }

      const now = new Date();
      await this.prisma.$transaction([
        this.prisma.location.update({
          where: { id: location.id },
          data: {
            lastReviewSyncAt: now,
            lastSyncError: null,
            ...(latestAverageRating !== null
              ? { averageRating: latestAverageRating }
              : {}),
            ...(latestTotalCount !== null
              ? { totalReviewCount: latestTotalCount }
              : {}),
          },
        }),
        this.prisma.syncCheckpoint.upsert({
          where: {
            locationId_syncType: {
              locationId: location.id,
              syncType: 'REVIEWS',
            },
          },
          create: {
            locationId: location.id,
            syncType: 'REVIEWS',
            lastSyncedAt: now,
          },
          update: {
            lastSyncedAt: now,
          },
        }),
      ]);

      if (newlyInserted > 0) {
        await this.usageService.incrementUsage(
          organizationId,
          UsageMetricType.REVIEWS_PROCESSED,
          newlyInserted,
        );
      }

      if (this.reviewProcessingService) {
        await this.reviewProcessingService
          .dispatchPendingOutboxEvents(organizationId, location.id)
          .catch((err) => {
            this.logger.warn(
              `Failed to dispatch review processing outbox events for location ${location.id}: ${
                err instanceof Error ? err.message : 'unknown'
              }`,
            );
          });
      }

      await invalidateAnalyticsCache(this.redisService);

      return {
        locationId: location.id,
        totalFetched,
        newlyInserted,
        remoteDeleted,
        remoteRepliesRemoved,
        averageRating: latestAverageRating,
        totalReviewCount: latestTotalCount,
      };
    } catch (error) {
      const parsed = parseGoogleApiError(error);
      await this.prisma.location.update({
        where: { id: location.id },
        data: { lastSyncError: parsed.message },
      });
      throw await this.handleGoogleSyncError(error, {
        operation: 'reviews.list',
        organizationId,
        connectionId: location.googleAccount.googleConnectionId ?? undefined,
        locationId: location.id,
        isBackgroundJob: options?.isBackgroundJob,
      });
    } finally {
      await releaseLock();
    }
  }

  async syncLocationMedia(
    organizationId: string,
    locationId: string,
    options?: GbpSyncExecutionOptions,
  ) {
    const location = await this.prisma.location.findFirst({
      where: { id: locationId, organizationId, isActive: true },
      include: { googleAccount: true },
    });

    if (!location || !location.googleAccount.googleConnectionId) {
      throw new NotFoundException(
        'Location or active Google connection not found',
      );
    }

    const auth = await this.oauthService.getAuthorizedClient(
      organizationId,
      location.googleAccount.googleConnectionId,
    );
    const releaseLock = await this.acquireSyncLock(
      `gbp:sync-lock:media:${organizationId}:${location.id}`,
      900,
      'A media sync for this Google location is already in progress.',
      options?.isBackgroundJob,
    );

    try {
      const syncStartedAt = new Date();
      const mediaItems = await this.apiClient.listMedia(
        auth,
        location.googleAccount.accountResourceName,
        location.googleLocationId,
      );

      let synced = 0;
      const now = new Date();
      const retentionExpiresAt = computeRetentionExpiry(now);
      for (const item of mediaItems) {
        if (!item.name) continue;
        await this.prisma.businessMedia.upsert({
          where: {
            locationId_googleMediaName: {
              locationId: location.id,
              googleMediaName: item.name,
            },
          },
          create: {
            organizationId,
            locationId: location.id,
            googleMediaName: item.name,
            mediaFormat: item.mediaFormat ?? 'PHOTO',
            category: item.locationAssociation?.category ?? null,
            googleUrl: item.googleUrl ?? null,
            thumbnailUrl: item.thumbnailUrl ?? null,
            description: item.description ?? null,
            widthPx: item.dimensions?.widthPixels ?? null,
            heightPx: item.dimensions?.heightPixels ?? null,
            googleCreatedAt: item.createTime ? new Date(item.createTime) : null,
            contentCachedAt: now,
            retentionExpiresAt,
          },
          update: {
            mediaFormat: item.mediaFormat ?? 'PHOTO',
            category: item.locationAssociation?.category ?? null,
            googleUrl: item.googleUrl ?? null,
            thumbnailUrl: item.thumbnailUrl ?? null,
            description: item.description ?? null,
            widthPx: item.dimensions?.widthPixels ?? null,
            heightPx: item.dimensions?.heightPixels ?? null,
            contentCachedAt: now,
            retentionExpiresAt,
          },
        });
        synced++;
      }

      let mediaReconciled = 0;

      const prefix =
        `${location.googleAccount.accountResourceName}/locations/${location.googleLocationId}/media/`;

      if (mediaItems.every((item) => item.name?.startsWith(prefix))) {
        const remoteNames = new Set(mediaItems.map((item) => item.name));

        const candidates = await this.prisma.businessMedia.findMany({
          where: {
            organizationId,
            locationId: location.id,
            googleMediaName: { startsWith: prefix },
            updatedAt: { lt: syncStartedAt },
          },
          select: {
            id: true,
            googleMediaName: true,
            updatedAt: true,
          },
          orderBy: { updatedAt: 'asc' },
        });

        const missing = candidates
          .filter((item) => !remoteNames.has(item.googleMediaName))
          .slice(0, 10);

        for (const item of missing) {
          try {
            await this.apiClient.getMediaItem(
              auth,
              item.googleMediaName,
            );
            continue;
          } catch (error: unknown) {
            const err = error as {
              response?: { status?: number };
            };

            if (err.response?.status !== 404) throw error;
          }

          const removedCount = await this.prisma.$transaction(async (tx) => {
            const removed = await tx.businessMedia.deleteMany({
              where: {
                id: item.id,
                organizationId,
                locationId: location.id,
                googleMediaName: item.googleMediaName,
                updatedAt: item.updatedAt,
              },
            });

            if (!removed.count) return 0;

            const assets = await tx.mediaAsset.findMany({
              where: {
                organizationId,
                locationId: location.id,
                metadata: {
                  path: ['googleMediaName'],
                  equals: item.googleMediaName,
                },
              },
            });

            for (const asset of assets) {
              const meta = asset.metadata;

              if (!meta || typeof meta !== 'object' ||
                  Array.isArray(meta)) {
                throw new Error('Invalid linked media metadata');
              }

              const history = Array.isArray(meta.history)
                ? meta.history
                : [];

              const updated = await tx.mediaAsset.updateMany({
                where: {
                  id: asset.id,
                  organizationId,
                  locationId: location.id,
                  metadata: { equals: meta },
                },
                data: {
                  metadata: {
                    ...meta,
                    publishStatus: 'DELETED_FROM_GOOGLE',
                    googleMediaName: null,
                    googleUrl: null,
                    thumbnailUrl: null,
                    history: [
                      ...history,
                      {
                        action: 'Remote photo deletion detected during sync',
                        googleMediaName: item.googleMediaName,
                        at: new Date().toISOString(),
                      },
                    ],
                  },
                },
              });

              if (updated.count !== 1) {
                throw new Error('Media metadata changed during reconciliation');
              }
            }

            return removed.count;
          });

          mediaReconciled += removedCount;
        }
      }

      await invalidateAnalyticsCache(this.redisService);

      return { locationId: location.id, mediaSynced: synced, mediaReconciled };
    } catch (error) {
      throw await this.handleGoogleSyncError(error, {
        operation: 'media.list',
        organizationId,
        connectionId: location.googleAccount.googleConnectionId ?? undefined,
        locationId: location.id,
        isBackgroundJob: options?.isBackgroundJob,
      });
    } finally {
      await releaseLock();
    }
  }

  async syncLocationPosts(
    organizationId: string,
    locationId: string,
    options?: GbpSyncExecutionOptions,
  ) {
    const location = await this.prisma.location.findFirst({
      where: { id: locationId, organizationId, isActive: true },
      include: { googleAccount: true },
    });

    if (!location || !location.googleAccount.googleConnectionId) {
      throw new NotFoundException(
        'Location or active Google connection not found',
      );
    }

    const auth = await this.oauthService.getAuthorizedClient(
      organizationId,
      location.googleAccount.googleConnectionId,
    );
    const releaseLock = await this.acquireSyncLock(
      `gbp:sync-lock:posts:${organizationId}:${location.id}`,
      900,
      'A posts sync for this Google location is already in progress.',
      options?.isBackgroundJob,
    );

    try {
      const syncStartedAt = new Date();
      const posts = await this.apiClient.listLocalPosts(
        auth,
        location.googleAccount.accountResourceName,
        location.googleLocationId,
      );

      let synced = 0;
      const now = new Date();
      const retentionExpiresAt = computeRetentionExpiry(now);
      for (const post of posts) {
        if (!post.name) continue;
        await this.prisma.businessPost.upsert({
          where: {
            locationId_googlePostName: {
              locationId: location.id,
              googlePostName: post.name,
            },
          },
          create: {
            organizationId,
            locationId: location.id,
            googlePostName: post.name,
            topicType: post.topicType ?? null,
            state: post.state ?? null,
            languageCode: post.languageCode ?? null,
            summary: post.summary ?? null,
            searchUrl: post.searchUrl ?? null,
            callToAction: (post.callToAction ??
              Prisma.JsonNull) as Prisma.InputJsonValue,
            media: (post.media ?? Prisma.JsonNull) as Prisma.InputJsonValue,
            googleCreatedAt: post.createTime ? new Date(post.createTime) : null,
            googleUpdatedAt: post.updateTime ? new Date(post.updateTime) : null,
            contentCachedAt: now,
            retentionExpiresAt,
          },
          update: {
            topicType: post.topicType ?? null,
            state: post.state ?? null,
            languageCode: post.languageCode ?? null,
            summary: post.summary ?? null,
            searchUrl: post.searchUrl ?? null,
            callToAction: (post.callToAction ??
              Prisma.JsonNull) as Prisma.InputJsonValue,
            media: (post.media ?? Prisma.JsonNull) as Prisma.InputJsonValue,
            googleUpdatedAt: post.updateTime ? new Date(post.updateTime) : null,
            contentCachedAt: now,
            retentionExpiresAt,
          },
        });
        synced++;
      }

      // Reconcile only previously known live Google posts.
      // Never reconcile an incomplete or malformed listing.
      let reconciled = 0;

      const prefix =
        `${location.googleAccount.accountResourceName}/locations/${location.googleLocationId}/localPosts/`;

      if (posts.every((post) => post.name?.startsWith(prefix))) {
        const remoteNames = new Set(posts.map((post) => post.name));

        const candidates = await this.prisma.businessPost.findMany({
          where: {
            organizationId,
            locationId: location.id,
            state: 'LIVE',
            demoPublished: false,
            scheduledAt: null,
            googlePostName: { startsWith: prefix },
            updatedAt: { lt: syncStartedAt },
          },
          select: {
            id: true,
            googlePostName: true,
            updatedAt: true,
          },
          orderBy: { updatedAt: 'asc' },
        });

        const missing = candidates
          .filter((post) => !remoteNames.has(post.googlePostName))
          .slice(0, 10);

        for (const post of missing) {
          try {
            await this.apiClient.getLocalPost(
              auth,
              post.googlePostName,
            );
          } catch (error: unknown) {
            const err = error as {
              response?: { status?: number };
            };

            // Only an independently confirmed HTTP 404 is accepted.
            if (err.response?.status !== 404) {
              throw error;
            }

            const result = await this.prisma.businessPost.updateMany({
              where: {
                id: post.id,
                organizationId,
                locationId: location.id,
                googlePostName: post.googlePostName,
                state: 'LIVE',
                scheduledAt: null,
                updatedAt: post.updatedAt,
              },
              data: {
                state: 'REMOTE_DELETED',
              },
            });

            reconciled += result.count;
          }
        }
      }

      await invalidateAnalyticsCache(this.redisService);

      return {
        locationId: location.id,
        postsSynced: synced,
        postsReconciled: reconciled,
      };
    } catch (error) {
      throw await this.handleGoogleSyncError(error, {
        operation: 'localPosts.list',
        organizationId,
        connectionId: location.googleAccount.googleConnectionId ?? undefined,
        locationId: location.id,
        isBackgroundJob: options?.isBackgroundJob,
      });
    } finally {
      await releaseLock();
    }
  }

  async syncLocationPerformance(
    organizationId: string,
    locationId: string,
    days = 30,
    options?: GbpSyncExecutionOptions,
  ) {
    const location = await this.prisma.location.findFirst({
      where: { id: locationId, organizationId, isActive: true },
      include: { googleAccount: true },
    });

    if (!location || !location.googleAccount.googleConnectionId) {
      throw new NotFoundException(
        'Location or active Google connection not found',
      );
    }

    const auth = await this.oauthService.getAuthorizedClient(
      organizationId,
      location.googleAccount.googleConnectionId,
    );
    const releaseLock = await this.acquireSyncLock(
      `gbp:sync-lock:performance:${organizationId}:${location.id}`,
      900,
      'A performance sync for this Google location is already in progress.',
      options?.isBackgroundJob,
    );

    const endDate = new Date();
    const startDate = new Date(
      endDate.getTime() - Math.min(90, Math.max(1, days)) * 86400 * 1000,
    );

    try {
      const response = await this.apiClient.fetchDailyPerformanceMetrics(
        auth,
        location.googleResourceName,
        startDate,
        endDate,
      );

      let rowsUpserted = 0;
      const cachedAt = new Date();
      const retentionExpiresAt = computeRetentionExpiry(cachedAt);
      const upsertPerformanceSeries = async (
        perfData: Awaited<
          ReturnType<GbpApiClientService['fetchDailyPerformanceMetrics']>
        >,
      ) => {
        for (const multi of perfData?.multiDailyMetricTimeSeries ?? []) {
          for (const series of multi.dailyMetricTimeSeries ?? []) {
            const metricName = series.dailyMetric;
            if (!metricName || !VALID_PERFORMANCE_METRICS.has(metricName)) {
              continue;
            }
            const metricType = metricName as PerformanceMetricType;

            for (const dv of series.timeSeries?.datedValues ?? []) {
              const d = dv.date;
              if (!d?.year || !d?.month || !d?.day) continue;
              const metricDate = new Date(
                Date.UTC(d.year, d.month - 1, d.day, 0, 0, 0, 0),
              );
              const value = Number(dv.value ?? 0);
              if (!Number.isSafeInteger(value) || value < 0) continue;

              await this.prisma.locationPerformance.upsert({
                where: {
                  locationId_metricType_metricDate: {
                    locationId: location.id,
                    metricType,
                    metricDate,
                  },
                },
                create: {
                  organizationId,
                  locationId: location.id,
                  metricType,
                  metricDate,
                  value,
                  contentCachedAt: cachedAt,
                  retentionExpiresAt,
                },
                update: {
                  value,
                  contentCachedAt: cachedAt,
                  retentionExpiresAt,
                },
              });
              rowsUpserted++;
            }
          }
        }
      };

      await upsertPerformanceSeries(response);

      if (typeof this.apiClient.fetchOptionalDailyPerformanceMetrics === 'function') {
        try {
          const optionalResponse =
            await this.apiClient.fetchOptionalDailyPerformanceMetrics(
              auth,
              location.googleResourceName,
              startDate,
              endDate,
              ['BUSINESS_BOOKINGS'],
            );
          await upsertPerformanceSeries(optionalResponse);
        } catch (optionalErr) {
          const parsed = parseGoogleApiError(optionalErr);
          if (parsed.statusCode !== 400 && parsed.statusCode !== 404) {
            throw optionalErr;
          }
          this.logger.debug(
            `Optional BUSINESS_BOOKINGS metric unavailable for ${location.googleResourceName}: ${
              optionalErr instanceof Error ? optionalErr.message : 'unsupported'
            }`,
          );
        }
      }

      if (typeof this.apiClient.fetchMonthlySearchKeywords === 'function') {
        try {
          const nowDate = new Date();
          const targetMonths = [0, 1, 2].map((offset) => {
            const dt = new Date(
              Date.UTC(nowDate.getUTCFullYear(), nowDate.getUTCMonth() - offset, 1),
            );
            return {
              year: dt.getUTCFullYear(),
              month: dt.getUTCMonth() + 1,
              monthYear: `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`,
            };
          });
          for (const m of targetMonths) {
            const kws = await this.apiClient.fetchMonthlySearchKeywords(
              auth,
              location.googleResourceName,
              { year: m.year, month: m.month },
              { year: m.year, month: m.month },
            );
            for (const kw of kws) {
              await this.prisma.locationSearchKeyword.upsert({
                where: {
                  locationId_monthYear_searchKeyword: {
                    locationId: location.id,
                    monthYear: m.monthYear,
                    searchKeyword: kw.searchKeyword,
                  },
                },
                create: {
                  organizationId,
                  locationId: location.id,
                  monthYear: m.monthYear,
                  searchKeyword: kw.searchKeyword,
                  impressions: kw.impressions,
                  isThresholded: kw.isThresholded,
                  syncedAt: cachedAt,
                },
                update: {
                  impressions: kw.impressions,
                  isThresholded: kw.isThresholded,
                  syncedAt: cachedAt,
                },
              });
            }
          }
        } catch (kwErr) {
          const parsedKw = parseGoogleApiError(kwErr);
          if (parsedKw.statusCode !== 400 && parsedKw.statusCode !== 403 && parsedKw.statusCode !== 404) {
            throw kwErr;
          }
          this.logger.debug(
            `Search keywords breakdown unavailable for ${location.googleResourceName}: ${
              kwErr instanceof Error ? kwErr.message : 'unsupported'
            }`,
          );
        }
      }

      await invalidateAnalyticsCache(this.redisService);

      return { locationId: location.id, rowsUpserted };
    } catch (error) {
      throw await this.handleGoogleSyncError(error, {
        operation: 'locations.fetchMultiDailyMetricsTimeSeries',
        organizationId,
        connectionId: location.googleAccount.googleConnectionId ?? undefined,
        locationId: location.id,
        isBackgroundJob: options?.isBackgroundJob,
      });
    } finally {
      await releaseLock();
    }
  }

  async publishReviewReply(
    organizationId: string,
    locationId: string,
    reviewId: string,
    comment: string,
    actorUserId: string,
    meta?: {
      ipAddress?: string;
      userAgent?: string;
      consentConfirmed?: boolean;
      orgContext?: OrganizationContext;
    },
  ) {
    if (meta?.consentConfirmed !== true) {
      throw new BadRequestException(
        'Explicit user consent is required before publishing a review reply to Google Business Profile',
      );
    }

    if (meta?.orgContext && this.accessPolicy) {
      await this.accessPolicy.assertLocationPermission(
        meta.orgContext,
        actorUserId,
        locationId,
        'canPublishReply',
      );
    }

    if (this.emergencyStopService) {
      await this.emergencyStopService.assertNotStopped();
    }

    if (this.replyPublishingService) {
      const liveStatus =
        await this.replyPublishingService.getLivePublishingStatus();
      if (!liveStatus.effectiveEnabled) {
        throw new ForbiddenException(
          liveStatus.reason ??
            'Live Google Business Profile reply publishing is disabled',
        );
      }
    }

    const trimmedComment = comment.trim();
    if (!trimmedComment) {
      throw new BadRequestException('Reply comment cannot be empty');
    }

    const review = await this.prisma.review.findFirst({
      where: {
        id: reviewId,
        locationId,
        location: { organizationId },
      },
      include: {
        location: {
          include: {
            googleAccount: true,
          },
        },
      },
    });

    if (!review) {
      throw new NotFoundException(
        'Review not found for this organization and location',
      );
    }

    if (review.status === ReviewStatus.PUBLISH_QUEUED) {
      throw new ConflictException(
        'A reply publish operation is already in progress for this review',
      );
    }

    if (
      review.status === ReviewStatus.PUBLISHED &&
      review.publishedReply === trimmedComment
    ) {
      throw new ConflictException(
        'This exact reply is already published on Google',
      );
    }

    if (!review.location.googleAccount.googleConnectionId) {
      throw new BadRequestException(
        'No active Google connection associated with this location',
      );
    }

    if (
      this.replyPublishingService &&
      meta?.orgContext &&
      review.status === ReviewStatus.APPROVED &&
      (review.finalReply ?? '').trim() === trimmedComment
    ) {
      return this.replyPublishingService.requestPublish(
        {
          kind: 'USER',
          userId: actorUserId,
          organizationId,
          orgContext: meta.orgContext,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        review.id,
        {
          confirmed: true,
          expectedReviewRevision: review.reviewRevision,
          expectedDraftVersion: review.draftVersion,
          expectedAutomationVersion: review.automationVersion,
        },
      );
    }

    throw new ForbiddenException(
      'Direct unqueued Google reply publishing is disabled. Approve the reply in the Approval Queue and publish via the Reply Publishing workflow.',
    );
  }

  // ============================================================================
  // Organization-Scoped Read Queries (PostgreSQL Cached Data for Frontend)
  // ============================================================================

  private async resolveAllowedScope(
    organizationId: string,
    accessScope?: { org: OrganizationContext; userId: string },
  ) {
    if (!accessScope || !this.accessPolicy) {
      return {
        unrestricted: true,
        allowedLocationIds: null as string[] | null,
        allowedClientIds: null as string[] | null,
      };
    }
    return this.accessPolicy.resolveLocationAccessScope(
      { ...accessScope.org, organizationId },
      accessScope.userId,
    );
  }

  async getAccountScope(
    organizationId: string,
    googleAccountId: string,
  ): Promise<{
    id: string;
    agencyClientId: string | null;
    googleConnectionId: string | null;
  }> {
    const account = await this.prisma.googleAccount.findFirst({
      where: { id: googleAccountId, organizationId },
      select: { id: true, agencyClientId: true, googleConnectionId: true },
    });
    if (!account) {
      throw new NotFoundException('Google account not found in this organization');
    }
    return account;
  }

  async listAccounts(
    organizationId: string,
    accessScope?: { org: OrganizationContext; userId: string },
  ) {
    const scope = await this.resolveAllowedScope(organizationId, accessScope);
    return this.prisma.googleAccount.findMany({
      where: {
        organizationId,
        ...(!scope.unrestricted && scope.allowedClientIds !== null
          ? { agencyClientId: { in: scope.allowedClientIds } }
          : {}),
      },
      select: {
        id: true,
        organizationId: true,
        googleConnectionId: true,
        agencyClientId: true,
        accountResourceName: true,
        accountName: true,
        accountNumber: true,
        accountType: true,
        role: true,
        permissionLevel: true,
        verificationState: true,
        vettedState: true,
        googleEmail: true,
        status: true,
        lastSyncedAt: true,
        lastSyncError: true,
        createdAt: true,
        updatedAt: true,
        agencyClient: {
          select: { id: true, name: true, slug: true, status: true },
        },
        googleConnection: {
          select: {
            id: true,
            googleEmail: true,
            status: true,
          },
        },
        _count: {
          select: { locations: true },
        },
      },
      orderBy: { createdAt: 'desc' },
    }).then((accounts) =>
      accounts.map((acct) => ({
        ...acct,
        googleConnection: acct.googleConnection
          ? {
              ...acct.googleConnection,
              lastSyncedAt: acct.lastSyncedAt ?? null,
            }
          : null,
      })),
    );
  }

  async listLocations(
    organizationId: string,
    query: { search?: string; googleAccountId?: string; isActive?: boolean },
    accessScope?: { org: OrganizationContext; userId: string },
  ) {
    const scope = await this.resolveAllowedScope(organizationId, accessScope);
    const where: Prisma.LocationWhereInput = {
      organizationId,
      ...(!scope.unrestricted && scope.allowedLocationIds !== null
        ? { id: { in: scope.allowedLocationIds } }
        : {}),
      ...(query.googleAccountId
        ? { googleAccountId: query.googleAccountId }
        : {}),
      ...(query.isActive !== undefined ? { isActive: query.isActive } : {}),
      ...(query.search
        ? {
            OR: [
              { name: { contains: query.search, mode: 'insensitive' } },
              { address: { contains: query.search, mode: 'insensitive' } },
              {
                primaryCategory: {
                  contains: query.search,
                  mode: 'insensitive',
                },
              },
            ],
          }
        : {}),
    };

    const rows = await this.prisma.location.findMany({
      where,
      include: {
        googleAccount: {
          select: {
            id: true,
            accountName: true,
            accountResourceName: true,
            googleEmail: true,
            status: true,
            verificationState: true,
          },
        },
        agencyClient: {
          select: { id: true, name: true, slug: true, status: true },
        },
        _count: {
          select: {
            reviews: { where: { remoteDeletedAt: null } },
            mediaItems: true,
            posts: {
              where: {
                OR: [
                  { state: null },
                  { state: { not: 'REMOTE_DELETED' } },
                ],
              },
            },
          },
        },
      },
      orderBy: { name: 'asc' },
    });

    return rows.map((loc) => ({
      ...loc,
      verificationStatus: resolveLocationVerificationStatus(
        loc.metadata,
        loc.googleAccount?.verificationState,
      ),
      profileStrength: computeLocationProfileStrength(loc, loc._count?.mediaItems ?? 0),
    }));
  }

  async getLocationDetails(
    organizationId: string,
    locationId: string,
    accessScope?: { org: OrganizationContext; userId: string },
  ) {
    if (accessScope && this.accessPolicy) {
      await this.accessPolicy.assertLocationPermission(
        accessScope.org,
        accessScope.userId,
        locationId,
        'canView',
      );
    }

    const location = await this.prisma.location.findFirst({
      where: { id: locationId, organizationId },
      include: {
        googleAccount: {
          select: {
            id: true,
            accountName: true,
            accountResourceName: true,
            googleEmail: true,
            status: true,
          },
        },
        agencyClient: {
          select: { id: true, name: true, slug: true, status: true },
        },
        mediaItems: {
          orderBy: { googleCreatedAt: 'desc' },
          take: 24,
        },
        posts: {
          where: {
            OR: [
              { state: null },
              { state: { not: 'REMOTE_DELETED' } },
            ],
          },
          orderBy: { googleCreatedAt: 'desc' },
          take: 10,
        },
        performanceRows: {
          orderBy: { metricDate: 'desc' },
          take: 210,
        },
        syncCheckpoints: true,
        _count: {
          select: {
            reviews: { where: { remoteDeletedAt: null } },
            mediaItems: true,
            posts: {
              where: {
                OR: [
                  { state: null },
                  { state: { not: 'REMOTE_DELETED' } },
                ],
              },
            },
          },
        },
      },
    });

    if (!location) {
      throw new NotFoundException('Location not found in this organization');
    }

    return location;
  }

  async listLocationReviews(
    organizationId: string,
    locationId: string,
    query: {
      page?: number;
      limit?: number;
      rating?: number;
      status?: ReviewStatus;
      unansweredOnly?: boolean;
      search?: string;
    },
    accessScope?: { org: OrganizationContext; userId: string },
  ) {
    if (accessScope && this.accessPolicy) {
      await this.accessPolicy.assertLocationPermission(
        accessScope.org,
        accessScope.userId,
        locationId,
        'canView',
      );
    }

    const location = await this.prisma.location.findFirst({
      where: { id: locationId, organizationId },
      select: { id: true },
    });
    if (!location) {
      throw new NotFoundException('Location not found in this organization');
    }

    return this.queryReviews({
      organizationId,
      locationId,
      ...query,
    });
  }

  async listOrganizationReviews(
    organizationId: string,
    query: {
      page?: number;
      limit?: number;
      locationId?: string;
      rating?: number;
      status?: ReviewStatus;
      unansweredOnly?: boolean;
      search?: string;
    },
    accessScope?: { org: OrganizationContext; userId: string },
  ) {
    const scope = await this.resolveAllowedScope(organizationId, accessScope);
    if (
      query.locationId &&
      !scope.unrestricted &&
      scope.allowedLocationIds !== null &&
      !scope.allowedLocationIds.includes(query.locationId)
    ) {
      return {
        items: [],
        meta: {
          page: query.page ?? 1,
          limit: query.limit ?? 20,
          total: 0,
          totalPages: 0,
        },
      };
    }

    return this.queryReviews({
      organizationId,
      ...(!scope.unrestricted && scope.allowedLocationIds !== null
        ? { allowedLocationIds: scope.allowedLocationIds }
        : {}),
      ...query,
    });
  }

  private async queryReviews(params: {
    organizationId: string;
    locationId?: string;
    allowedLocationIds?: string[];
    page?: number;
    limit?: number;
    rating?: number;
    status?: ReviewStatus;
    unansweredOnly?: boolean;
    search?: string;
  }) {
    const { page, limit, skip, take } = this.database.buildPagination(params);

    const where: Prisma.ReviewWhereInput = {
      remoteDeletedAt: null,
      location: { organizationId: params.organizationId },
      ...(params.locationId
        ? { locationId: params.locationId }
        : params.allowedLocationIds
          ? { locationId: { in: params.allowedLocationIds } }
          : {}),
      ...(params.rating ? { starRating: params.rating } : {}),
      ...(params.status ? { status: params.status } : {}),
      ...(params.unansweredOnly ? { publishedReply: null } : {}),
      ...(params.search
        ? {
            OR: [
              {
                reviewerName: {
                  contains: params.search,
                  mode: 'insensitive',
                },
              },
              { comment: { contains: params.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const [itemsRaw, total] = await Promise.all([
      this.prisma.review.findMany({
        where,
        skip,
        take,
        orderBy: [{ googleCreatedAt: 'desc' }, { createdAt: 'desc' }],
        include: {
          location: {
            select: {
              id: true,
              name: true,
              googleLocationId: true,
            },
          },
          audits: {
            where: { action: ReviewAuditAction.AI_DRAFT_CREATED },
            orderBy: { createdAt: 'desc' },
            take: 1,
            select: { details: true },
          },
        },
      }),
      this.prisma.review.count({ where }),
    ]);

    const items = itemsRaw.map(({ audits, ...review }) => ({
      ...review,
      aiAnalysis: audits?.[0]
        ? parseReviewAiAnalysisFromAudit(audits[0].details)
        : null,
    }));

    return {
      items,
      meta: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async getDashboardOverview(
    organizationId: string,
    accessScope?: { org: OrganizationContext; userId: string },
  ) {
    const scope = await this.resolveAllowedScope(organizationId, accessScope);
    const locationFilter: Prisma.LocationWhereInput = {
      organizationId,
      isActive: true,
      ...(!scope.unrestricted && scope.allowedLocationIds !== null
        ? { id: { in: scope.allowedLocationIds } }
        : {}),
    };
    const reviewFilter: Prisma.ReviewWhereInput = {
      remoteDeletedAt: null,
      location: { organizationId },
      ...(!scope.unrestricted && scope.allowedLocationIds !== null
        ? { locationId: { in: scope.allowedLocationIds } }
        : {}),
    };

    const [
      connectionsCount,
      accountsCount,
      locations,
      unansweredReviews,
      recentReviews,
      ratingDistributionRaw,
      performanceRows,
    ] = await Promise.all([
      this.prisma.googleConnection.count({
        where: {
          organizationId,
          status: GoogleConnectionStatus.ACTIVE,
          ...(!scope.unrestricted && scope.allowedClientIds !== null
            ? { agencyClientId: { in: scope.allowedClientIds } }
            : {}),
        },
      }),
      this.prisma.googleAccount.count({
        where: {
          organizationId,
          status: GoogleConnectionStatus.ACTIVE,
          ...(!scope.unrestricted && scope.allowedClientIds !== null
            ? { agencyClientId: { in: scope.allowedClientIds } }
            : {}),
        },
      }),
      this.prisma.location.findMany({
        where: locationFilter,
        select: {
          id: true,
          name: true,
          primaryCategory: true,
          averageRating: true,
          totalReviewCount: true,
          lastProfileSyncAt: true,
          lastReviewSyncAt: true,
          _count: {
            select: { reviews: { where: { remoteDeletedAt: null } } },
          },
        },
        orderBy: { name: 'asc' },
      }),
      this.prisma.review.count({
        where: {
          ...reviewFilter,
          publishedReply: null,
        },
      }),
      this.prisma.review.findMany({
        where: reviewFilter,
        orderBy: [{ googleCreatedAt: 'desc' }, { createdAt: 'desc' }],
        take: 5,
        include: {
          location: {
            select: { id: true, name: true },
          },
        },
      }),
      this.prisma.review.groupBy({
        by: ['starRating'],
        where: reviewFilter,
        _count: { starRating: true },
      }),
      this.prisma.locationPerformance.groupBy({
        by: ['metricType'],
        where: {
          organizationId,
          ...(!scope.unrestricted && scope.allowedLocationIds !== null
            ? { locationId: { in: scope.allowedLocationIds } }
            : {}),
        },
        _sum: { value: true },
      }),
    ]);

    const ratingDistribution = [5, 4, 3, 2, 1].map((rating) => ({
      rating,
      count:
        ratingDistributionRaw.find((r) => r.starRating === rating)?._count
          .starRating ?? 0,
    }));

    const totalReviews = ratingDistribution.reduce((sum, row) => sum + row.count, 0);
    const averageRating = totalReviews
      ? Number((ratingDistribution.reduce((sum, row) => sum + row.rating * row.count, 0) / totalReviews).toFixed(2))
      : null;

    return {
      connectedGoogleConnections: connectionsCount,
      connectedGoogleAccounts: accountsCount,
      totalLocations: locations.length,
      totalReviews,
      unansweredReviews,
      averageRating,
      recentReviews,
      locations,
      ratingDistribution,
      performanceTotals: performanceRows.map((row) => ({
        metricType: row.metricType,
        total: row._sum.value ?? 0,
      })),
    };
  }
}
