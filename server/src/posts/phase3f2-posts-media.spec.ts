import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { QuotaExceededException } from '../common/exceptions/app.exceptions.js';
import {
  GoogleConnectionStatus,
  OrganizationStatus,
  UsageMetricType,
} from '../generated/prisma/enums.js';
import { LocalAssetStorage } from './asset-storage.service.js';
import { buildGoogleLocalPostPayload } from './gbp-posts-media.util.js';
import {
  detectStudioVideoFormat,
  MAX_MEDIA_UPLOAD_BYTES,
  MAX_VIDEO_UPLOAD_BYTES,
  MediaControllerBase,
  validateStudioImageBuffer,
  validateStudioMediaBuffer,
} from './media.controller.js';
import { normalizeGoogleMediaCategory, PostsService } from './posts.service.js';

function makeMp4Buffer(size = 32, brand = 'isom'): Buffer {
  const b = Buffer.alloc(size);
  b.write('ftyp', 4, 'ascii');
  b.write(brand.padEnd(4, ' ').slice(0, 4), 8, 'ascii');
  return b;
}

function makeWebmBuffer(size = 32): Buffer {
  const b = Buffer.alloc(size);
  b[0] = 0x1a;
  b[1] = 0x45;
  b[2] = 0xdf;
  b[3] = 0xa3;
  b.write('webm', 16, 'ascii');
  return b;
}

function makePngBuffer(size = 24): Buffer {
  const b = Buffer.alloc(size);
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(b, 0);
  return b;
}

describe('Phase 3F.2 — Posts & Media Studio Enhancements', () => {
  let posts: Map<string, any>;
  let assets: Map<string, any>;
  let businessMedia: any[];
  let configs: Map<string, any>;
  let audits: any[];
  let queueMock: any;
  let usageMock: any;
  let geminiMock: any;
  let apiClientMock: any;
  let oauthMock: any;
  let prismaMock: any;
  let service: PostsService;
  let mediaController: MediaControllerBase;

  beforeEach(() => {
    posts = new Map();
    assets = new Map();
    businessMedia = [];
    configs = new Map([
      ['publishing.live_posts_enabled', { value: JSON.stringify({ enabled: true }) }],
      ['publishing.live_media_enabled', { value: JSON.stringify({ enabled: true }) }],
      ['publishing.live_scheduled_posts_enabled', { value: JSON.stringify({ enabled: true }) }],
    ]);
    audits = [];

    const org = { id: 'org-1', name: 'Meridian Cafe', status: OrganizationStatus.ACTIVE };
    const loc = {
      id: 'loc-1',
      organizationId: 'org-1',
      name: 'Main Branch',
      googleLocationId: '1001',
      googleResourceName: 'locations/1001',
      isActive: true,
      googleAccount: {
        id: 'ga-1',
        organizationId: 'org-1',
        accountResourceName: 'accounts/2001',
        googleEmail: 'owner@meridian.example',
        googleConnection: {
          id: 'gc-1',
          organizationId: 'org-1',
          status: GoogleConnectionStatus.ACTIVE,
          googleEmail: 'owner@meridian.example',
        },
      },
    };

    prismaMock = {
      platformConfig: {
        findUnique: vi.fn(async ({ where }: any) => configs.get(where.key) ?? null),
      },
      organization: {
        findUnique: vi.fn(async ({ where }: any) => (where.id === 'org-1' ? org : null)),
        findFirst: vi.fn(async ({ where }: any) => (where.id === 'org-1' ? org : null)),
        findUniqueOrThrow: vi.fn(async () => ({ name: org.name })),
      },
      businessBrandProfile: {
        findUnique: vi.fn(async () => ({ data: { tone: 'Warm' } })),
      },
      location: {
        findFirst: vi.fn(async ({ where }: any) =>
          where.id === 'loc-1' && where.organizationId === 'org-1' ? loc : null,
        ),
      },
      businessPost: {
        findMany: vi.fn(async ({ where }: any) =>
          [...posts.values()].filter(
            (p) => p.organizationId === where.organizationId && p.locationId === where.locationId,
          ),
        ),
        findFirst: vi.fn(async ({ where }: any) => {
          const p = posts.get(where.id);
          return p && p.organizationId === where.organizationId && p.locationId === where.locationId ? p : null;
        }),
        findUnique: vi.fn(async ({ where }: any) => posts.get(where.id) ?? null),
        update: vi.fn(async ({ where, data }: any) => {
          const next = { ...posts.get(where.id), ...data };
          posts.set(where.id, next);
          return next;
        }),
        updateMany: vi.fn(async ({ where, data }: any) => {
          const p = posts.get(where.id);
          if (!p || p.state !== where.state) return { count: 0 };
          posts.set(where.id, { ...p, ...data });
          return { count: 1 };
        }),
      },
      mediaAsset: {
        findMany: vi.fn(async ({ where }: any) =>
          [...assets.values()].filter(
            (a) => a.organizationId === where.organizationId && a.locationId === where.locationId,
          ),
        ),
        findFirst: vi.fn(async ({ where }: any) => {
          const a = assets.get(where.id);
          if (!a) return null;
          if (where.organizationId && a.organizationId !== where.organizationId) return null;
          if (where.locationId && a.locationId !== where.locationId) return null;
          return a;
        }),
        update: vi.fn(async ({ where, data }: any) => {
          const next = { ...assets.get(where.id), ...data };
          assets.set(where.id, next);
          return next;
        }),
      },
      businessMedia: {
        findMany: vi.fn(async () => businessMedia),
        upsert: vi.fn(async ({ create }: any) => {
          const row = { id: 'bm-1', ...create };
          businessMedia.push(row);
          return row;
        }),
      },
      auditLog: {
        create: vi.fn(async ({ data }: any) => {
          audits.push(data);
          return data;
        }),
      },
    };

    const existingJob = { remove: vi.fn(async () => undefined) };
    queueMock = {
      getJob: vi.fn(async () => existingJob),
      add: vi.fn(async () => undefined),
    };

    usageMock = {
      reserveQuota: vi.fn(async () => ({ reserved: true, deduplicated: false })),
      settleOrChargeReservation: vi.fn(async () => ({ settled: true, alreadySettled: false })),
      releaseQuotaReservation: vi.fn(async () => ({ released: true, refundedQuantity: 1 })),
    };

    geminiMock = {
      generatePostContent: vi.fn(async () => ({
        caption: 'Fresh seasonal blend available today.',
        alternatives: ['Try our new seasonal pour.'],
        ctaSuggestions: ['LEARN_MORE'],
      })),
    };

    apiClientMock = {
      startMediaUpload: vi.fn(async () => ({ resourceName: 'ref-video-1' })),
      uploadMediaBytes: vi.fn(async () => undefined),
      createMediaItem: vi.fn(async (_auth, _acc, _loc, body) => ({
        name: 'accounts/2001/locations/1001/media/V1',
        mediaFormat: body.mediaFormat,
        locationAssociation: body.locationAssociation,
        googleUrl: 'https://lh3.googleusercontent.com/v/V1',
      })),
      listMedia: vi.fn(async () => [
        {
          name: 'accounts/2001/locations/1001/media/V1',
          mediaFormat: 'VIDEO',
          locationAssociation: { category: 'AT_WORK' },
          googleUrl: 'https://lh3.googleusercontent.com/v/V1',
        },
      ]),
      createLocalPost: vi.fn(),
      getLocalPost: vi.fn(),
    };

    oauthMock = {
      getAuthorizedClient: vi.fn(async () => ({ credentials: { access_token: 'mock' } })),
    };

    const storageMock = Object.assign(new LocalAssetStorage(), {
      getObject: vi.fn(async () => makeMp4Buffer()),
    });
    const permissionsMock = {
      assertPlatformAccess: vi.fn(async () => undefined),
      assertTenantPermissions: vi.fn(async () => undefined),
    };
    const policyMock = {
      resolveLocationAccessScope: vi.fn(async () => ({
        unrestricted: false,
        allowedLocationIds: ['loc-1'],
      })),
    };
    const configServiceMock = {
      get: vi.fn((k: string) => (k === 'LIVE_GBP_PUBLISH_ENABLED' ? 'true' : undefined)),
    };
    const emergencyMock = {
      getStatus: vi.fn(async () => ({ active: false, verified: true, reason: null })),
      assertNotStopped: vi.fn(async () => undefined),
    };

    service = new PostsService(
      queueMock,
      policyMock as any,
      prismaMock,
      permissionsMock as any,
      geminiMock,
      storageMock,
      {} as any,
      undefined,
      configServiceMock as any,
      emergencyMock as any,
      apiClientMock,
      oauthMock,
      undefined,
      usageMock,
    );
    mediaController = new MediaControllerBase(service);
  });

  it('validates image and video uploads accurately including size and container checks', () => {
    expect(validateStudioMediaBuffer(makePngBuffer())).toEqual({
      mime: 'image/png',
      mediaFormat: 'PHOTO',
    });
    expect(validateStudioMediaBuffer(makeMp4Buffer(32, 'isom'))).toEqual({
      mime: 'video/mp4',
      mediaFormat: 'VIDEO',
    });
    expect(validateStudioMediaBuffer(makeMp4Buffer(32, 'qt  '))).toEqual({
      mime: 'video/quicktime',
      mediaFormat: 'VIDEO',
    });
    expect(validateStudioMediaBuffer(makeWebmBuffer())).toEqual({
      mime: 'video/webm',
      mediaFormat: 'VIDEO',
    });

    expect(detectStudioVideoFormat(makeMp4Buffer(32, 'avif'))).toBeNull();
    expect(detectStudioVideoFormat(makeMp4Buffer(32, 'heic'))).toBeNull();
    expect(() => validateStudioImageBuffer(Buffer.alloc(0))).toThrow(BadRequestException);
    expect(() => validateStudioImageBuffer(Buffer.from('<svg></svg>'))).toThrow(/SVG/);
    expect(() => validateStudioImageBuffer(makePngBuffer(MAX_MEDIA_UPLOAD_BYTES + 1))).toThrow(/5 MB/);
    expect(() => validateStudioMediaBuffer(makeMp4Buffer(MAX_VIDEO_UPLOAD_BYTES + 1))).toThrow(/75 MB/);
  });

  it('normalizes all 8 required media categories cleanly', () => {
    expect(normalizeGoogleMediaCategory('Work')).toBe('AT_WORK');
    expect(normalizeGoogleMediaCategory('Exterior')).toBe('EXTERIOR');
    expect(normalizeGoogleMediaCategory('Interior')).toBe('INTERIOR');
    expect(normalizeGoogleMediaCategory('Team')).toBe('TEAMS');
    expect(normalizeGoogleMediaCategory('Additional')).toBe('ADDITIONAL');
    expect(normalizeGoogleMediaCategory('Cover')).toBe('COVER');
    expect(normalizeGoogleMediaCategory('Profile')).toBe('PROFILE');
    expect(normalizeGoogleMediaCategory('Logo')).toBe('LOGO');
  });

  it('enforces restricted location access with 403 ForbiddenException', async () => {
    await expect(
      service.access(
        {
          user: { id: 'u-1' },
          organizationContext: { organizationId: 'org-1', role: 'STAFF' },
        } as any,
        'org-1',
        'loc-unassigned',
        'media.view',
      ),
    ).rejects.toThrow(ForbiddenException);

    await expect(
      service.access(
        {
          user: { id: 'u-1' },
          organizationContext: { organizationId: 'org-other', role: 'OWNER' },
        } as any,
        'org-1',
        'loc-1',
        'posts.view',
      ),
    ).rejects.toThrow(ForbiddenException);
  });

  it('deduplicates scheduled BullMQ jobs and records FAILED state when scheduled publishing fails early', async () => {
    const scheduledAt = new Date(Date.now() + 3600_000);
    const jobId = await service.enqueuePost('post-1', scheduledAt, 'old-job-id');
    expect(queueMock.getJob).toHaveBeenCalledWith('old-job-id');
    expect(queueMock.add).toHaveBeenCalledWith(
      'publish',
      { id: 'post-1', at: scheduledAt.toISOString() },
      expect.objectContaining({ jobId }),
    );

    posts.set('post-sched', {
      id: 'post-sched',
      organizationId: 'org-1',
      locationId: 'loc-1',
      state: 'SCHEDULED',
      scheduledAt,
      summary: 'Scheduled update',
      topicType: 'UPDATE',
      studioData: { history: [] },
    });
    oauthMock.getAuthorizedClient.mockRejectedValueOnce(
      Object.assign(new Error('invalid_grant'), { response: { status: 401 } }),
    );

    await service.executePost('post-sched', scheduledAt.toISOString());
    const updated = posts.get('post-sched');
    expect(updated.state).toBe('FAILED');
    expect(updated.studioData.lastErrorCategory).toBe('AUTH_REVOKED');
    expect(updated.studioData.lastPublishError).toContain('invalid_grant');
  });

  it('validates offer/event fields, alias keys, and CTA URLs', () => {
    expect(() =>
      service.validate({
        type: 'UPDATE',
        caption: 'Valid caption',
        cta: 'LEARN_MORE',
        ctaUrl: 'javascript:alert(1)',
      }),
    ).toThrow(BadRequestException);

    expect(() =>
      service.validate({
        type: 'OFFER',
        caption: 'Holiday promo',
        title: 'Save big',
        startsAt: '2026-12-20T10:00',
        endsAt: '2026-12-25T10:00',
        redemptionUrl: 'ftp://invalid.example',
      }),
    ).toThrow(BadRequestException);

    const payload = buildGoogleLocalPostPayload({
      topicType: 'OFFER',
      summary: 'Holiday promo',
      studioData: {
        title: 'Save big',
        startsAt: '2026-12-20T10:00',
        endsAt: '2026-12-25T10:00',
        timezone: 'Asia/Kolkata',
        couponCode: 'HOLIDAY10',
        termsConditions: 'One per customer',
        redeemOnlineUrl: 'https://meridian.example/redeem',
      },
    });
    expect(payload.offer).toEqual({
      couponCode: 'HOLIDAY10',
      termsConditions: 'One per customer',
      redeemOnlineUrl: 'https://meridian.example/redeem',
    });
  });

  it('enforces AI quota reservation, settlement, refund on failure, and exhaustion', async () => {
    const res = await service.generatePostAiWithQuota('org-1', {
      action: 'Generate caption',
      idempotencyKey: 'idem-1',
    });
    expect(res.caption).toContain('Fresh seasonal blend');
    expect(usageMock.reserveQuota).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: 'org-1',
        metricType: UsageMetricType.AI_RESPONSES_GENERATED,
        reservationId: 'idem-1',
      }),
    );
    expect(usageMock.settleOrChargeReservation).toHaveBeenCalledTimes(1);

    geminiMock.generatePostContent.mockRejectedValueOnce(new ServiceUnavailableException('Gemini busy'));
    await expect(
      service.generatePostAiWithQuota('org-1', { action: 'Regenerate', idempotencyKey: 'idem-2' }),
    ).rejects.toThrow(ServiceUnavailableException);
    expect(usageMock.releaseQuotaReservation).toHaveBeenCalledWith('idem-2', 'Gemini busy');

    usageMock.reserveQuota.mockRejectedValueOnce(
      new QuotaExceededException(UsageMetricType.AI_RESPONSES_GENERATED, 10),
    );
    await expect(
      service.generatePostAiWithQuota('org-1', { action: 'Rewrite', idempotencyKey: 'idem-3' }),
    ).rejects.toThrow(QuotaExceededException);
  });

  it('blocks unsupported video usage in localPosts and photo-only GBP categories, while supporting gallery video publishing', async () => {
    assets.set('vid-1', {
      id: 'vid-1',
      organizationId: 'org-1',
      locationId: 'loc-1',
      filename: 'tour.mp4',
      mimeType: 'video/mp4',
      size: 2048,
      storageKey: 'vid-key-1',
      createdAt: new Date(),
      metadata: { category: 'Work', source: 'UPLOAD', publishStatus: 'NOT_PUBLISHED' },
    });

    await expect(service.validateAsset('org-1', 'loc-1', { assetId: 'vid-1' })).rejects.toThrow(
      /not supported in localPosts API/i,
    );

    await expect(
      service.publishMediaAssetToGoogle('org-1', 'loc-1', 'vid-1', {
        category: 'Cover',
        confirmed: true,
        directlyAuthorized: true,
      }),
    ).rejects.toThrow(/only accepts photos for the COVER category/i);

    const published = await service.publishMediaAssetToGoogle('org-1', 'loc-1', 'vid-1', {
      category: 'Work',
      confirmed: true,
      directlyAuthorized: true,
    });
    expect(published.verified).toBe(true);
    expect(apiClientMock.createMediaItem).toHaveBeenCalledWith(
      expect.anything(),
      'accounts/2001',
      '1001',
      expect.objectContaining({
        mediaFormat: 'VIDEO',
        locationAssociation: { category: 'AT_WORK' },
      }),
    );

    // Concurrent PUBLISHING lock prevents duplicate upload
    assets.set('vid-busy', {
      ...assets.get('vid-1'),
      id: 'vid-busy',
      metadata: { publishStatus: 'PUBLISHING' },
    });
    await expect(
      service.publishMediaAssetToGoogle('org-1', 'loc-1', 'vid-busy', {
        category: 'Work',
        confirmed: true,
        directlyAuthorized: true,
      }),
    ).rejects.toThrow(ConflictException);
  });

  it('computes category-wise media counts, filters by mediaType, sorts, and paginates', async () => {
    assets.set('a1', {
      id: 'a1',
      organizationId: 'org-1',
      locationId: 'loc-1',
      filename: 'b-exterior.png',
      mimeType: 'image/png',
      size: 1000,
      storageKey: 'k1',
      createdAt: new Date('2026-12-01T00:00:00Z'),
      metadata: { category: 'Exterior', source: 'UPLOAD' },
    });
    assets.set('a2', {
      id: 'a2',
      organizationId: 'org-1',
      locationId: 'loc-1',
      filename: 'a-work.mp4',
      mimeType: 'video/mp4',
      size: 5000,
      storageKey: 'k2',
      createdAt: new Date('2026-12-02T00:00:00Z'),
      metadata: { category: 'Work', source: 'UPLOAD' },
    });
    assets.set('a3', {
      id: 'a3',
      organizationId: 'org-1',
      locationId: 'loc-1',
      filename: 'c-team.png',
      mimeType: 'image/png',
      size: 3000,
      storageKey: 'k3',
      createdAt: new Date('2026-12-03T00:00:00Z'),
      metadata: { category: 'Team', source: 'UPLOAD' },
    });

    const listRes = await mediaController.list(
      { platformAdmin: { id: 'admin-1', role: 'SUPER_ADMIN' } } as any,
      'org-1',
      'loc-1',
      { mediaType: 'PHOTO', sort: 'size', page: 1, pageSize: 1 },
    );

    expect(listRes.stats.total).toBe(3);
    expect(listRes.stats.photos).toBe(2);
    expect(listRes.stats.videos).toBe(1);
    expect(listRes.stats.categoryCounts.Exterior).toBe(1);
    expect(listRes.stats.categoryCounts.Work).toBe(1);
    expect(listRes.stats.categoryCounts.Team).toBe(1);
    expect(listRes.stats.categoryCounts.Cover).toBe(0);
    expect(listRes.pagination).toEqual({ page: 1, pageSize: 1, total: 2, totalPages: 2 });
    expect(listRes.items[0].id).toBe('a3');
  });

  it('routes Cloudinary video uploads and deletes to the /video/ endpoint', async () => {
    const prev = {
      MEDIA_STORAGE_PROVIDER: process.env.MEDIA_STORAGE_PROVIDER,
      CLOUDINARY_CLOUD_NAME: process.env.CLOUDINARY_CLOUD_NAME,
      CLOUDINARY_API_KEY: process.env.CLOUDINARY_API_KEY,
      CLOUDINARY_API_SECRET: process.env.CLOUDINARY_API_SECRET,
    };
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    try {
      process.env.MEDIA_STORAGE_PROVIDER = 'cloudinary';
      process.env.CLOUDINARY_CLOUD_NAME = 'demo';
      process.env.CLOUDINARY_API_KEY = 'key';
      process.env.CLOUDINARY_API_SECRET = 'secret';

      const storage = new LocalAssetStorage();
      fetchSpy.mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            secure_url: 'https://res.cloudinary.com/demo/video/upload/v1/tour.mp4',
            public_id: 'meridian-studio/org-1/loc-1/k-vid',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      );
      const videoKey = '11111111-2222-3333-4444-555555555555';
      await storage.putObject(videoKey, makeMp4Buffer(), {
        mimeType: 'video/mp4',
        filename: 'tour.mp4',
        organizationId: 'org-1',
        locationId: 'loc-1',
      });
      expect(fetchSpy.mock.calls[0]?.[0]).toBe('https://api.cloudinary.com/v1_1/demo/video/upload');

      fetchSpy.mockResolvedValueOnce(
        new Response(JSON.stringify({ result: 'ok' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );
      await storage.deleteObject(videoKey, {
        storageProvider: 'cloudinary',
        publicId: `meridian-studio/org-1/loc-1/${videoKey}`,
        mimeType: 'video/mp4',
      });
      expect(fetchSpy.mock.calls[1]?.[0]).toBe('https://api.cloudinary.com/v1_1/demo/video/destroy');
    } finally {
      fetchSpy.mockRestore();
      for (const [k, v] of Object.entries(prev)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });
});
