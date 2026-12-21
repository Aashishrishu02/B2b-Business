import {
  Injectable,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { randomUUID } from 'node:crypto';
import { invalidateAnalyticsCache } from '../analytics/analytics-cache.util.js';
import { TenantAccessPolicyService } from '../agency/tenant-access-policy.service.js';
import { GeminiService } from '../ai/gemini.service.js';
import { AuditService } from '../audit/audit.service.js';
import { EmergencyStopService } from '../automation/emergency-stop.service.js';
import {
  assertFeaturePublishingEnabled,
  readFeaturePublishingGate,
} from '../automation/live-publishing-controls.util.js';
import type { PermissionKey } from '../common/constants/permissions.constants.js';
import type { RequestWithContext } from '../common/types/auth.types.js';
import type { Prisma } from '../generated/prisma/client.js';
import { AuditActorType, UsageMetricType } from '../generated/prisma/enums.js';
import { GbpApiClientService } from '../google/gbp-api-client.service.js';
import { parseGoogleApiError } from '../google/gbp-error.util.js';
import { GoogleOAuthService } from '../google/google-oauth.service.js';
import { PermissionsService } from '../permissions/permissions.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RedisService } from '../queue/redis.service.js';
import { UsageService } from '../usage/usage.service.js';
import { LocalAssetStorage } from './asset-storage.service.js';
import {
  buildGoogleLocalPostPayload,
  isGooglePublicHttpsUrl,
  resolveAuthorizedGbpLocationContext,
  sanitizeGoogleApiResponse,
} from './gbp-posts-media.util.js';
import { ImageGenerationProvider } from './image-provider.js';
import { nextGeneration } from './studio-clock.js';

type Data = Record<string, any>;
const json = (v: unknown) => JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;
const cleanPost = (d: Data) => ({
  ...d,
  image: typeof d.image === 'string' && d.image.startsWith('blob:') ? '' : d.image,
});

const GBP_MEDIA_CATEGORY_MAP: Record<string, string> = {
  WORK: 'AT_WORK',
  'AT WORK': 'AT_WORK',
  AT_WORK: 'AT_WORK',
  COVER: 'COVER',
  'COVER PHOTO': 'COVER',
  PROFILE: 'PROFILE',
  LOGO: 'LOGO',
  EXTERIOR: 'EXTERIOR',
  INTERIOR: 'INTERIOR',
  PRODUCT: 'PRODUCT',
  PRODUCTS: 'PRODUCT',
  SERVICES: 'AT_WORK',
  TEAM: 'TEAMS',
  TEAMS: 'TEAMS',
  FOOD_AND_DRINK: 'FOOD_AND_DRINK',
  'FOOD AND DRINK': 'FOOD_AND_DRINK',
  MENU: 'MENU',
  COMMON_AREA: 'COMMON_AREA',
  ROOMS: 'ROOMS',
  ADDITIONAL: 'ADDITIONAL',
  'PROMOTIONAL GRAPHICS': 'ADDITIONAL',
  'FESTIVAL BANNERS': 'ADDITIONAL',
  'AI GENERATED': 'ADDITIONAL',
  OTHER: 'ADDITIONAL',
};

export const GBP_PHOTO_ONLY_CATEGORIES = new Set(['COVER', 'PROFILE', 'LOGO']);

export const GBP_MEDIA_CAPABILITIES = {
  localPosts: {
    supportedTopicTypes: ['STANDARD', 'EVENT', 'OFFER'],
    maxSummaryChars: 1500,
    maxPhotosPerPost: 1,
    photoFormats: ['image/jpeg', 'image/png', 'image/webp'],
    maxPhotoBytes: 5 * 1024 * 1024,
    supportsVideo: false,
    videoUnsupportedReason:
      'Google Business Profile Local Posts API (v4) only supports a single PHOTO attachment via public HTTPS sourceUrl. Video attachments are not supported in localPosts API; upload videos to the location Media Library instead.',
  },
  locationMedia: {
    photoFormats: ['image/jpeg', 'image/png', 'image/webp'],
    maxPhotoBytes: 5 * 1024 * 1024,
    videoFormats: ['video/mp4', 'video/quicktime', 'video/webm'],
    maxVideoBytes: 75 * 1024 * 1024,
    maxVideoDurationSeconds: 30,
    minVideoResolution: '720p',
    photoOnlyCategories: ['COVER', 'PROFILE', 'LOGO'],
    logoAliasNote:
      'Google Business Profile API v4 treats LOGO as a deprecated alias for PROFILE on location media.',
  },
} as const;

export function normalizeGoogleMediaCategory(raw?: string | null): string {
  const key = (raw ?? 'ADDITIONAL').trim().toUpperCase();
  return GBP_MEDIA_CATEGORY_MAP[key] ?? 'ADDITIONAL';
}

@Injectable()
export class PostsService {
  constructor(
    @InjectQueue('studio-clock') readonly clock: Queue,
    readonly policy: TenantAccessPolicyService,
    readonly db: PrismaService,
    readonly permissions: PermissionsService,
    readonly gemini: GeminiService,
    readonly storage: LocalAssetStorage,
    readonly images: ImageGenerationProvider,
    @Optional() readonly redis?: RedisService,
    @Optional() readonly configService?: ConfigService,
    @Optional() readonly emergencyStop?: EmergencyStopService,
    @Optional() readonly apiClient?: GbpApiClientService,
    @Optional() readonly oauthService?: GoogleOAuthService,
    @Optional() readonly auditService?: AuditService,
    @Optional() readonly usageService?: UsageService,
  ) {}

  async access(req: RequestWithContext, org: string, loc: string, permission: string) {
    const a = req.platformAdmin;
    if (a) {
      await this.permissions.assertPlatformAccess(a.id, a.role, [permission as PermissionKey], org);
    } else {
      const u = req.user;
      const c = req.organizationContext;
      if (!u) {
        throw new UnauthorizedException('Authentication is required');
      }
      if (!c || c.organizationId !== org) {
        throw new ForbiddenException('You do not have access to this business workspace');
      }
      await this.permissions.assertTenantPermissions(u.id, org, c.role, [permission as PermissionKey]);
      const scope = await this.policy.resolveLocationAccessScope(c, u.id);
      if (!scope.unrestricted && !scope.allowedLocationIds?.includes(loc)) {
        throw new ForbiddenException('Location is not assigned to this user');
      }
    }
    if (!(await this.db.location.findFirst({ where: { id: loc, organizationId: org } }))) {
      throw new NotFoundException('Location not found');
    }
  }

  async enqueuePost(id: string, at: Date, previousJobId?: string | null) {
    if (previousJobId && typeof this.clock.getJob === 'function') {
      const existing = await this.clock.getJob(previousJobId).catch(() => null);
      if (existing && typeof existing.remove === 'function') {
        await existing.remove().catch(() => undefined);
      }
    }
    const jobId = 'post-' + id + '-' + at.getTime();
    await this.clock.add(
      'publish',
      { id, at: at.toISOString() },
      {
        jobId,
        delay: Math.max(0, at.getTime() - Date.now()),
        removeOnComplete: 100,
      },
    );
    return jobId;
  }

  async enqueueAuto(row: Data) {
    const d = row.data;
    if (d.nextGenerationAt) {
      await this.clock.add(
        'generate',
        { id: row.id, at: d.nextGenerationAt },
        {
          jobId: 'auto-' + row.id + '-' + Date.parse(d.nextGenerationAt),
          delay: Math.max(0, Date.parse(d.nextGenerationAt) - Date.now()),
          removeOnComplete: 100,
        },
      );
    }
  }

  async onModuleInit() {
    for (const p of await this.db.businessPost.findMany({
      where: { state: 'SCHEDULED', scheduledAt: { not: null }, organization: { status: 'ACTIVE' } },
    })) {
      await this.enqueuePost(p.id, p.scheduledAt!);
    }
    const activeOrganizations = await this.db.organization.findMany({
      where: { status: 'ACTIVE' },
      select: { id: true },
    });
    for (const a of await this.db.postAutoSettings.findMany({
      where: {
        organizationId: {
          in: activeOrganizations.map((o) => o.id),
        },
      },
    })) {
      await this.enqueueAuto(a);
    }
  }

  async executePost(id: string, at: string) {
    const post = await this.db.businessPost.findUnique({ where: { id } });
    if (
      !post ||
      !(await this.db.organization.findFirst({ where: { id: post.organizationId, status: 'ACTIVE' } })) ||
      post.state !== 'SCHEDULED' ||
      post.scheduledAt?.toISOString() !== at
    ) {
      return;
    }
    try {
      await this.publishPostToGoogle(post.organizationId, post.locationId, post.id, {
        scheduled: true,
      });
      await this.notificationEvent(
        post.organizationId,
        post.locationId,
        'Scheduled Google post published and verified',
        'SUCCESS',
      );
    } catch (err) {
      const parsed = parseGoogleApiError(err);
      const message = err instanceof Error ? err.message : 'Publishing failed';
      const keepScheduled = err instanceof ServiceUnavailableException;
      const latest = await this.db.businessPost.findUnique({ where: { id: post.id } });
      if (latest && latest.state === 'SCHEDULED') {
        const latestData = (latest.studioData || {}) as Data;
        await this.db.businessPost.update({
          where: { id: post.id },
          data: {
            state: keepScheduled ? 'SCHEDULED' : 'FAILED',
            studioData: json({
              ...latestData,
              publishStatus: keepScheduled ? 'SCHEDULED' : 'FAILED',
              lastPublishError: message,
              lastErrorCategory: parsed.category,
              lastErrorStatus: parsed.statusCode ?? null,
              history: [
                ...(latestData.history || []),
                {
                  action: keepScheduled
                    ? `Scheduled publication blocked (${parsed.category})`
                    : `Scheduled publication failed (${parsed.category})`,
                  error: message,
                  at: new Date().toISOString(),
                },
              ],
            }),
          },
        });
      }
      await this.notificationEvent(
        post.organizationId,
        post.locationId,
        `Scheduled publication blocked: ${message}`,
        'WARNING',
      );
      await invalidateAnalyticsCache(this.redis);
    }
  }

  async notificationEvent(org: string, loc: string, title: string, severity = 'INFO') {
    await this.db.auditLog.create({
      data: {
        actorType: 'SYSTEM',
        organizationId: org,
        action: 'NOTIFY_POSTS',
        resourceType: 'BusinessPost',
        metadata: { category: 'POSTS', locationId: loc, title, severity },
      },
    });
  }

  async generateAuto(id: string, expected?: string) {
    const row = await this.db.postAutoSettings.findUnique({ where: { id } });
    if (!row) return;
    if (!(await this.db.organization.findFirst({ where: { id: row.organizationId, status: 'ACTIVE' } }))) return;
    if (this.emergencyStop) {
      const emergency = await this.emergencyStop.getStatus();
      if (!emergency.verified || emergency.active) {
        await this.notificationEvent(
          row.organizationId,
          row.locationId,
          'Recurring AI post generation paused by Emergency Stop',
          'WARNING',
        );
        return;
      }
    }
    const d = row.data as Data;
    if (expected && (!d.enabled || d.mode === 'MANUAL' || d.nextGenerationAt !== expected)) return;
    const claim = await this.db.postAutoSettings.updateMany({
      where: { id, updatedAt: row.updatedAt },
      data: { data: json({ ...d, nextGenerationAt: null, lastGenerationAt: new Date().toISOString() }) },
    });
    if (!claim.count) return;
    let history = d.history || [];
    let reservationId: string | null = null;
    try {
      const brand = await this.db.businessBrandProfile.findUnique({ where: { organizationId: row.organizationId } });
      const business = await this.db.organization.findUniqueOrThrow({ where: { id: row.organizationId }, select: { name: true } });
      if (this.usageService) {
        reservationId = randomUUID();
        await this.usageService.reserveQuota({
          reservationId,
          organizationId: row.organizationId,
          metricType: UsageMetricType.AI_RESPONSES_GENERATED,
          amount: 1,
          mode: 'AUTO_POST_GENERATE',
        });
      }
      const result = await this.gemini.generatePostContent({
        business,
        brand: brand?.data,
        ...d,
        objective: d.categories?.[history.length % (d.categories?.length || 1)],
        action: 'Generate complete post',
      });
      if (this.usageService && reservationId) {
        await this.usageService.settleOrChargeReservation(
          {
            reservationId,
            organizationId: row.organizationId,
            metricType: UsageMetricType.AI_RESPONSES_GENERATED,
            amount: 1,
          },
          this.db,
        );
      }
      const p = await this.create(row.organizationId, row.locationId, {
        type: 'UPDATE',
        caption: result.caption,
        language: d.language,
        tone: d.tone,
        ai: result,
      });
      if (d.mode !== 'MANUAL') {
        await this.db.businessPost.update({ where: { id: p.id }, data: { state: 'PENDING_APPROVAL' } });
      }
      history = [...history, { at: new Date().toISOString(), postId: p.id, status: d.mode === 'MANUAL' ? 'DRAFT' : 'PENDING_APPROVAL' }];
    } catch (e) {
      if (this.usageService && reservationId) {
        await this.usageService
          .releaseQuotaReservation(reservationId, e instanceof Error ? e.message : 'Auto-post generation failed')
          .catch(() => undefined);
      }
      history = [...history, { at: new Date().toISOString(), status: 'FAILED', message: e instanceof Error ? e.message : 'Generation failed' }];
    }
    await this.notificationEvent(
      row.organizationId,
      row.locationId,
      history.at(-1)?.status === 'FAILED' ? 'Recurring AI post generation failed' : 'Recurring AI post generated; approval required',
      history.at(-1)?.status === 'FAILED' ? 'WARNING' : 'INFO',
    );
    const latest = await this.db.postAutoSettings.findUniqueOrThrow({ where: { id } });
    const current = latest.data as Data;
    const next = nextGeneration(current);
    const updated = await this.db.postAutoSettings.update({
      where: { id },
      data: {
        data: json({
          ...current,
          history: history.slice(-50),
          nextGenerationAt: next?.toISOString() || null,
        }),
      },
    });
    await this.enqueueAuto(updated);
    await invalidateAnalyticsCache(this.redis);
  }

  async generatePostAiWithQuota(org: string, payload: Data) {
    const reservationId =
      typeof payload.idempotencyKey === 'string' && payload.idempotencyKey.trim()
        ? payload.idempotencyKey.trim()
        : randomUUID();
    let reserved = false;
    if (this.usageService) {
      const reservation = await this.usageService.reserveQuota({
        reservationId,
        organizationId: org,
        metricType: UsageMetricType.AI_RESPONSES_GENERATED,
        amount: 1,
        mode: 'STUDIO_POST_AI_TEXT',
      });
      if (reservation.deduplicated) {
        throw new ConflictException(
          'This AI generation request was already processed. Please click generate again for a fresh variation.',
        );
      }
      reserved = true;
    }

    try {
      const brand = await this.db.businessBrandProfile.findUnique({ where: { organizationId: org } });
      const business = await this.db.organization.findUniqueOrThrow({ where: { id: org }, select: { name: true } });
      const result = await this.gemini.generatePostContent({
        ...payload,
        business,
        brand: brand?.data,
      });
      if (this.usageService && reserved) {
        await this.usageService.settleOrChargeReservation(
          {
            reservationId,
            organizationId: org,
            metricType: UsageMetricType.AI_RESPONSES_GENERATED,
            amount: 1,
          },
          this.db,
        );
      }
      return result;
    } catch (err) {
      if (this.usageService && reserved) {
        await this.usageService
          .releaseQuotaReservation(reservationId, err instanceof Error ? err.message : 'Post AI generation failed')
          .catch(() => undefined);
      }
      throw err;
    }
  }

  validate(d: Data) {
    if (!['UPDATE', 'OFFER', 'EVENT'].includes(d.type)) {
      throw new BadRequestException('Choose Update, Offer or Event');
    }
    if (typeof d.caption !== 'string' || !d.caption.trim() || d.caption.length > 1500) {
      throw new BadRequestException('Content must contain 1–1500 characters');
    }
    if (!['NONE', 'BOOK', 'ORDER', 'SHOP', 'LEARN_MORE', 'SIGN_UP', 'CALL'].includes(d.cta || 'NONE')) {
      throw new BadRequestException('Unsupported CTA');
    }
    if (d.cta && !['NONE', 'CALL'].includes(d.cta)) {
      try {
        if (!['http:', 'https:'].includes(new URL(d.ctaUrl).protocol)) throw Error();
      } catch {
        throw new BadRequestException('CTA requires a valid http:// or https:// website URL');
      }
    }
    if (d.type === 'OFFER') {
      const redemptionUrl = d.redemptionUrl ?? d.redeemOnlineUrl;
      if (redemptionUrl && String(redemptionUrl).trim()) {
        try {
          if (!['http:', 'https:'].includes(new URL(String(redemptionUrl).trim()).protocol)) throw Error();
        } catch {
          throw new BadRequestException('Offer redemption URL must be a valid http:// or https:// URL');
        }
      }
    }
    if (
      d.type !== 'UPDATE' &&
      (!d.title || !String(d.title).trim() || !d.startsAt || !d.endsAt || !Number.isFinite(Date.parse(d.startsAt)) || Date.parse(d.endsAt) <= Date.parse(d.startsAt))
    ) {
      throw new BadRequestException('Event and offer require title and valid start/end dates');
    }
  }

  async validateAsset(org: string, loc: string, d: Data) {
    if (d.assetId) {
      const asset = await this.db.mediaAsset.findFirst({ where: { id: d.assetId, organizationId: org, locationId: loc } });
      if (!asset) {
        throw new BadRequestException('Select an image from this location');
      }
      if (asset.mimeType?.startsWith('video/')) {
        throw new BadRequestException(GBP_MEDIA_CAPABILITIES.localPosts.videoUnsupportedReason);
      }
    }
  }

  async create(org: string, loc: string, d: Data) {
    this.validate(d);
    await this.validateAsset(org, loc, d);
    return this.db.businessPost.create({
      data: {
        organizationId: org,
        locationId: loc,
        googlePostName: 'local-draft/' + randomUUID(),
        topicType: d.type,
        state: 'DRAFT',
        summary: d.caption,
        languageCode: d.language || 'English',
        studioData: json({
          ...cleanPost(d),
          history: [{ action: 'Created draft', at: new Date().toISOString() }],
        }),
      },
    });
  }

  async item(org: string, loc: string, id: string) {
    const p = await this.db.businessPost.findFirst({ where: { id, organizationId: org, locationId: loc } });
    if (!p) throw new NotFoundException();
    return p;
  }

  async getPublishingGateStatus() {
    const [emergency, postsGate, mediaGate, scheduledGate] = await Promise.all([
      this.emergencyStop
        ? this.emergencyStop.getStatus()
        : Promise.resolve({ active: true, verified: false, reason: 'Emergency stop service unavailable' }),
      readFeaturePublishingGate(this.db, 'posts', this.configService),
      readFeaturePublishingGate(this.db, 'media', this.configService),
      readFeaturePublishingGate(this.db, 'scheduledPosts', this.configService),
    ]);
    return {
      emergencyStop: emergency,
      posts: postsGate,
      media: mediaGate,
      scheduledPosts: scheduledGate,
      storage: this.storage.getDescriptor(),
      gbpCapabilities: GBP_MEDIA_CAPABILITIES,
    };
  }

  private async resolvePostImageSourceUrl(
    org: string,
    loc: string,
    studioData: Data,
  ): Promise<string | null> {
    if (studioData.assetId) {
      const asset = await this.db.mediaAsset.findFirst({
        where: { id: String(studioData.assetId), organizationId: org, locationId: loc },
      });
      if (!asset) {
        throw new BadRequestException('Attached media asset was not found for this business/location');
      }
      if (asset.mimeType?.startsWith('video/')) {
        throw new BadRequestException(GBP_MEDIA_CAPABILITIES.localPosts.videoUnsupportedReason);
      }
      const meta = (asset.metadata || {}) as Data;
      const candidates = [meta.publicUrl, meta.googleUrl, studioData.image];
      const valid = candidates.find((u) => isGooglePublicHttpsUrl(u));
      if (!valid) {
        throw new BadRequestException(
          'Attached image has no public HTTPS URL yet. Publish the image to Google Photos first (or configure Cloudinary / Cloudflare R2 / Amazon S3 persistent storage) before publishing this image-based post.',
        );
      }
      return String(valid);
    }

    if (studioData.image && typeof studioData.image === 'string' && studioData.image.trim()) {
      if (isGooglePublicHttpsUrl(studioData.image)) {
        return studioData.image.trim();
      }
      throw new BadRequestException(
        'Google Business Profile posts require a publicly accessible HTTPS image URL.',
      );
    }
    return null;
  }

  async publishPostToGoogle(
    org: string,
    loc: string,
    id: string,
    opts?: {
      scheduled?: boolean;
      actorAdminId?: string;
      actorUserId?: string;
      directlyAuthorized?: boolean;
    },
  ) {
    if (!this.emergencyStop || !this.apiClient || !this.oauthService) {
      throw new ServiceUnavailableException('Google Business Profile publishing services are unavailable');
    }
    await this.emergencyStop.assertNotStopped();
    await assertFeaturePublishingEnabled(this.db, 'posts', this.configService);
    if (opts?.scheduled) {
      await assertFeaturePublishingEnabled(this.db, 'scheduledPosts', this.configService);
    }

    const ctx = await resolveAuthorizedGbpLocationContext(this.db, this.oauthService, org, loc);
    const p = await this.item(org, loc, id);

    if (p.state === 'LIVE' || (p.googlePostName && p.googlePostName.startsWith('accounts/'))) {
      throw new ConflictException('This post is already published to Google Business Profile');
    }
    if (p.state === 'RECONCILIATION_REQUIRED') {
      throw new ConflictException('Post has an uncertain remote state; reconcile against Google before retrying');
    }
    const studioData = (p.studioData || {}) as Data;
    const wasApprovedOrScheduled =
      ['APPROVED', 'SCHEDULED'].includes(p.state || '') ||
      (p.state === 'FAILED' &&
        Boolean(
          studioData.approvedAt ||
            studioData.approvedByAdminId ||
            studioData.approvedByUserId ||
            (Array.isArray(studioData.history) &&
              studioData.history.some(
                (h: any) =>
                  h?.action === 'approve' ||
                  h?.action === 'schedule' ||
                  h?.action === 'Queued scheduled publication to Google',
              )),
        ));
    if (
      !wasApprovedOrScheduled &&
      !(['DRAFT', 'PENDING_APPROVAL', 'FAILED'].includes(p.state || '') && opts?.directlyAuthorized)
    ) {
      throw new ConflictException(`Post must be approved, scheduled, or directly authorized for publishing (current: ${p.state})`);
    }
    const imageUrl = await this.resolvePostImageSourceUrl(org, loc, studioData);
    const payload = buildGoogleLocalPostPayload(
      {
        topicType: p.topicType,
        summary: p.summary,
        languageCode: p.languageCode,
        studioData,
      },
      imageUrl,
    );

    const claim = await this.db.businessPost.updateMany({
      where: {
        id: p.id,
        organizationId: org,
        locationId: loc,
        state: p.state,
        demoPublished: false,
      },
      data: {
        state: 'PUBLISHING',
        studioData: json({
          ...studioData,
          publishStatus: 'PUBLISHING',
          history: [
            ...(studioData.history || []),
            {
              action: opts?.scheduled
                ? 'Queued scheduled publication to Google'
                : 'Confirmed & queued for Google publication',
              at: new Date().toISOString(),
            },
          ],
        }),
      },
    });
    if (claim.count !== 1) {
      throw new ConflictException('Post state changed concurrently; refresh and try again');
    }

    try {
      const created = await this.apiClient.createLocalPost(
        ctx.auth,
        ctx.googleAccount.accountResourceName,
        ctx.location.googleLocationId,
        payload,
      );
      if (!created.name) {
        throw new Error('Google API did not return a localPost resource name');
      }

      // Independent post-write remote verification via Google API read-back
      let verified: Awaited<ReturnType<GbpApiClientService['getLocalPost']>> | null = null;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          const readBack = await this.apiClient.getLocalPost(ctx.auth, created.name);
          if (readBack?.name) {
            verified = readBack;
            break;
          }
        } catch {
          // retry once for propagation
        }
        if (attempt === 0) await new Promise((r) => setTimeout(r, 400));
      }

      const now = new Date();
      const postRes = verified ?? created;
      const isRemoteVerified = Boolean(verified?.name);
      const updated = await this.db.businessPost.update({
        where: { id: p.id },
        data: {
          googlePostName: postRes.name!,
          topicType: postRes.topicType || p.topicType,
          state: 'LIVE',
          demoPublished: false,
          searchUrl: postRes.searchUrl ?? null,
          callToAction: postRes.callToAction ? json(postRes.callToAction) : undefined,
          media: postRes.media ? json(postRes.media) : undefined,
          googleCreatedAt: postRes.createTime ? new Date(postRes.createTime) : now,
          googleUpdatedAt: postRes.updateTime ? new Date(postRes.updateTime) : now,
          contentCachedAt: now,
          studioData: json({
            ...studioData,
            publishStatus: isRemoteVerified ? 'VERIFIED_LIVE' : 'PUBLISHED_UNVERIFIED',
            remoteVerifiedAt: isRemoteVerified ? now.toISOString() : null,
            publishedAt: now.toISOString(),
            googleResponse: sanitizeGoogleApiResponse(postRes as Record<string, any>),
            lastPublishError: null,
            history: [
              ...(studioData.history || []),
              {
                action: isRemoteVerified
                  ? 'Published to Google & remotely verified'
                  : 'Published to Google (read-back verification pending)',
                googlePostName: postRes.name,
                searchUrl: postRes.searchUrl || null,
                at: now.toISOString(),
              },
            ],
          }),
        },
      });

      if (this.auditService) {
        await this.auditService.record({
          actorType: opts?.actorAdminId
            ? AuditActorType.PLATFORM_ADMIN
            : opts?.actorUserId
              ? AuditActorType.USER
              : AuditActorType.SYSTEM,
          platformAdminId: opts?.actorAdminId,
          userId: opts?.actorUserId,
          organizationId: org,
          action: 'GBP_LOCAL_POST_PUBLISHED',
          resourceType: 'BusinessPost',
          resourceId: p.id,
          metadata: {
            locationId: loc,
            googlePostName: postRes.name,
            searchUrl: postRes.searchUrl ?? null,
            remoteVerified: isRemoteVerified,
          },
        });
      }
      await invalidateAnalyticsCache(this.redis);
      return updated;
    } catch (err) {
      const parsed = parseGoogleApiError(err);
      const isUncertain = parsed.isTransient || !parsed.statusCode || parsed.statusCode >= 500;
      const nextState = isUncertain ? 'RECONCILIATION_REQUIRED' : 'FAILED';
      await this.db.businessPost.update({
        where: { id: p.id },
        data: {
          state: nextState,
          studioData: json({
            ...studioData,
            publishStatus: nextState,
            lastPublishError: parsed.message,
            lastErrorCategory: parsed.category,
            lastErrorStatus: parsed.statusCode ?? null,
            history: [
              ...(studioData.history || []),
              {
                action: isUncertain
                  ? `Publication uncertain (${parsed.category}) — reconcile before retrying`
                  : `Google post publishing failed (${parsed.category})`,
                error: parsed.message,
                at: new Date().toISOString(),
              },
            ],
          }),
        },
      });
      throw new BadRequestException(parsed.message);
    }
  }

  async reconcilePostWithGoogle(org: string, loc: string, id: string) {
    if (!this.apiClient || !this.oauthService) {
      throw new ServiceUnavailableException('Google Business Profile services are unavailable');
    }
    const ctx = await resolveAuthorizedGbpLocationContext(this.db, this.oauthService, org, loc);
    const p = await this.item(org, loc, id);
    const studioData = (p.studioData || {}) as Data;

    let remoteMatch: Awaited<ReturnType<GbpApiClientService['getLocalPost']>> | null = null;
    if (p.googlePostName && p.googlePostName.startsWith('accounts/')) {
      try {
        remoteMatch = await this.apiClient.getLocalPost(ctx.auth, p.googlePostName);
      } catch (err) {
        const parsed = parseGoogleApiError(err);
        if (parsed.statusCode !== 404) throw new BadRequestException(parsed.message);
      }
    } else {
      const remotePosts = await this.apiClient.listLocalPosts(
        ctx.auth,
        ctx.googleAccount.accountResourceName,
        ctx.location.googleLocationId,
      );
      const summary = String(p.summary ?? '').trim();
      const targetTime = p.updatedAt.getTime();
      remoteMatch =
        remotePosts.find((rp) => {
          const sameText = String(rp.summary ?? '').trim() === summary;
          const rpTime = rp.createTime ? Date.parse(rp.createTime) : 0;
          return sameText && (!rpTime || Math.abs(rpTime - targetTime) < 24 * 60 * 60 * 1000);
        }) ?? null;
    }

    const now = new Date();
    if (remoteMatch?.name) {
      const reconciled = await this.db.businessPost.update({
        where: { id: p.id },
        data: {
          googlePostName: remoteMatch.name,
          state: 'LIVE',
          demoPublished: false,
          searchUrl: remoteMatch.searchUrl ?? null,
          googleCreatedAt: remoteMatch.createTime ? new Date(remoteMatch.createTime) : p.googleCreatedAt,
          googleUpdatedAt: remoteMatch.updateTime ? new Date(remoteMatch.updateTime) : now,
          contentCachedAt: now,
          studioData: json({
            ...studioData,
            publishStatus: 'VERIFIED_LIVE',
            remoteVerifiedAt: now.toISOString(),
            googleResponse: sanitizeGoogleApiResponse(remoteMatch as Record<string, any>),
            lastPublishError: null,
            history: [
              ...(studioData.history || []),
              { action: 'Reconciled with existing Google post', at: now.toISOString() },
            ],
          }),
        },
      });
      await invalidateAnalyticsCache(this.redis);
      return reconciled;
    }

    const reset = await this.db.businessPost.update({
      where: { id: p.id },
      data: {
        state: 'APPROVED',
        studioData: json({
          ...studioData,
          publishStatus: 'REMOTE_NOT_FOUND',
          remoteVerifiedAt: now.toISOString(),
          lastPublishError: 'Verified on Google that post was not created; safe to retry.',
          history: [
            ...(studioData.history || []),
            { action: 'Reconciled: not found on Google, reset to APPROVED', at: now.toISOString() },
          ],
        }),
      },
    });
    return reset;
  }

  async editLivePostOnGoogle(
    org: string,
    loc: string,
    id: string,
    d: Data,
    actor?: { adminId?: string; userId?: string },
  ) {
    if (!this.emergencyStop || !this.apiClient || !this.oauthService) {
      throw new ServiceUnavailableException('Google Business Profile services are unavailable');
    }
    if (!d.confirmed) {
      throw new BadRequestException('Explicit confirmation is required before editing a live Google post');
    }
    await this.emergencyStop.assertNotStopped();
    await assertFeaturePublishingEnabled(this.db, 'posts', this.configService);

    const p = await this.item(org, loc, id);
    if (!p.googlePostName.startsWith('accounts/')) {
      throw new BadRequestException('Post has no Google resource identifier to update');
    }
    this.validate(d);
    await this.validateAsset(org, loc, d);
    const ctx = await resolveAuthorizedGbpLocationContext(this.db, this.oauthService, org, loc);
    const studioData: Data = { ...((p.studioData || {}) as Data), ...cleanPost(d) };
    const imageUrl = await this.resolvePostImageSourceUrl(org, loc, studioData);
    const payload = buildGoogleLocalPostPayload(
      { topicType: d.type, summary: d.caption, languageCode: d.language, studioData },
      imageUrl,
    );
    const maskFields = ['summary', 'callToAction'];
    if (payload.media) maskFields.push('media');

    let patched: Awaited<ReturnType<GbpApiClientService['patchLocalPost']>>;
    try {
      patched = await this.apiClient.patchLocalPost(
        ctx.auth,
        p.googlePostName,
        maskFields.join(','),
        payload,
      );
    } catch (err) {
      const parsed = parseGoogleApiError(err);
      if (parsed.isAuthRevoked) {
        throw new ForbiddenException('Google authorization expired or was revoked. Reconnect your Google account before editing live posts.');
      }
      if (parsed.isQuotaZero || parsed.isQuotaZeroOrDisabled || parsed.statusCode === 403) {
        throw new ForbiddenException(`Google denied post update (${parsed.category}): ${parsed.message}`);
      }
      if (parsed.isRateLimited || parsed.isTransient) {
        throw new ServiceUnavailableException(`Google Business Profile API temporarily unavailable (${parsed.category}): ${parsed.message}`);
      }
      throw new BadRequestException(parsed.message);
    }
    const verified = await this.apiClient.getLocalPost(ctx.auth, p.googlePostName).catch(() => patched);
    const now = new Date();
    const updated = await this.db.businessPost.update({
      where: { id: p.id },
      data: {
        summary: verified.summary ?? d.caption,
        topicType: verified.topicType ?? p.topicType,
        callToAction: verified.callToAction ? json(verified.callToAction) : undefined,
        googleUpdatedAt: verified.updateTime ? new Date(verified.updateTime) : now,
        studioData: json({
          ...studioData,
          googleResponse: sanitizeGoogleApiResponse(verified as Record<string, any>),
          history: [...(studioData.history || []), { action: 'Updated live post on Google', at: now.toISOString() }],
        }),
      },
    });
    if (this.auditService) {
      await this.auditService.record({
        actorType: actor?.adminId ? AuditActorType.PLATFORM_ADMIN : AuditActorType.USER,
        platformAdminId: actor?.adminId,
        userId: actor?.userId,
        organizationId: org,
        action: 'GBP_LOCAL_POST_UPDATED',
        resourceType: 'BusinessPost',
        resourceId: p.id,
        metadata: { googlePostName: p.googlePostName },
      });
    }
    await invalidateAnalyticsCache(this.redis);
    return updated;
  }

  async deleteLivePostOnGoogle(
    org: string,
    loc: string,
    id: string,
    confirmed: boolean,
    actor?: { adminId?: string; userId?: string },
  ) {
    if (!this.emergencyStop || !this.apiClient || !this.oauthService) {
      throw new ServiceUnavailableException('Google Business Profile services are unavailable');
    }
    if (!confirmed) {
      throw new BadRequestException('Explicit confirmation is required before deleting a live Google post');
    }
    await this.emergencyStop.assertNotStopped();
    await assertFeaturePublishingEnabled(this.db, 'posts', this.configService);

    const p = await this.item(org, loc, id);
    if (!p.googlePostName.startsWith('accounts/')) {
      throw new BadRequestException('Post has no Google resource identifier');
    }
    const ctx = await resolveAuthorizedGbpLocationContext(this.db, this.oauthService, org, loc);
    try {
      await this.apiClient.deleteLocalPost(ctx.auth, p.googlePostName);
    } catch (error: unknown) {
      const err = error as {
        response?: {
          status?: number;
        };
        code?: string | number;
      };

      const status = Number(err.response?.status || err.code || 0);

      if (status === 401 || status === 403) {
        throw new ForbiddenException(
          'Google denied post deletion. Check Google account access and permissions.',
        );
      }

      if (status === 404) {
        throw new NotFoundException(
          'Post was not found on Google. Sync posts before trying again.',
        );
      }

      if (status === 429) {
        throw new ServiceUnavailableException(
          'Google API rate limit reached. Please try again later.',
        );
      }

      if (status >= 500 || status === 0) {
        throw new ServiceUnavailableException(
          'Google deletion could not be confirmed. Sync posts before retrying.',
        );
      }

      throw new BadRequestException(
        'Google rejected post deletion (HTTP ' + status + ').',
      );
    }

    await this.db.businessPost.delete({ where: { id: p.id } });
    if (this.auditService) {
      await this.auditService.record({
        actorType: actor?.adminId ? AuditActorType.PLATFORM_ADMIN : AuditActorType.USER,
        platformAdminId: actor?.adminId,
        userId: actor?.userId,
        organizationId: org,
        action: 'GBP_LOCAL_POST_DELETED',
        resourceType: 'BusinessPost',
        resourceId: p.id,
        metadata: { googlePostName: p.googlePostName },
      });
    }
    await invalidateAnalyticsCache(this.redis);
    return { deleted: true, id: p.id, googlePostName: p.googlePostName };
  }

  async publishMediaAssetToGoogle(
    org: string,
    loc: string,
    assetId: string,
    options: {
      category?: string;
      confirmed?: boolean;
      actorAdminId?: string;
      actorUserId?: string;
      directlyAuthorized?: boolean;
    },
  ) {
    if (!this.emergencyStop || !this.apiClient || !this.oauthService) {
      throw new ServiceUnavailableException('Google Business Profile media services are unavailable');
    }
    if (!options.confirmed) {
      throw new BadRequestException('Explicit confirmation is required before publishing an image to Google Business Profile');
    }
    await this.emergencyStop.assertNotStopped();
    await assertFeaturePublishingEnabled(this.db, 'media', this.configService);

    const ctx = await resolveAuthorizedGbpLocationContext(this.db, this.oauthService, org, loc);
    const asset = await this.db.mediaAsset.findFirst({
      where: { id: assetId, organizationId: org, locationId: loc },
    });
    if (!asset) throw new NotFoundException('Media asset not found for this business and location');

    const meta = (asset.metadata || {}) as Data;
    const approvalStatus = String(meta.approvalStatus || 'DRAFT');
    if (!options.directlyAuthorized && approvalStatus !== 'APPROVED') {
      throw new ForbiddenException(
        'Direct media publishing without approval is restricted to SUPER_ADMIN. Submit this asset and obtain approval before publishing.',
      );
    }
    if (meta.publishStatus === 'PUBLISHED' && meta.googleMediaName) {
      throw new ConflictException('This asset has already been published to Google Business Profile');
    }
    if (meta.publishStatus === 'PUBLISHING') {
      throw new ConflictException('This asset is currently being uploaded to Google Business Profile');
    }

    const isVideo = Boolean(asset.mimeType?.startsWith('video/'));
    const googleCategory = normalizeGoogleMediaCategory(options.category || meta.googleCategory || meta.category);
    if (isVideo && GBP_PHOTO_ONLY_CATEGORIES.has(googleCategory)) {
      throw new BadRequestException(
        `Google Business Profile only accepts photos for the ${googleCategory} category. Choose Work, Exterior, Interior, Team, or Additional for videos.`,
      );
    }
    if (isVideo && asset.size > GBP_MEDIA_CAPABILITIES.locationMedia.maxVideoBytes) {
      throw new BadRequestException('Video exceeds the 75 MB Google Business Profile limit.');
    }

    // Mark asset as PUBLISHING to prevent duplicate concurrent uploads to Google
    await this.db.mediaAsset.update({
      where: { id: asset.id },
      data: {
        metadata: json({
          ...meta,
          googleCategory,
          publishStatus: 'PUBLISHING',
          lastPublishError: null,
          lastErrorCategory: null,
        }),
      },
    });

    try {
      const bytes = await this.storage.getObject(asset.storageKey, meta.publicUrl);
      const startRes = await this.apiClient.startMediaUpload(
        ctx.auth,
        ctx.googleAccount.accountResourceName,
        ctx.location.googleLocationId,
      );
      if (!startRes.resourceName) {
        throw new BadRequestException('Google media:startUpload did not return a dataRef resourceName');
      }
      await this.apiClient.uploadMediaBytes(ctx.auth, startRes.resourceName, bytes, asset.mimeType);

      const created = await this.apiClient.createMediaItem(
        ctx.auth,
        ctx.googleAccount.accountResourceName,
        ctx.location.googleLocationId,
        {
          mediaFormat: isVideo ? 'VIDEO' : 'PHOTO',
          locationAssociation: { category: googleCategory },
          description: asset.filename,
          dataRef: { resourceName: startRes.resourceName },
        },
      );
      if (!created.name) {
        throw new BadRequestException('Google media.create did not return a media resource name');
      }

      // Independent remote verification through Google media listing / read
      let verifiedItem: Awaited<ReturnType<GbpApiClientService['getMediaItem']>> | null = null;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          const listed = await this.apiClient.listMedia(
            ctx.auth,
            ctx.googleAccount.accountResourceName,
            ctx.location.googleLocationId,
          );
          verifiedItem = listed.find((m) => m.name === created.name) ?? null;
          if (verifiedItem) break;
        } catch {
          // retry once
        }
        if (attempt === 0) await new Promise((r) => setTimeout(r, 500));
      }

      const mediaRes = verifiedItem ?? created;
      const now = new Date();
      const gMedia = await this.db.businessMedia.upsert({
        where: {
          locationId_googleMediaName: {
            locationId: loc,
            googleMediaName: mediaRes.name!,
          },
        },
        create: {
          organizationId: org,
          locationId: loc,
          googleMediaName: mediaRes.name!,
          mediaFormat: mediaRes.mediaFormat || (isVideo ? 'VIDEO' : 'PHOTO'),
          category: mediaRes.locationAssociation?.category || googleCategory,
          googleUrl: mediaRes.googleUrl ?? null,
          thumbnailUrl: mediaRes.thumbnailUrl ?? null,
          description: mediaRes.description || asset.filename,
          widthPx: mediaRes.dimensions?.widthPixels ?? null,
          heightPx: mediaRes.dimensions?.heightPixels ?? null,
          googleCreatedAt: mediaRes.createTime ? new Date(mediaRes.createTime) : now,
          contentCachedAt: now,
        },
        update: {
          category: mediaRes.locationAssociation?.category || googleCategory,
          googleUrl: mediaRes.googleUrl ?? undefined,
          thumbnailUrl: mediaRes.thumbnailUrl ?? undefined,
          contentCachedAt: now,
        },
      });

      const updatedAsset = await this.db.mediaAsset.update({
        where: { id: asset.id },
        data: {
          metadata: json({
            ...meta,
            googleCategory,
            publishStatus: verifiedItem ? 'PUBLISHED' : 'PUBLISHED_UNVERIFIED',
            lastPublishError: null,
            lastErrorCategory: null,
            googleMediaName: mediaRes.name,
            googleUrl: mediaRes.googleUrl ?? null,
            thumbnailUrl: mediaRes.thumbnailUrl ?? null,
            publishedAt: now.toISOString(),
            remoteVerifiedAt: verifiedItem ? now.toISOString() : null,
            googleResponse: sanitizeGoogleApiResponse(mediaRes as Record<string, any>),
            history: [
              ...(meta.history || []),
              {
                action: verifiedItem
                  ? `Published ${isVideo ? 'video' : 'photo'} to Google (${googleCategory}) & remotely verified`
                  : `Uploaded ${isVideo ? 'video' : 'photo'} to Google (${googleCategory})`,
                googleMediaName: mediaRes.name,
                at: now.toISOString(),
              },
            ],
          }),
        },
      });

      if (this.auditService) {
        await this.auditService.record({
          actorType: options.actorAdminId ? AuditActorType.PLATFORM_ADMIN : AuditActorType.USER,
          platformAdminId: options.actorAdminId,
          userId: options.actorUserId,
          organizationId: org,
          action: 'GBP_MEDIA_PUBLISHED',
          resourceType: 'MediaAsset',
          resourceId: asset.id,
          metadata: {
            locationId: loc,
            mediaFormat: isVideo ? 'VIDEO' : 'PHOTO',
            googleMediaName: mediaRes.name,
            googleUrl: mediaRes.googleUrl ?? null,
            googleCategory,
            remoteVerified: Boolean(verifiedItem),
          },
        });
      }
      await invalidateAnalyticsCache(this.redis);
      return {
        asset: updatedAsset,
        googleMedia: gMedia,
        verified: Boolean(verifiedItem),
        googleResponse: sanitizeGoogleApiResponse(mediaRes as Record<string, any>),
      };
    } catch (err) {
      const parsed = parseGoogleApiError(err);
      const message = err instanceof Error ? err.message : parsed.message;
      await this.db.mediaAsset.update({
        where: { id: asset.id },
        data: {
          metadata: json({
            ...meta,
            googleCategory,
            publishStatus: 'FAILED',
            lastPublishError: message,
            lastErrorCategory: parsed.category,
            history: [
              ...(meta.history || []),
              {
                action: `Google media publishing failed (${parsed.category})`,
                error: message,
                at: new Date().toISOString(),
              },
            ],
          }),
        },
      });
      await invalidateAnalyticsCache(this.redis);
      if (parsed.isAuthRevoked) {
        throw new ForbiddenException('Google authorization expired or was revoked. Reconnect your Google account before publishing media.');
      }
      if (parsed.isQuotaZero || parsed.isQuotaZeroOrDisabled || parsed.statusCode === 403) {
        throw new ForbiddenException(`Google denied media upload (${parsed.category}): ${parsed.message}`);
      }
      if (parsed.isRateLimited || parsed.isTransient) {
        throw new ServiceUnavailableException(`Google Business Profile API temporarily unavailable (${parsed.category}): ${parsed.message}`);
      }
      if (err instanceof BadRequestException || err instanceof ForbiddenException || err instanceof ServiceUnavailableException) {
        throw err;
      }
      throw new BadRequestException(message);
    }
  }

  async deleteGoogleMediaAsset(
    org: string,
    loc: string,
    assetId: string,
    options: { confirmed?: boolean; actorAdminId?: string; actorUserId?: string },
  ) {
    if (!this.emergencyStop || !this.apiClient || !this.oauthService) {
      throw new ServiceUnavailableException('Google Business Profile media services are unavailable');
    }
    if (!options.confirmed) {
      throw new BadRequestException('Explicit confirmation is required before deleting media from Google');
    }
    await this.emergencyStop.assertNotStopped();
    await assertFeaturePublishingEnabled(this.db, 'media', this.configService);

    const asset = await this.db.mediaAsset.findFirst({
      where: { id: assetId, organizationId: org, locationId: loc },
    });
    if (!asset) throw new NotFoundException('Media asset not found');
    const meta = (asset.metadata || {}) as Data;
    const googleMediaName = String(meta.googleMediaName || '').trim();
    if (!googleMediaName.startsWith('accounts/')) {
      throw new BadRequestException('Media asset is not linked to a published Google media resource');
    }

    const ctx = await resolveAuthorizedGbpLocationContext(this.db, this.oauthService, org, loc);
    await this.apiClient.deleteMediaItem(ctx.auth, googleMediaName);
    await this.db.businessMedia.deleteMany({
      where: { organizationId: org, locationId: loc, googleMediaName },
    });
    const updated = await this.db.mediaAsset.update({
      where: { id: asset.id },
      data: {
        metadata: json({
          ...meta,
          publishStatus: 'DELETED_FROM_GOOGLE',
          googleMediaName: null,
          googleUrl: null,
          thumbnailUrl: null,
          history: [
            ...(meta.history || []),
            { action: 'Deleted photo from Google Business Profile', at: new Date().toISOString() },
          ],
        }),
      },
    });
    await invalidateAnalyticsCache(this.redis);
    return { deleted: true, googleMediaName, asset: updated };
  }
}
