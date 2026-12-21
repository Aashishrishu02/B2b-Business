import {
  Body,
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Param,
  Query,
  Req,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { invalidateAnalyticsCache } from '../analytics/analytics-cache.util.js';
import type { Response } from 'express';
import { randomUUID, createHash } from 'node:crypto';
import { PostsService, GBP_MEDIA_CAPABILITIES } from './posts.service.js';
import { PlatformRoute } from '../common/decorators/platform-route.decorator.js';
import { PlatformAdminAuthGuard } from '../common/guards/platform-admin-auth.guard.js';
import { OrganizationMemberGuard } from '../common/guards/organization-member.guard.js';
import type { RequestWithContext } from '../common/types/auth.types.js';
import { PlatformRole, UsageMetricType } from '../generated/prisma/enums.js';
import type { Prisma } from '../generated/prisma/client.js';
import {
  DeleteGoogleMediaDto,
  GenerateMediaAiDto,
  ListMediaQueryDto,
  MediaActionDto,
  PRIMARY_STUDIO_MEDIA_CATEGORIES,
  PublishMediaDto,
  SaveBrandProfileDto,
  STUDIO_MEDIA_CATEGORIES,
  UpdateMediaDto,
  UploadStudioAssetDto,
} from './dto/studio.dto.js';

type D = Record<string, any>;
const json = (v: unknown) => JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;

export const MAX_MEDIA_UPLOAD_BYTES = 5 * 1024 * 1024;
export const MAX_VIDEO_UPLOAD_BYTES = 75 * 1024 * 1024;

export type SupportedStudioImageMime = 'image/jpeg' | 'image/png' | 'image/webp';
export type SupportedStudioVideoMime = 'video/mp4' | 'video/quicktime' | 'video/webm';
export type SupportedStudioMediaMime = SupportedStudioImageMime | SupportedStudioVideoMime;

export function detectStudioVideoFormat(b: Buffer): SupportedStudioVideoMime | null {
  if (b.length >= 12 && b.toString('ascii', 4, 8) === 'ftyp') {
    const brand = b.toString('ascii', 8, 12).toLowerCase();
    // Exclude HEIF/AVIF still image containers using ISO BMFF ftyp box
    if (
      brand.includes('avif') ||
      brand.includes('avis') ||
      brand.includes('heic') ||
      brand.includes('heix') ||
      brand.includes('heif') ||
      brand.includes('mif1') ||
      brand.includes('msf1')
    ) {
      return null;
    }
    if (brand.startsWith('qt')) {
      return 'video/quicktime';
    }
    if (
      brand.includes('isom') ||
      brand.includes('iso2') ||
      brand.includes('mp41') ||
      brand.includes('mp42') ||
      brand.includes('mp4v') ||
      brand.includes('avc1') ||
      brand.includes('m4v') ||
      brand.includes('dash') ||
      brand.includes('3gp') ||
      brand.includes('3g2')
    ) {
      return 'video/mp4';
    }
  }
  // WebM / Matroska EBML header (1A 45 DF A3)
  if (b.length >= 4 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) {
    const headLatin = b.subarray(0, Math.min(b.length, 64)).toString('latin1').toLowerCase();
    if (headLatin.includes('webm')) {
      return 'video/webm';
    }
  }
  return null;
}

export function validateStudioMediaBuffer(b: Buffer): {
  mime: SupportedStudioMediaMime;
  mediaFormat: 'PHOTO' | 'VIDEO';
} {
  if (!b || b.length === 0) {
    throw new BadRequestException(
      'Uploaded media file is empty. Select a valid image (JPG, PNG, WebP up to 5 MB) or video (MP4, MOV, WebM up to 75 MB).',
    );
  }
  const videoMime = detectStudioVideoFormat(b);
  if (videoMime) {
    if (b.length > MAX_VIDEO_UPLOAD_BYTES) {
      const mb = (b.length / (1024 * 1024)).toFixed(2);
      throw new BadRequestException(
        `Video size (${mb} MB) exceeds the 75 MB Google Business Profile upload limit.`,
      );
    }
    return { mime: videoMime, mediaFormat: 'VIDEO' };
  }
  const imageMime = validateStudioImageBuffer(b);
  return { mime: imageMime, mediaFormat: 'PHOTO' };
}

export function detectStudioImageFormat(b: Buffer): {
  mime: 'image/jpeg' | 'image/png' | 'image/webp' | null;
  detectedOther?: string;
} {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
    return { mime: 'image/jpeg' };
  }
  if (
    b.length >= 8 &&
    b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  ) {
    return { mime: 'image/png' };
  }
  if (
    b.length >= 12 &&
    b.toString('ascii', 0, 4) === 'RIFF' &&
    b.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return { mime: 'image/webp' };
  }
  const headAscii = b.subarray(0, 32).toString('ascii');
  if (headAscii.startsWith('GIF87a') || headAscii.startsWith('GIF89a')) {
    return { mime: null, detectedOther: 'GIF' };
  }
  if (b.length >= 12 && b.toString('ascii', 4, 8) === 'ftyp') {
    const brand = b.toString('ascii', 8, 12).toLowerCase();
    if (brand.includes('avif')) return { mime: null, detectedOther: 'AVIF' };
    if (brand.includes('heic') || brand.includes('heix') || brand.includes('heif') || brand.includes('mif1')) {
      return { mime: null, detectedOther: 'HEIC' };
    }
  }
  if (b.length >= 2 && b[0] === 0x42 && b[1] === 0x4d) {
    return { mime: null, detectedOther: 'BMP' };
  }
  if (headAscii.trimStart().toLowerCase().startsWith('<svg')) {
    return { mime: null, detectedOther: 'SVG' };
  }
  return { mime: null };
}

export function validateStudioImageBuffer(b: Buffer): 'image/jpeg' | 'image/png' | 'image/webp' {
  if (!b || b.length === 0) {
    throw new BadRequestException(
      'Uploaded image file is empty. Select a valid JPG, JPEG, PNG, or WebP file.',
    );
  }
  if (b.length > MAX_MEDIA_UPLOAD_BYTES) {
    const mb = (b.length / (1024 * 1024)).toFixed(2);
    throw new BadRequestException(
      `Image size (${mb} MB) exceeds the 5 MB upload limit. Compress or resize the image to 5 MB or less.`,
    );
  }
  const { mime, detectedOther } = detectStudioImageFormat(b);
  if (!mime) {
    if (detectedOther) {
      throw new BadRequestException(
        `Unsupported ${detectedOther} image content. Export or convert the image to JPEG, PNG, or WebP before uploading.`,
      );
    }
    throw new BadRequestException(
      'Unrecognized or corrupted image file. Only genuine JPEG (.jpg/.jpeg), PNG (.png), and WebP (.webp) images up to 5 MB are supported.',
    );
  }
  return mime;
}

export const mediaCategories = [...STUDIO_MEDIA_CATEGORIES];

export class MediaControllerBase {
  constructor(protected s: PostsService) {}

  async asset(o: string, l: string, id: string) {
    const a = await this.s.db.mediaAsset.findFirst({ where: { id, organizationId: o, locationId: l } });
    if (!a) throw new NotFoundException('Asset not found');
    return a;
  }

  @Get('permissions')
  async permissions(@Req() r: RequestWithContext, @Param('org') o: string, @Param('loc') l: string) {
    await this.s.access(r, o, l, 'media.view');
    return r.platformAdmin
      ? (await this.s.permissions.resolvePlatformAccessScope(r.platformAdmin.id, r.platformAdmin.role)).effectivePermissions
      : (await this.s.permissions.resolveTenantPermissions(r.user!.id, o, r.organizationContext!.role)).effectivePermissions;
  }

  @Get()
  async list(@Req() r: RequestWithContext, @Param('org') o: string, @Param('loc') l: string, @Query() q: ListMediaQueryDto) {
    await this.s.access(r, o, l, 'media.view');
    const [assets, synced, postsWithAsset, gates] = await Promise.all([
      this.s.db.mediaAsset.findMany({ where: { organizationId: o, locationId: l }, orderBy: { createdAt: 'desc' } }),
      this.s.db.businessMedia.findMany({ where: { organizationId: o, locationId: l } }),
      this.s.db.businessPost.findMany({
        where: { organizationId: o, locationId: l },
        select: { id: true, state: true, studioData: true },
      }),
      this.s.getPublishingGateStatus(),
    ]);

    const attachedAssetIds = new Set(
      postsWithAsset
        .map((p) => String((p.studioData as D)?.assetId || ''))
        .filter(Boolean),
    );

    const all = [
      ...assets.map((a) => {
        const meta = (a.metadata || {}) as D;
        const isVideo = Boolean(a.mimeType?.startsWith('video/'));
        return {
          ...a,
          mediaFormat: isVideo ? 'VIDEO' : 'PHOTO',
          source: meta.source || 'UPLOAD',
          attachedToPost: attachedAssetIds.has(a.id),
          studioStatus: 'UPLOADED_TO_STUDIO',
          approvalStatus: String(meta.approvalStatus || 'DRAFT'),
          publishStatus: meta.publishStatus || 'NOT_PUBLISHED',
          lastPublishError: meta.lastPublishError || null,
          lastErrorCategory: meta.lastErrorCategory || null,
          storageProvider: meta.storageProvider || gates.storage.provider,
          publicUrl: meta.publicUrl || null,
          googleMediaName: meta.googleMediaName || null,
          googleUrl: meta.googleUrl || null,
        };
      }),
      ...synced.map((a) => ({
        ...a,
        mediaFormat: a.mediaFormat || 'PHOTO',
        filename: a.description || a.category || 'Google photo',
        source: 'GOOGLE',
        size: 0,
        attachedToPost: false,
        studioStatus: 'GOOGLE_IMPORTED',
        approvalStatus: 'APPROVED',
        publishStatus: 'PUBLISHED',
        lastPublishError: null,
        lastErrorCategory: null,
        metadata: { category: a.category, publishStatus: 'PUBLISHED', googleUrl: a.googleUrl },
        remote: true,
      })),
    ];

    const categoryCounts: Record<string, number> = {};
    for (const cat of PRIMARY_STUDIO_MEDIA_CATEGORIES) {
      categoryCounts[cat] = 0;
    }
    const normalizeCountCategory = (raw?: string | null): string => {
      const val = String(raw || '').trim();
      if (!val) return 'Additional';
      const upper = val.toUpperCase();
      if (upper === 'AT_WORK' || upper === 'WORK') return 'Work';
      if (upper === 'EXTERIOR') return 'Exterior';
      if (upper === 'INTERIOR') return 'Interior';
      if (upper === 'TEAM' || upper === 'TEAMS') return 'Team';
      if (upper === 'ADDITIONAL' || upper === 'OTHER') return 'Additional';
      if (upper === 'COVER' || upper === 'COVER PHOTO') return 'Cover';
      if (upper === 'PROFILE') return 'Profile';
      if (upper === 'LOGO') return 'Logo';
      return val;
    };
    for (const item of all) {
      const rawCat = String((item.metadata as D)?.category || ('category' in item ? item.category : '') || '');
      const normalized = normalizeCountCategory(rawCat);
      categoryCounts[normalized] = (categoryCounts[normalized] || 0) + 1;
      if (rawCat && rawCat !== normalized) {
        categoryCounts[rawCat] = (categoryCounts[rawCat] || 0) + 1;
      }
    }

    const matchesCategory = (item: (typeof all)[number], requested?: string) => {
      if (!requested) return true;
      const rawCat = String((item.metadata as D)?.category || ('category' in item ? item.category : '') || '');
      return rawCat === requested || normalizeCountCategory(rawCat) === requested;
    };

    const filtered = all.filter(
      (a) =>
        (!q.search || a.filename.toLowerCase().includes(String(q.search).toLowerCase())) &&
        (!q.source || q.source === a.source) &&
        (!q.mediaType || String(a.mediaFormat || 'PHOTO').toUpperCase() === q.mediaType) &&
        matchesCategory(a, q.category),
    );
    filtered.sort((a, b) => {
      if (q.sort === 'name') return a.filename.localeCompare(b.filename);
      if (q.sort === 'oldest') return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
      if (q.sort === 'size') return (Number(b.size) || 0) - (Number(a.size) || 0);
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });

    const totalFiltered = filtered.length;
    const usePagination = q.page !== undefined || q.pageSize !== undefined;
    const page = usePagination ? Math.max(1, Number(q.page) || 1) : 1;
    const pageSize = usePagination ? Math.min(100, Math.max(1, Number(q.pageSize) || 24)) : Math.max(1, totalFiltered || 24);
    const totalPages = Math.max(1, Math.ceil(totalFiltered / pageSize));
    const pagedItems = usePagination ? filtered.slice((page - 1) * pageSize, page * pageSize) : filtered;

    const videos = all.filter((a) => String(a.mediaFormat || '').toUpperCase() === 'VIDEO').length;
    const photos = all.length - videos;

    return {
      items: pagedItems,
      categories: mediaCategories,
      primaryCategories: PRIMARY_STUDIO_MEDIA_CATEGORIES,
      pagination: {
        page,
        pageSize,
        total: totalFiltered,
        totalPages,
      },
      stats: {
        total: all.length,
        photos,
        videos,
        uploaded: assets.filter((a) => !(a.metadata as D)?.source || (a.metadata as D)?.source === 'UPLOAD').length,
        ai: assets.filter((a) => (a.metadata as D)?.source === 'AI').length,
        google: synced.length,
        bytes: assets.reduce((n, a) => n + a.size, 0),
        categoryCounts,
      },
      storage: gates.storage,
      publishingGate: gates.media,
      emergencyStop: gates.emergencyStop,
      gbpCapabilities: GBP_MEDIA_CAPABILITIES,
      sync: {
        status: gates.media.effectiveEnabled ? 'READY' : 'GATE_DISABLED',
        message: gates.media.effectiveEnabled
          ? 'Live Google Business Profile media upload is enabled.'
          : 'Live Google photo publishing gate is disabled. Stored studio and Google photos remain available.',
      },
    };
  }

  @Post('upload')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_VIDEO_UPLOAD_BYTES },
    }),
  )
  async upload(
    @Req() r: RequestWithContext,
    @Param('org') o: string,
    @Param('loc') l: string,
    @Body() d: UploadStudioAssetDto,
    @UploadedFile() file?: { buffer?: Buffer; originalname?: string; mimetype?: string },
  ) {
    await this.s.access(r, o, l, 'media.upload');
    if (d.parentId) {
      await this.s.access(r, o, l, 'media.edit');
      await this.asset(o, l, d.parentId);
    }
    let b: Buffer;
    if (file?.buffer && Buffer.isBuffer(file.buffer)) {
      b = file.buffer;
    } else {
      const rawBase64 = String(d?.base64 || '')
        .replace(/^data:[^;]+;base64,/i, '')
        .replace(/\s+/g, '');
      b = Buffer.from(rawBase64, 'base64');
    }
    const { mime, mediaFormat } = validateStudioMediaBuffer(b);
    const checksum = createHash('sha256').update(b).digest('hex');
    const existing = await this.s.db.mediaAsset.findFirst({ where: { organizationId: o, locationId: l, checksum } });
    if (existing) {
      const existingMeta = (existing.metadata || {}) as D;
      return {
        ...existing,
        mediaFormat: existing.mimeType?.startsWith('video/') ? 'VIDEO' : 'PHOTO',
        source: existingMeta.source || 'UPLOAD',
        studioStatus: 'UPLOADED_TO_STUDIO',
        approvalStatus: String(existingMeta.approvalStatus || 'DRAFT'),
        publishStatus: existingMeta.publishStatus || 'NOT_PUBLISHED',
        storageProvider: existingMeta.storageProvider || this.s.storage.getDescriptor().provider,
        publicUrl: existingMeta.publicUrl || null,
        googleMediaName: existingMeta.googleMediaName || null,
        googleUrl: existingMeta.googleUrl || null,
        duplicate: true,
      };
    }
    const key = randomUUID();
    const filename = String(d?.filename || file?.originalname || (mediaFormat === 'VIDEO' ? 'Video' : 'Image')).slice(0, 200);
    const stored = await this.s.storage.putObject(key, b, {
      mimeType: mime,
      filename,
      organizationId: o,
      locationId: l,
    });
    const metaPayload = {
      category: d?.category && mediaCategories.includes(d.category as (typeof STUDIO_MEDIA_CATEGORIES)[number]) ? d.category : 'Additional',
      mediaFormat,
      source: d?.demo ? 'DEMO' : 'UPLOAD',
      approvalStatus: 'DRAFT',
      publishStatus: 'NOT_PUBLISHED',
      storageProvider: stored.provider,
      persistent: stored.persistent,
      ...(stored.publicUrl ? { publicUrl: stored.publicUrl } : {}),
      ...(stored.publicId ? { publicId: stored.publicId } : {}),
      parentId: d?.parentId || null,
      history: [
        {
          action: d?.parentId ? 'Edited copy saved' : d?.demo ? 'Demo artwork saved' : `Uploaded ${mediaFormat.toLowerCase()} to Media Studio`,
          at: new Date().toISOString(),
        },
      ],
    };
    const created = await this.s.db.mediaAsset.create({
      data: {
        organizationId: o,
        locationId: l,
        filename,
        mimeType: mime,
        size: b.length,
        storageKey: key,
        checksum,
        metadata: json(metaPayload),
      },
    });
    await invalidateAnalyticsCache(this.s.redis);
    return {
      ...created,
      mediaFormat,
      source: metaPayload.source,
      attachedToPost: false,
      studioStatus: 'UPLOADED_TO_STUDIO',
      approvalStatus: metaPayload.approvalStatus,
      publishStatus: metaPayload.publishStatus,
      storageProvider: metaPayload.storageProvider,
      publicUrl: stored.publicUrl || null,
      googleMediaName: null,
      googleUrl: null,
    };
  }

  @Patch(':id')
  async update(
    @Req() r: RequestWithContext,
    @Param('org') o: string,
    @Param('loc') l: string,
    @Param('id') id: string,
    @Body() d: UpdateMediaDto,
  ) {
    await this.s.access(r, o, l, 'media.edit');
    const a = await this.asset(o, l, id);
    const m = (a.metadata || {}) as D;
    if (d.category && !mediaCategories.includes(d.category as (typeof STUDIO_MEDIA_CATEGORIES)[number])) {
      throw new BadRequestException('Invalid internal category');
    }
    const updated = await this.s.db.mediaAsset.update({
      where: { id },
      data: {
        filename: String(d.filename || a.filename).slice(0, 200),
        metadata: json({
          ...m,
          category: d.category || m.category,
          history: [...(m.history || []), { action: 'Metadata updated', at: new Date().toISOString() }],
        }),
      },
    });
    await invalidateAnalyticsCache(this.s.redis);
    return updated;
  }

  @Delete(':id')
  async remove(
    @Req() r: RequestWithContext,
    @Param('org') o: string,
    @Param('loc') l: string,
    @Param('id') id: string,
  ) {
    await this.s.access(r, o, l, 'media.delete');
    const asset = await this.asset(o, l, id);
    const meta = (asset.metadata || {}) as D;
    if (
      (meta.publishStatus === 'PUBLISHED' || meta.publishStatus === 'PUBLISHED_UNVERIFIED') &&
      meta.googleMediaName
    ) {
      throw new BadRequestException(
        'Published Google photos must be deleted from Google Business Profile before removing from Media Studio',
      );
    }
    const referenced = await this.s.db.businessPost.count({
      where: { organizationId: o, studioData: { path: ['assetId'], equals: id } },
    });
    const brand = await this.s.db.businessBrandProfile.findUnique({ where: { organizationId: o } });
    if (referenced || JSON.stringify(brand?.data || {}).includes(id)) {
      throw new BadRequestException('Asset is referenced by a post or brand profile');
    }
    await this.s.storage.deleteObject(asset.storageKey, {
      ...((asset.metadata || {}) as D),
      mimeType: asset.mimeType,
    });
    const deleted = await this.s.db.mediaAsset.delete({ where: { id } });
    await invalidateAnalyticsCache(this.s.redis);
    return deleted;
  }

  @Get(':id/file')
  async file(
    @Req() r: RequestWithContext,
    @Param('org') o: string,
    @Param('loc') l: string,
    @Param('id') id: string,
    @Query('download') download: string,
    @Res() res: Response,
  ) {
    await this.s.access(r, o, l, download ? 'media.download' : 'media.view');
    const a = await this.asset(o, l, id);
    const meta = (a.metadata || {}) as D;
    const data = await this.s.storage.getObject(a.storageKey, meta.publicUrl);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Accept-Ranges', 'bytes');
    if (download) res.attachment(a.filename.replace(/[^\w. -]/g, '_'));
    const rangeHeader = typeof r.headers?.range === 'string' ? r.headers.range : '';
    if (!download && rangeHeader && a.mimeType?.startsWith('video/')) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
      if (match) {
        const start = match[1] ? Number(match[1]) : 0;
        const end = match[2] ? Math.min(data.length - 1, Number(match[2])) : data.length - 1;
        if (Number.isInteger(start) && Number.isInteger(end) && start >= 0 && start <= end && end < data.length) {
          res.status(206);
          res.setHeader('Content-Range', `bytes ${start}-${end}/${data.length}`);
          res.setHeader('Content-Length', String(end - start + 1));
          res.type(a.mimeType).send(data.subarray(start, end + 1));
          return;
        }
        res.status(416).setHeader('Content-Range', `bytes */${data.length}`).end();
        return;
      }
    }
    res.type(a.mimeType).send(data);
  }

  @Post(':id/action')
  async action(
    @Req() r: RequestWithContext,
    @Param('org') o: string,
    @Param('loc') l: string,
    @Param('id') id: string,
    @Body() d: MediaActionDto,
  ) {
    const actionMap: Record<string, string> = {
      submit: 'media.upload',
      approve: 'posts.approve',
      reject: 'posts.approve',
    };
    const requiredPerm = actionMap[String(d.action || '')];
    if (!requiredPerm) {
      throw new BadRequestException('Unknown media approval action');
    }
    await this.s.access(r, o, l, requiredPerm);
    if (r.platformAdmin?.role === PlatformRole.SUPER_ADMIN) {
      throw new ForbiddenException(
        'SUPER_ADMIN media publishes directly and does not use manual submission or approval',
      );
    }
    const asset = await this.asset(o, l, id);
    const meta = (asset.metadata || {}) as D;
    const currentStatus = String(meta.approvalStatus || 'DRAFT');
    if (meta.publishStatus === 'PUBLISHED' && meta.googleMediaName) {
      throw new BadRequestException('Asset is already published to Google Business Profile');
    }
    const allowedFrom: Record<string, string[]> = {
      submit: ['DRAFT', 'REJECTED'],
      approve: ['PENDING_APPROVAL'],
      reject: ['PENDING_APPROVAL'],
    };
    if (!allowedFrom[String(d.action)].includes(currentStatus)) {
      throw new BadRequestException(`Invalid media approval transition from ${currentStatus}`);
    }
    const nextStatus =
      d.action === 'submit'
        ? 'PENDING_APPROVAL'
        : d.action === 'approve'
          ? 'APPROVED'
          : 'REJECTED';
    const updated = await this.s.db.mediaAsset.update({
      where: { id: asset.id },
      data: {
        metadata: json({
          ...meta,
          approvalStatus: nextStatus,
          ...(nextStatus === 'APPROVED'
            ? {
                approvedAt: new Date().toISOString(),
                approvedByAdminId: r.platformAdmin?.id ?? null,
                approvedByUserId: r.user?.id ?? null,
              }
            : {}),
          history: [
            ...(meta.history || []),
            { action: `media_${d.action}`, at: new Date().toISOString() },
          ],
        }),
      },
    });
    await invalidateAnalyticsCache(this.s.redis);
    return updated;
  }

  @Post(':id/publish')
  async publish(
    @Req() r: RequestWithContext,
    @Param('org') o: string,
    @Param('loc') l: string,
    @Param('id') id: string,
    @Body() d: PublishMediaDto,
  ) {
    await this.s.access(r, o, l, 'media.publish');
    return this.s.publishMediaAssetToGoogle(o, l, id, {
      category: d.category ?? d.googleCategory,
      confirmed: d.confirmed === true,
      actorAdminId: r.platformAdmin?.id,
      actorUserId: r.user?.id,
      directlyAuthorized: r.platformAdmin?.role === PlatformRole.SUPER_ADMIN,
    });
  }

  @Post(':id/delete-google')
  async deleteFromGoogle(
    @Req() r: RequestWithContext,
    @Param('org') o: string,
    @Param('loc') l: string,
    @Param('id') id: string,
    @Body() d: DeleteGoogleMediaDto,
  ) {
    await this.s.access(r, o, l, 'media.delete');
    return this.s.deleteGoogleMediaAsset(o, l, id, {
      confirmed: d.confirmed === true,
      actorAdminId: r.platformAdmin?.id,
      actorUserId: r.user?.id,
    });
  }

  @Post('google/sync')
  async sync(@Req() r: RequestWithContext, @Param('org') o: string, @Param('loc') l: string) {
    await this.s.access(r, o, l, 'media.sync');
    const gates = await this.s.getPublishingGateStatus();
    return {
      status: gates.media.effectiveEnabled ? 'READY' : 'LIVE_SYNC_DISABLED',
      synced: false,
      message: gates.media.effectiveEnabled
        ? 'Google photo publishing is enabled; use Publish to Google on an uploaded asset or trigger location sync.'
        : 'Live Google synchronization is disabled. Stored Google photos remain available.',
    };
  }

  @Get('brand/profile')
  async brand(@Req() r: RequestWithContext, @Param('org') o: string, @Param('loc') l: string) {
    await this.s.access(r, o, l, 'media.view');
    return this.s.db.businessBrandProfile.findUnique({ where: { organizationId: o } });
  }

  @Post('brand/profile')
  async saveBrand(@Req() r: RequestWithContext, @Param('org') o: string, @Param('loc') l: string, @Body() d: SaveBrandProfileDto) {
    await this.s.access(r, o, l, 'media.manage_brand');
    for (const id of [d.logoAssetId, d.coverAssetId, ...(d.templateAssetIds || [])].filter(
      (value): value is string => Boolean(value),
    )) {
      await this.asset(o, l, id);
    }
    const old = await this.s.db.businessBrandProfile.findUnique({ where: { organizationId: o } });
    const data = json({ ...((old?.data || {}) as D), ...d });
    return this.s.db.businessBrandProfile.upsert({
      where: { organizationId: o },
      create: { organizationId: o, data },
      update: { data },
    });
  }

  @Get('ai/status')
  async imageStatus(@Req() r: RequestWithContext, @Param('org') o: string, @Param('loc') l: string) {
    await this.s.access(r, o, l, 'media.view');
    return this.s.images.status();
  }

  @Post('ai/generate')
  async generate(@Req() r: RequestWithContext, @Param('org') o: string, @Param('loc') l: string, @Body() d: GenerateMediaAiDto) {
    await this.s.access(r, o, l, 'media.generate_ai');
    await this.s.access(r, o, l, 'media.upload');
    const brand = await this.s.db.businessBrandProfile.findUnique({ where: { organizationId: o } });
    const reservationId = d.idempotencyKey?.trim() || randomUUID();
    let reserved = false;
    if (this.s.usageService && this.s.images.status().configured) {
      await this.s.usageService.reserveQuota({
        reservationId,
        organizationId: o,
        metricType: UsageMetricType.AI_RESPONSES_GENERATED,
        amount: 1,
        mode: 'MEDIA_AI_IMAGE',
      });
      reserved = true;
    }
    let result: Awaited<ReturnType<typeof this.s.images.generate>>;
    try {
      result = await this.s.images.generate({ ...d, brand: brand?.data as D, prompt: String(d.prompt || '') });
    } catch (err) {
      if (this.s.usageService && reserved) {
        await this.s.usageService.releaseQuotaReservation(reservationId, err instanceof Error ? err.message : 'Image generation failed').catch(() => undefined);
      }
      throw err;
    }
    if (!('generated' in result) || !result.generated) {
      if (this.s.usageService && reserved) {
        await this.s.usageService.releaseQuotaReservation(reservationId, 'Image provider unavailable').catch(() => undefined);
      }
      return result;
    }
    if (this.s.usageService && reserved) {
      await this.s.usageService.settleOrChargeReservation(
        {
          reservationId,
          organizationId: o,
          metricType: UsageMetricType.AI_RESPONSES_GENERATED,
          amount: 1,
        },
        this.s.db,
      );
    }
    const asset = await this.upload(r, o, l, {
      base64: result.base64,
      filename: 'AI promotional creative.png',
      category: 'AI Generated',
    });
    await this.s.db.mediaAsset.update({
      where: { id: asset.id },
      data: {
        metadata: json({
          ...((asset.metadata || {}) as D),
          source: 'AI',
          generation: { prompt: d.prompt, preset: d.preset, model: result.model, at: new Date().toISOString() },
        }),
      },
    });
    return { ...result, assetId: asset.id };
  }
}

@PlatformRoute()
@UseGuards(PlatformAdminAuthGuard)
@Controller('platform/media-studio/:org/:loc')
export class PlatformMediaController extends MediaControllerBase {
  constructor(s: PostsService) {
    super(s);
  }
}

@UseGuards(OrganizationMemberGuard)
@Controller('media-studio/:org/:loc')
export class TenantMediaController extends MediaControllerBase {
  constructor(s: PostsService) {
    super(s);
  }
}
