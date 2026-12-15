import { BadRequestException, ConflictException, ForbiddenException, ServiceUnavailableException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { validateEnv } from '../config/env.validation.js';
import { GoogleConnectionStatus, OrganizationStatus } from '../generated/prisma/enums.js';
import { LocalAssetStorage } from './asset-storage.service.js';
import {
  buildGoogleLocalPostPayload,
  mapMeridianTopicTypeToGoogle,
  normalizeGoogleLanguageCode,
} from './gbp-posts-media.util.js';
import { readFeaturePublishingGate } from '../automation/live-publishing-controls.util.js';
import { PostsService } from './posts.service.js';

describe('Real GBP Posts, Media & Safety Controls', () => {
  let posts: Map<string, any>;
  let assets: Map<string, any>;
  let businessMedia: Map<string, any>;
  let configs: Map<string, any>;
  let orgs: Map<string, any>;
  let locations: Map<string, any>;
  let audits: any[];
  let emergencyStopActive: boolean;

  let prismaMock: any;
  let apiClientMock: any;
  let oauthMock: any;
  let emergencyMock: any;
  let auditMock: any;
  let storageMock: any;
  let service: PostsService;

  beforeEach(() => {
    posts = new Map();
    assets = new Map();
    businessMedia = new Map();
    configs = new Map();
    orgs = new Map([
      ['org-active', { id: 'org-active', name: 'Dousoft', status: OrganizationStatus.ACTIVE }],
      ['org-other', { id: 'org-other', name: 'Other Corp', status: OrganizationStatus.ACTIVE }],
      ['org-archived', { id: 'org-archived', name: 'Puma', status: OrganizationStatus.ARCHIVED }],
    ]);
    locations = new Map([
      [
        'loc-1',
        {
          id: 'loc-1',
          organizationId: 'org-active',
          name: 'Dousoft HQ',
          googleLocationId: '125948937097814263',
          googleResourceName: 'locations/125948937097814263',
          isActive: true,
          googleAccount: {
            id: 'gacc-1',
            organizationId: 'org-active',
            accountResourceName: 'accounts/118134791745013134914',
            googleEmail: 'owner@dousoft.example',
            googleConnection: {
              id: 'gconn-1',
              organizationId: 'org-active',
              status: GoogleConnectionStatus.ACTIVE,
              googleEmail: 'owner@dousoft.example',
            },
          },
        },
      ],
    ]);
    audits = [];
    emergencyStopActive = false;

    posts.set('post-1', {
      id: 'post-1',
      organizationId: 'org-active',
      locationId: 'loc-1',
      googlePostName: 'local-draft/post-1',
      topicType: 'UPDATE',
      state: 'APPROVED',
      summary: 'New cloud engineering services at Dousoft.',
      languageCode: 'English',
      demoPublished: false,
      scheduledAt: null,
      updatedAt: new Date(),
      studioData: {
        type: 'UPDATE',
        caption: 'New cloud engineering services at Dousoft.',
        cta: 'LEARN_MORE',
        ctaUrl: 'https://dousoft.example/services',
        language: 'English',
        timezone: 'Asia/Kolkata',
        history: [{ action: 'Created draft', at: '2026-12-15T00:00:00Z' }],
      },
    });

    assets.set('asset-1', {
      id: 'asset-1',
      organizationId: 'org-active',
      locationId: 'loc-1',
      filename: 'dousoft-office.png',
      mimeType: 'image/png',
      size: 128,
      storageKey: 'abc-123',
      metadata: {
        category: 'Exterior',
        source: 'UPLOAD',
        publishStatus: 'NOT_PUBLISHED',
      },
    });

    prismaMock = {
      platformConfig: {
        findUnique: vi.fn(async ({ where }: any) => configs.get(where.key) ?? null),
      },
      organization: {
        findUnique: vi.fn(async ({ where }: any) => orgs.get(where.id) ?? null),
        findFirst: vi.fn(async ({ where }: any) => {
          const o = orgs.get(where.id);
          return o && (!where.status || o.status === where.status) ? o : null;
        }),
      },
      location: {
        findFirst: vi.fn(async ({ where }: any) => {
          const l = locations.get(where.id);
          if (!l || l.organizationId !== where.organizationId) return null;
          if (where.isActive !== undefined && l.isActive !== where.isActive) return null;
          return l;
        }),
      },
      businessPost: {
        findFirst: vi.fn(async ({ where }: any) => {
          const p = posts.get(where.id);
          if (!p || p.organizationId !== where.organizationId || p.locationId !== where.locationId) return null;
          return p;
        }),
        findUnique: vi.fn(async ({ where }: any) => posts.get(where.id) ?? null),
        updateMany: vi.fn(async ({ where, data }: any) => {
          const p = posts.get(where.id);
          if (!p || p.state !== where.state) return { count: 0 };
          posts.set(p.id, { ...p, ...data });
          return { count: 1 };
        }),
        update: vi.fn(async ({ where, data }: any) => {
          const p = posts.get(where.id);
          const next = { ...p, ...data };
          posts.set(p.id, next);
          return next;
        }),
        delete: vi.fn(async ({ where }: any) => {
          const p = posts.get(where.id);
          posts.delete(where.id);
          return p;
        }),
      },
      mediaAsset: {
        findFirst: vi.fn(async ({ where }: any) => {
          const a = assets.get(where.id);
          if (!a || a.organizationId !== where.organizationId || a.locationId !== where.locationId) return null;
          return a;
        }),
        update: vi.fn(async ({ where, data }: any) => {
          const a = assets.get(where.id);
          const next = { ...a, ...data };
          assets.set(a.id, next);
          return next;
        }),
      },
      businessMedia: {
        upsert: vi.fn(async ({ where, create, update }: any) => {
          const k = `${where.locationId_googleMediaName.locationId}:${where.locationId_googleMediaName.googleMediaName}`;
          const existing = businessMedia.get(k);
          const row = existing ? { ...existing, ...update } : { id: 'bm-1', ...create };
          businessMedia.set(k, row);
          return row;
        }),
        deleteMany: vi.fn(async ({ where }: any) => {
          const k = `${where.locationId}:${where.googleMediaName}`;
          businessMedia.delete(k);
          return { count: 1 };
        }),
      },
      auditLog: {
        create: vi.fn(async ({ data }: any) => {
          audits.push(data);
          return data;
        }),
      },
    };

    apiClientMock = {
      createLocalPost: vi.fn(async () => ({
        name: 'accounts/118134791745013134914/locations/125948937097814263/localPosts/999',
        topicType: 'STANDARD',
        state: 'LIVE',
        summary: 'New cloud engineering services at Dousoft.',
        searchUrl: 'https://local.google.com/place?id=999',
        createTime: '2026-12-15T04:00:00Z',
        updateTime: '2026-12-15T04:00:00Z',
      })),
      getLocalPost: vi.fn(async () => ({
        name: 'accounts/118134791745013134914/locations/125948937097814263/localPosts/999',
        topicType: 'STANDARD',
        state: 'LIVE',
        summary: 'New cloud engineering services at Dousoft.',
        searchUrl: 'https://local.google.com/place?id=999',
        createTime: '2026-12-15T04:00:00Z',
        updateTime: '2026-12-15T04:00:00Z',
      })),
      listLocalPosts: vi.fn(async () => []),
      patchLocalPost: vi.fn(async (_auth, name, _mask, payload) => ({
        name,
        ...payload,
        updateTime: '2026-12-15T04:10:00Z',
      })),
      deleteLocalPost: vi.fn(async () => undefined),
      startMediaUpload: vi.fn(async () => ({ resourceName: 'media-ref-1' })),
      uploadMediaBytes: vi.fn(async () => undefined),
      createMediaItem: vi.fn(async () => ({
        name: 'accounts/118134791745013134914/locations/125948937097814263/media/M123',
        mediaFormat: 'PHOTO',
        locationAssociation: { category: 'EXTERIOR' },
        googleUrl: 'https://lh3.googleusercontent.com/p/M123',
        thumbnailUrl: 'https://lh3.googleusercontent.com/p/M123=w200',
        createTime: '2026-12-15T04:05:00Z',
      })),
      listMedia: vi.fn(async () => [
        {
          name: 'accounts/118134791745013134914/locations/125948937097814263/media/M123',
          mediaFormat: 'PHOTO',
          locationAssociation: { category: 'EXTERIOR' },
          googleUrl: 'https://lh3.googleusercontent.com/p/M123',
        },
      ]),
      deleteMediaItem: vi.fn(async () => undefined),
    };

    oauthMock = {
      getAuthorizedClient: vi.fn(async () => ({ credentials: { access_token: 'mock' } })),
    };

    emergencyMock = {
      getStatus: vi.fn(async () => ({ active: emergencyStopActive, verified: true, reason: emergencyStopActive ? 'Stop active' : null })),
      assertNotStopped: vi.fn(async () => {
        if (emergencyStopActive) throw new ServiceUnavailableException('Emergency stop active');
      }),
    };

    auditMock = {
      record: vi.fn(async (entry: any) => audits.push(entry)),
    };

    storageMock = Object.assign(new LocalAssetStorage(), {
      getObject: vi.fn(async () => Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0])),
    });

    const configServiceMock = {
      get: vi.fn((k: string) => (k === 'LIVE_GBP_PUBLISH_ENABLED' ? 'true' : undefined)),
    };

    service = new PostsService(
      { add: vi.fn() } as any,
      {} as any,
      prismaMock,
      {} as any,
      {} as any,
      storageMock,
      {} as any,
      undefined,
      configServiceMock as any,
      emergencyMock,
      apiClientMock,
      oauthMock,
      auditMock,
    );
  });

  it('normalizes Google language codes and localPost payloads accurately', () => {
    expect(normalizeGoogleLanguageCode('English')).toBe('en');
    expect(mapMeridianTopicTypeToGoogle('UPDATE')).toBe('STANDARD');

    const callPost = buildGoogleLocalPostPayload({
      topicType: 'UPDATE',
      summary: 'Call Dousoft today',
      languageCode: 'English',
      studioData: { cta: 'CALL' },
    });
    expect(callPost.callToAction).toEqual({ actionType: 'CALL' });

    const offerPost = buildGoogleLocalPostPayload(
      {
        topicType: 'OFFER',
        summary: '20% off audits',
        languageCode: 'en',
        studioData: {
          type: 'OFFER',
          title: 'Winter Offer',
          startsAt: '2026-12-20T09:00',
          endsAt: '2026-12-25T18:00',
          timezone: 'Asia/Kolkata',
          coupon: 'WINTER20',
          redemptionUrl: 'https://dousoft.example/offer',
          terms: 'Valid on annual plans.',
          cta: 'LEARN_MORE',
          ctaUrl: 'https://dousoft.example/offer',
        },
      },
      'https://lh3.googleusercontent.com/p/M123',
    );
    expect(offerPost.topicType).toBe('OFFER');
    expect(offerPost.event).toBeTruthy();
    expect(offerPost.offer).toEqual({
      couponCode: 'WINTER20',
      redeemOnlineUrl: 'https://dousoft.example/offer',
      termsConditions: 'Valid on annual plans.',
    });
    expect(offerPost.media).toEqual([
      { mediaFormat: 'PHOTO', sourceUrl: 'https://lh3.googleusercontent.com/p/M123' },
    ]);
  });

  it('fails closed when posts gate is disabled or Emergency Stop is active', async () => {
    await expect(service.publishPostToGoogle('org-active', 'loc-1', 'post-1')).rejects.toThrow(
      ServiceUnavailableException,
    );
    expect(apiClientMock.createLocalPost).not.toHaveBeenCalled();

    configs.set('publishing.live_posts_enabled', { value: JSON.stringify({ enabled: true }) });
    emergencyStopActive = true;
    await expect(service.publishPostToGoogle('org-active', 'loc-1', 'post-1')).rejects.toThrow(
      ServiceUnavailableException,
    );
    expect(apiClientMock.createLocalPost).not.toHaveBeenCalled();
  });

  it('prevents unrelated or archived businesses from publishing through Dousoft location', async () => {
    configs.set('publishing.live_posts_enabled', { value: JSON.stringify({ enabled: true }) });
    configs.set('publishing.live_media_enabled', { value: JSON.stringify({ enabled: true }) });

    await expect(service.publishPostToGoogle('org-other', 'loc-1', 'post-1')).rejects.toThrow(
      ForbiddenException,
    );
    await expect(service.publishPostToGoogle('org-archived', 'loc-1', 'post-1')).rejects.toThrow(
      ForbiddenException,
    );
    await expect(
      service.publishMediaAssetToGoogle('org-other', 'loc-1', 'asset-1', { confirmed: true }),
    ).rejects.toThrow(ForbiddenException);
    expect(apiClientMock.createLocalPost).not.toHaveBeenCalled();
    expect(apiClientMock.startMediaUpload).not.toHaveBeenCalled();
  });

  it('publishes an approved post to Google, verifies via read-back, prevents duplicates, and supports edit/delete', async () => {
    configs.set('publishing.live_posts_enabled', { value: JSON.stringify({ enabled: true }) });

    const live = await service.publishPostToGoogle('org-active', 'loc-1', 'post-1', {
      actorAdminId: 'admin-1',
    });
    expect(live.state).toBe('LIVE');
    expect(live.demoPublished).toBe(false);
    expect(live.googlePostName).toContain('/localPosts/999');
    expect(apiClientMock.createLocalPost).toHaveBeenCalledTimes(1);
    expect(apiClientMock.getLocalPost).toHaveBeenCalledTimes(1);

    // Duplicate publish must be rejected
    await expect(service.publishPostToGoogle('org-active', 'loc-1', 'post-1')).rejects.toThrow(
      ConflictException,
    );

    // Edit published post with explicit confirmation
    await expect(
      service.editLivePostOnGoogle('org-active', 'loc-1', 'post-1', {
        type: 'UPDATE',
        caption: 'Updated Dousoft copy',
        cta: 'NONE',
        confirmed: false,
      }),
    ).rejects.toThrow(BadRequestException);

    apiClientMock.getLocalPost.mockResolvedValueOnce({
      name: 'accounts/118134791745013134914/locations/125948937097814263/localPosts/999',
      topicType: 'STANDARD',
      state: 'LIVE',
      summary: 'Updated Dousoft copy',
      updateTime: '2026-12-15T04:10:00Z',
    });

    const edited = await service.editLivePostOnGoogle('org-active', 'loc-1', 'post-1', {
      type: 'UPDATE',
      caption: 'Updated Dousoft copy',
      cta: 'NONE',
      confirmed: true,
    });
    expect(edited.summary).toBe('Updated Dousoft copy');
    expect(apiClientMock.patchLocalPost).toHaveBeenCalledTimes(1);

    // Delete published post
    const deleted = await service.deleteLivePostOnGoogle('org-active', 'loc-1', 'post-1', true);
    expect(deleted.deleted).toBe(true);
    expect(apiClientMock.deleteLocalPost).toHaveBeenCalledTimes(1);
  });

  it('allows direct publishing from a draft only when the server authorizes it', async () => {
    configs.set('publishing.live_posts_enabled', { value: JSON.stringify({ enabled: true }) });
    posts.set('post-1', { ...posts.get('post-1'), state: 'DRAFT' });

    await expect(service.publishPostToGoogle('org-active', 'loc-1', 'post-1')).rejects.toThrow(
      ConflictException,
    );
    expect(apiClientMock.createLocalPost).not.toHaveBeenCalled();

    const published = await service.publishPostToGoogle('org-active', 'loc-1', 'post-1', {
      directlyAuthorized: true,
      actorAdminId: 'admin-1',
    });
    expect(published.state).toBe('LIVE');
    expect(apiClientMock.createLocalPost).toHaveBeenCalledTimes(1);
  });

  it('marks transient createLocalPost failure for reconciliation instead of blind duplicate retry', async () => {
    configs.set('publishing.live_posts_enabled', { value: JSON.stringify({ enabled: true }) });
    apiClientMock.createLocalPost.mockRejectedValueOnce({ response: { status: 504, data: { error: { message: 'Gateway timeout' } } } });

    await expect(service.publishPostToGoogle('org-active', 'loc-1', 'post-1')).rejects.toThrow(
      BadRequestException,
    );
    expect(posts.get('post-1').state).toBe('RECONCILIATION_REQUIRED');

    // Retry while RECONCILIATION_REQUIRED is blocked until reconciled
    await expect(service.publishPostToGoogle('org-active', 'loc-1', 'post-1')).rejects.toThrow(
      ConflictException,
    );

    apiClientMock.listLocalPosts.mockResolvedValueOnce([
      {
        name: 'accounts/118134791745013134914/locations/125948937097814263/localPosts/999',
        summary: 'New cloud engineering services at Dousoft.',
        searchUrl: 'https://local.google.com/place?id=999',
      },
    ]);
    const reconciled = await service.reconcilePostWithGoogle('org-active', 'loc-1', 'post-1');
    expect(reconciled.state).toBe('LIVE');
    expect(apiClientMock.createLocalPost).toHaveBeenCalledTimes(1);
  });

  it('publishes Media Studio asset via Google startUpload -> bytes -> media.create -> listMedia verify -> delete', async () => {
    configs.set('publishing.live_media_enabled', { value: JSON.stringify({ enabled: true }) });

    await expect(
      service.publishMediaAssetToGoogle('org-active', 'loc-1', 'asset-1', { confirmed: false }),
    ).rejects.toThrow(BadRequestException);

    // Non-SUPER_ADMIN (!directlyAuthorized) cannot publish unapproved DRAFT media directly
    await expect(
      service.publishMediaAssetToGoogle('org-active', 'loc-1', 'asset-1', {
        category: 'Exterior',
        confirmed: true,
        actorUserId: 'user-1',
        directlyAuthorized: false,
      }),
    ).rejects.toThrow(ForbiddenException);

    // SUPER_ADMIN (directlyAuthorized: true) can publish DRAFT media directly without self-approval
    const res = await service.publishMediaAssetToGoogle('org-active', 'loc-1', 'asset-1', {
      category: 'Exterior',
      confirmed: true,
      actorAdminId: 'admin-1',
      directlyAuthorized: true,
    });
    expect(res.verified).toBe(true);
    expect(res.googleMedia.googleMediaName).toContain('/media/M123');
    expect(apiClientMock.startMediaUpload).toHaveBeenCalledTimes(1);
    expect(apiClientMock.uploadMediaBytes).toHaveBeenCalledTimes(1);
    expect(apiClientMock.createMediaItem).toHaveBeenCalledTimes(1);
    expect(apiClientMock.listMedia).toHaveBeenCalledTimes(1);

    // Approved media CAN be published by non-SUPER_ADMIN employee with confirmed: true
    assets.set('asset-approved', {
      ...assets.get('asset-1'),
      id: 'asset-approved',
      metadata: {
        category: 'Exterior',
        source: 'UPLOAD',
        approvalStatus: 'APPROVED',
        publishStatus: 'NOT_PUBLISHED',
      },
    });
    const approvedRes = await service.publishMediaAssetToGoogle(
      'org-active',
      'loc-1',
      'asset-approved',
      {
        category: 'Exterior',
        confirmed: true,
        actorUserId: 'user-1',
        directlyAuthorized: false,
      },
    );
    expect(approvedRes.verified).toBe(true);

    // Delete media from Google
    const del = await service.deleteGoogleMediaAsset('org-active', 'loc-1', 'asset-1', {
      confirmed: true,
    });
    expect(del.deleted).toBe(true);
    expect(apiClientMock.deleteMediaItem).toHaveBeenCalledTimes(1);
  });

  it('prevents non-SUPER_ADMIN from retrying an unapproved FAILED post and keeps Auto-Pilot disabled under local manual override', async () => {
    configs.set('publishing.live_posts_enabled', { value: JSON.stringify({ enabled: true }) });
    posts.set('post-1', {
      ...posts.get('post-1'),
      state: 'FAILED',
      studioData: {
        ...posts.get('post-1').studioData,
        history: [{ action: 'Created draft', at: '2026-12-15T00:00:00Z' }],
      },
    });

    await expect(
      service.publishPostToGoogle('org-active', 'loc-1', 'post-1', {
        actorUserId: 'user-1',
        directlyAuthorized: false,
      }),
    ).rejects.toThrow(ConflictException);

    const superRetry = await service.publishPostToGoogle('org-active', 'loc-1', 'post-1', {
      actorAdminId: 'admin-super-1',
      directlyAuthorized: true,
    });
    expect(superRetry.state).toBe('LIVE');

    const prevLive = process.env.LIVE_GBP_PUBLISH_ENABLED;
    const prevLocal = process.env.LOCAL_MANUAL_GBP_PUBLISH_ENABLED;
    const prevEnvNode = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = 'development';
      process.env.LIVE_GBP_PUBLISH_ENABLED = 'true';
      process.env.LOCAL_MANUAL_GBP_PUBLISH_ENABLED = 'true';
      configs.set('publishing.live_posts_enabled', { value: JSON.stringify({ enabled: false }) });

      const postsGate = await readFeaturePublishingGate(prismaMock, 'posts');
      const mediaGate = await readFeaturePublishingGate(prismaMock, 'media');
      const repliesGate = await readFeaturePublishingGate(prismaMock, 'reviewReplies');
      const scheduledGate = await readFeaturePublishingGate(prismaMock, 'scheduledPosts');
      const autoPilotGate = await readFeaturePublishingGate(prismaMock, 'postAutoPilot');

      expect(postsGate.effectiveEnabled).toBe(true);
      expect(mediaGate.effectiveEnabled).toBe(true);
      expect(repliesGate.effectiveEnabled).toBe(true);
      expect(scheduledGate.effectiveEnabled).toBe(false);
      expect(autoPilotGate.effectiveEnabled).toBe(false);
    } finally {
      if (prevLive === undefined) delete process.env.LIVE_GBP_PUBLISH_ENABLED;
      else process.env.LIVE_GBP_PUBLISH_ENABLED = prevLive;
      if (prevLocal === undefined) delete process.env.LOCAL_MANUAL_GBP_PUBLISH_ENABLED;
      else process.env.LOCAL_MANUAL_GBP_PUBLISH_ENABLED = prevLocal;
      if (prevEnvNode === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevEnvNode;
    }
  });

  it('supports Cloudinary scoped upload, restart HTTPS fallback getObject, destroy, and env validation', async () => {
    const prevEnv = {
      MEDIA_STORAGE_PROVIDER: process.env.MEDIA_STORAGE_PROVIDER,
      CLOUDINARY_CLOUD_NAME: process.env.CLOUDINARY_CLOUD_NAME,
      CLOUDINARY_API_KEY: process.env.CLOUDINARY_API_KEY,
      CLOUDINARY_API_SECRET: process.env.CLOUDINARY_API_SECRET,
    };
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    try {
      process.env.MEDIA_STORAGE_PROVIDER = 'cloudinary';
      process.env.CLOUDINARY_CLOUD_NAME = 'demo-cloud';
      process.env.CLOUDINARY_API_KEY = 'demo-key';
      process.env.CLOUDINARY_API_SECRET = 'demo-secret';

      const storage = new LocalAssetStorage();
      expect(storage.getDescriptor()).toEqual({
        provider: 'cloudinary',
        persistent: true,
        ephemeralWarning: null,
      });

      const key = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
      const expectedPublicId = `meridian-studio/org-active/loc-1/${key}`;
      const expectedSecureUrl = `https://res.cloudinary.com/demo-cloud/image/upload/v1/${expectedPublicId}.png`;
      const pngBytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4]);

      fetchSpy.mockResolvedValueOnce(
        new Response(
          JSON.stringify({ secure_url: expectedSecureUrl, public_id: expectedPublicId }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      );

      const stored = await storage.putObject(key, pngBytes, {
        mimeType: 'image/png',
        filename: 'office.png',
        organizationId: 'org-active',
        locationId: 'loc-1',
      });
      expect(stored.provider).toBe('cloudinary');
      expect(stored.persistent).toBe(true);
      expect(stored.publicUrl).toBe(expectedSecureUrl);
      expect(stored.publicId).toBe(expectedPublicId);
      expect(fetchSpy.mock.calls[0]?.[0]).toBe(
        'https://api.cloudinary.com/v1_1/demo-cloud/image/upload',
      );

      // Simulate fresh container after backend restart with no file on local disk
      const restartedStorage = new LocalAssetStorage();
      fetchSpy.mockResolvedValueOnce(new Response(pngBytes, { status: 200 }));
      const restored = await restartedStorage.getObject(key, stored.publicUrl);
      expect(restored.equals(pngBytes)).toBe(true);
      expect(fetchSpy.mock.calls[1]?.[0]).toBe(expectedSecureUrl);

      fetchSpy.mockResolvedValueOnce(
        new Response(JSON.stringify({ result: 'ok' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );
      await restartedStorage.deleteObject(key, {
        storageProvider: 'cloudinary',
        publicId: stored.publicId,
        publicUrl: stored.publicUrl,
      });
      expect(fetchSpy.mock.calls[2]?.[0]).toBe(
        'https://api.cloudinary.com/v1_1/demo-cloud/image/destroy',
      );

      expect(() =>
        validateEnv({
          FRONTEND_URL: 'https://b2b-business-gamma.vercel.app',
          DATABASE_URL: 'postgresql://user:pass@localhost:5432/db',
          JWT_ACCESS_SECRET: 'a'.repeat(32),
          JWT_REFRESH_SECRET: 'b'.repeat(32),
          REDIS_HOST: '127.0.0.1',
          REDIS_PORT: 6379,
          MEDIA_STORAGE_PROVIDER: 'cloudinary',
          CLOUDINARY_CLOUD_NAME: 'demo-cloud',
        }),
      ).toThrow(/CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET/);
    } finally {
      fetchSpy.mockRestore();
      for (const [k, v] of Object.entries(prevEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });

  it('publishes image-based GBP post using persisted Cloudinary publicUrl while isolating assets across orgs', async () => {
    configs.set('publishing.live_posts_enabled', { value: JSON.stringify({ enabled: true }) });
    const cloudinaryUrl =
      'https://res.cloudinary.com/demo-cloud/image/upload/v1/meridian-studio/org-active/loc-1/abc-123.png';
    assets.set('asset-1', {
      ...assets.get('asset-1'),
      metadata: {
        category: 'Exterior',
        source: 'UPLOAD',
        storageProvider: 'cloudinary',
        publicUrl: cloudinaryUrl,
        publicId: 'meridian-studio/org-active/loc-1/abc-123',
        publishStatus: 'NOT_PUBLISHED',
      },
    });
    posts.set('post-1', {
      ...posts.get('post-1'),
      studioData: {
        ...posts.get('post-1').studioData,
        assetId: 'asset-1',
      },
    });

    await service.publishPostToGoogle('org-active', 'loc-1', 'post-1', {
      actorAdminId: 'admin-1',
    });
    expect(apiClientMock.createLocalPost).toHaveBeenCalledWith(
      expect.anything(),
      'accounts/118134791745013134914',
      '125948937097814263',
      expect.objectContaining({
        media: [{ mediaFormat: 'PHOTO', sourceUrl: cloudinaryUrl }],
      }),
    );

    // Asset owned by another business must not resolve onto this post
    assets.set('asset-other', {
      id: 'asset-other',
      organizationId: 'org-other',
      locationId: 'loc-other',
      filename: 'other.png',
      mimeType: 'image/png',
      size: 64,
      storageKey: 'other-123',
      metadata: {
        storageProvider: 'cloudinary',
        publicUrl: 'https://res.cloudinary.com/demo-cloud/image/upload/v1/other.png',
      },
    });
    posts.set('post-2', {
      ...posts.get('post-1'),
      id: 'post-2',
      googlePostName: 'local-draft/post-2',
      state: 'APPROVED',
      studioData: {
        type: 'UPDATE',
        caption: 'Isolated post check.',
        cta: 'NONE',
        assetId: 'asset-other',
      },
    });
    await expect(
      service.publishPostToGoogle('org-active', 'loc-1', 'post-2', { actorAdminId: 'admin-1' }),
    ).rejects.toThrow(BadRequestException);
  });
});
