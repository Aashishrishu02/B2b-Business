import { PostsService, GBP_MEDIA_CAPABILITIES } from './posts.service.js';
import { LocalAssetStorage } from './asset-storage.service.js';
export { PostsService } from './posts.service.js';
export { AssetStorage, LocalAssetStorage } from './asset-storage.service.js';
import { ImageGenerationProvider } from './image-provider.js';
export { ImageGenerationProvider } from './image-provider.js';
import {
  CreatePostDto,
  DeletePostBodyDto,
  DeletePostQueryDto,
  GeneratePostAiTextDto,
  PostActionDto,
  SaveBrandProfileDto,
  SavePostAutoSettingsDto,
  UpdatePostDto,
  UploadStudioAssetDto,
} from './dto/studio.dto.js';
import { PlatformMediaController, TenantMediaController, validateStudioImageBuffer, detectStudioVideoFormat } from './media.controller.js';
import { BullModule, Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job } from 'bullmq';
import { OrganizationMemberGuard } from '../common/guards/organization-member.guard.js';
import { AgencyModule } from '../agency/agency.module.js';
import { AutomationModule } from '../automation/automation.module.js';
import { GoogleModule } from '../google/google.module.js';
import { nextGeneration, localInstant, zone, days } from './studio-clock.js';
import {
  Module,
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Param,
  Body,
  Query,
  Req,
  UseGuards,
  UseInterceptors,
  UploadedFile,
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  Res,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { invalidateAnalyticsCache } from '../analytics/analytics-cache.util.js';
import type { Response } from 'express';
import { randomUUID } from 'node:crypto';
import type { RequestWithContext } from '../common/types/auth.types.js';
import { PlatformRoute } from '../common/decorators/platform-route.decorator.js';
import { PlatformAdminAuthGuard } from '../common/guards/platform-admin-auth.guard.js';
import { AiModule } from '../ai/ai.module.js';
import { UsageModule } from '../usage/usage.module.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PlatformRole } from '../generated/prisma/enums.js';

type Data = Record<string, any>;
const json = (v: unknown) => JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;
const cleanPost = (d: Data) => ({
  ...d,
  image: typeof d.image === 'string' && d.image.startsWith('blob:') ? '' : d.image,
});

export class StudioControllerBase {
  constructor(protected s: PostsService) {}

  @Get('permissions')
  async effective(@Req() r: RequestWithContext, @Param('org') o: string, @Param('loc') l: string) {
    await this.s.access(r, o, l, 'posts.view');
    return r.platformAdmin
      ? (await this.s.permissions.resolvePlatformAccessScope(r.platformAdmin.id, r.platformAdmin.role)).effectivePermissions
      : (await this.s.permissions.resolveTenantPermissions(r.user!.id, o, r.organizationContext!.role)).effectivePermissions;
  }

  @Get('publishing/status')
  async publishingStatus(@Req() r: RequestWithContext, @Param('org') o: string, @Param('loc') l: string) {
    await this.s.access(r, o, l, 'posts.view');
    return this.s.getPublishingGateStatus();
  }

  @Get()
  async list(@Req() r: RequestWithContext, @Param('org') o: string, @Param('loc') l: string) {
    await this.s.access(r, o, l, 'posts.view');
    return this.s.db.businessPost.findMany({
      where: {
        organizationId: o,
        locationId: l,
        OR: [
          { state: null },
          { state: { not: 'REMOTE_DELETED' } },
        ],
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  @Post()
  async create(@Req() r: RequestWithContext, @Param('org') o: string, @Param('loc') l: string, @Body() d: CreatePostDto) {
    await this.s.access(r, o, l, 'posts.create');
    const res = await this.s.create(o, l, d);
    await invalidateAnalyticsCache(this.s.redis);
    return res;
  }

  @Patch(':id')
  async edit(
    @Req() r: RequestWithContext,
    @Param('org') o: string,
    @Param('loc') l: string,
    @Param('id') id: string,
    @Body() d: UpdatePostDto,
  ) {
    await this.s.access(r, o, l, 'posts.edit');
    const p = await this.s.item(o, l, id);
    if (p.state === 'LIVE' && p.googlePostName.startsWith('accounts/')) {
      return this.s.editLivePostOnGoogle(o, l, id, d, {
        adminId: r.platformAdmin?.id,
        userId: r.user?.id,
      });
    }
    if (!['DRAFT', 'FAILED'].includes(p.state || '')) {
      throw new BadRequestException('Only drafts, failed posts, or verified live posts can be edited');
    }
    this.s.validate(d);
    await this.s.validateAsset(o, l, d);
    const res = await this.s.db.businessPost.update({
      where: { id },
      data: {
        summary: d.caption,
        topicType: d.type,
        studioData: json({
          ...cleanPost(d),
          history: [
            ...((p.studioData as Data)?.history || []),
            { action: 'Edited', at: new Date().toISOString() },
          ],
        }),
      },
    });
    await invalidateAnalyticsCache(this.s.redis);
    return res;
  }

  @Delete(':id')
  async remove(
    @Req() r: RequestWithContext,
    @Param('org') o: string,
    @Param('loc') l: string,
    @Param('id') id: string,
    @Query() query?: DeletePostQueryDto,
    @Body() body?: DeletePostBodyDto,
  ) {
    await this.s.access(r, o, l, 'posts.delete');
    const p = await this.s.item(o, l, id);
    if (p.state === 'LIVE' && p.googlePostName.startsWith('accounts/')) {
      const confirmed = query?.confirmed === true || body?.confirmed === true;
      return this.s.deleteLivePostOnGoogle(o, l, id, confirmed, {
        adminId: r.platformAdmin?.id,
        userId: r.user?.id,
      });
    }
    if (!['DRAFT', 'CANCELLED', 'FAILED'].includes(p.state || '')) {
      throw new BadRequestException('Only drafts, failed, cancelled, or confirmed live posts can be deleted');
    }
    const res = await this.s.db.businessPost.delete({ where: { id } });
    await invalidateAnalyticsCache(this.s.redis);
    return res;
  }

  @Post(':id/action')
  async action(
    @Req() r: RequestWithContext,
    @Param('org') o: string,
    @Param('loc') l: string,
    @Param('id') id: string,
    @Body() d: PostActionDto,
  ) {
    const key: Data = {
      duplicate: 'create',
      submit: 'edit',
      approve: 'approve',
      reject: 'approve',
      schedule: 'schedule',
      publish: 'publish',
      reconcile: 'publish',
      cancel: 'edit',
    };
    if (!key[d.action]) throw new BadRequestException('Unknown action');
    await this.s.access(r, o, l, 'posts.' + key[d.action]);
    const isSuperAdmin = r.platformAdmin?.role === PlatformRole.SUPER_ADMIN;
    if (isSuperAdmin && ['submit', 'approve', 'reject'].includes(d.action)) {
      throw new ForbiddenException('SUPER_ADMIN posts publish directly and do not use manual submission or approval');
    }
    const p = await this.s.item(o, l, id);
    const data = (p.studioData || {}) as Data;

    if (d.action === 'duplicate') {
      await this.s.access(r, o, l, 'posts.view');

      const rawType = String(data.type || p.topicType || 'UPDATE').toUpperCase();
      const type = rawType === 'STANDARD' ? 'UPDATE' : rawType;
      const remoteCta = (p.callToAction || {}) as Data;
      const remoteMedia = Array.isArray(p.media) ? p.media : [];
      const firstMedia = (remoteMedia[0] || {}) as Data;

      const duplicateData: Data = {
        type,
        caption: p.summary || data.caption || '',
        language: data.language || p.languageCode || 'English',
        title: data.title || '',
        cta: data.cta || remoteCta.actionType || 'NONE',
        ctaUrl: data.ctaUrl || remoteCta.url || '',
        image: data.image || firstMedia.sourceUrl || firstMedia.googleUrl || '',
        assetId: data.assetId || null,
        startsAt: data.startsAt || '',
        endsAt: data.endsAt || '',
        couponCode: data.couponCode || '',
        redeemOnlineUrl: data.redeemOnlineUrl || '',
        termsConditions: data.termsConditions || '',
        timezone: data.timezone || 'Asia/Kolkata',
        scheduledAt: '',
      };

      const created = await this.s.create(o, l, duplicateData);
      await invalidateAnalyticsCache(this.s.redis);
      return created;
    }
    if (d.action === 'reconcile') {
      return this.s.reconcilePostWithGoogle(o, l, id);
    }
    if (d.action === 'publish') {
      if (d.confirmed !== true) {
        throw new BadRequestException('Explicit confirmation is required before publishing to Google Business Profile');
      }
      return this.s.publishPostToGoogle(o, l, id, {
        actorAdminId: r.platformAdmin?.id,
        actorUserId: r.user?.id,
        directlyAuthorized: isSuperAdmin,
      });
    }
    const wasPreviouslyApproved = Boolean(
      data.approvedAt ||
        data.approvedByAdminId ||
        data.approvedByUserId ||
        (Array.isArray(data.history) &&
          data.history.some(
            (h: Data) =>
              h?.action === 'approve' ||
              h?.action === 'schedule' ||
              h?.action === 'Queued scheduled publication to Google',
          )),
    );
    const allowed: Data = {
      submit: ['DRAFT', 'FAILED'],
      approve: ['PENDING_APPROVAL'],
      reject: ['PENDING_APPROVAL'],
      schedule: isSuperAdmin
        ? ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SCHEDULED', 'FAILED']
        : wasPreviouslyApproved
          ? ['APPROVED', 'SCHEDULED', 'FAILED']
          : ['APPROVED', 'SCHEDULED'],
      cancel: ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SCHEDULED', 'FAILED'],
    };
    if (!allowed[d.action]?.includes(p.state)) {
      throw new BadRequestException('Invalid status transition');
    }
    const brand = await this.s.db.businessBrandProfile.findUnique({ where: { organizationId: o } });
    const timezone = zone(d.timezone || data.timezone || (brand?.data as Data)?.timezone);
    const scheduled =
      d.action === 'schedule' && d.scheduledAt
        ? localInstant(d.scheduledAt, timezone)
        : null;
    if (
      d.action === 'schedule' &&
      (!d.scheduledAt || !scheduled || scheduled.getTime() <= Date.now() || !Number.isFinite(Date.parse(d.scheduledAt)))
    ) {
      throw new BadRequestException('Choose a future schedule');
    }
    const state = (
      {
        submit: 'PENDING_APPROVAL',
        approve: 'APPROVED',
        reject: 'DRAFT',
        schedule: 'SCHEDULED',
        cancel: 'CANCELLED',
      } as Data
    )[d.action];
    const previousJobId = typeof data.scheduledJobId === 'string' ? data.scheduledJobId : null;
    if (d.action === 'cancel' && previousJobId && typeof this.s.clock.getJob === 'function') {
      const existing = await this.s.clock.getJob(previousJobId).catch(() => null);
      if (existing && typeof existing.remove === 'function') {
        await existing.remove().catch(() => undefined);
      }
    }
    const nextJobId = scheduled ? await this.s.enqueuePost(id, scheduled, previousJobId) : null;
    const updated = await this.s.db.businessPost.update({
      where: { id },
      data: {
        state,
        ...(d.action === 'schedule' ? { scheduledAt: scheduled! } : {}),
        studioData: json({
          ...data,
          timezone,
          ...(d.action === 'schedule'
            ? {
                scheduledJobId: nextJobId,
                lastPublishError: null,
                lastErrorCategory: null,
                lastErrorStatus: null,
              }
            : {}),
          ...(d.action === 'approve'
            ? {
                approvedAt: new Date().toISOString(),
                approvedByAdminId: r.platformAdmin?.id ?? null,
                approvedByUserId: r.user?.id ?? null,
              }
            : {}),
          history: [...(data.history || []), { action: d.action, at: new Date().toISOString() }],
        }),
      },
    });
    await invalidateAnalyticsCache(this.s.redis);
    return updated;
  }

  @Get('settings/brand')
  async brand(@Req() r: RequestWithContext, @Param('org') o: string, @Param('loc') l: string) {
    await this.s.access(r, o, l, 'posts.view');
    return this.s.db.businessBrandProfile.findUnique({ where: { organizationId: o } });
  }

  @Post('settings/brand')
  async saveBrand(@Req() r: RequestWithContext, @Param('org') o: string, @Param('loc') l: string, @Body() d: SaveBrandProfileDto) {
    await this.s.access(r, o, l, 'posts.manage_auto');
    return this.s.db.businessBrandProfile.upsert({
      where: { organizationId: o },
      create: { organizationId: o, data: json(d) },
      update: { data: json(d) },
    });
  }

  @Get('settings/auto')
  async auto(@Req() r: RequestWithContext, @Param('org') o: string, @Param('loc') l: string) {
    await this.s.access(r, o, l, 'posts.view');
    return this.s.db.postAutoSettings.findUnique({ where: { locationId: l } });
  }

  @Post('settings/auto')
  async saveAuto(@Req() r: RequestWithContext, @Param('org') o: string, @Param('loc') l: string, @Body() d: SavePostAutoSettingsDto) {
    await this.s.access(r, o, l, 'posts.manage_auto');
    if (d.enabled) {
      await this.s.access(r, o, l, 'posts.generate_ai');
      await this.s.access(r, o, l, 'posts.create');
    }
    if (!['MANUAL', 'APPROVAL', 'AUTO_PILOT'].includes(d.mode) || Number(d.postsPerWeek) < 1 || Number(d.postsPerWeek) > 7) {
      throw new BadRequestException('Invalid mode or weekly frequency');
    }
    if (
      !Array.isArray(d.days) ||
      d.days.some((v: string) => !days.includes(v)) ||
      !/^([01]\d|2[0-3]):[0-5]\d$/.test(d.time) ||
      !Array.isArray(d.categories) ||
      !d.categories.length ||
      !Number.isInteger(Number(d.postsPerWeek)) ||
      d.days.length < Number(d.postsPerWeek)
    ) {
      throw new BadRequestException('Choose enough preferred days, categories and valid posting time');
    }
    const old = await this.s.db.postAutoSettings.findUnique({ where: { locationId: l } });
    const previous = (old?.data || {}) as Data;
    const next = nextGeneration({ ...d, timezone: zone(d.timezone) });
    const data = json({
      ...d,
      timezone: zone(d.timezone),
      livePublishing: false,
      history: previous.history || [],
      lastGenerationAt: previous.lastGenerationAt || null,
      nextGenerationAt: next?.toISOString() || null,
    });
    const row = await this.s.db.postAutoSettings.upsert({
      where: { locationId: l },
      create: { organizationId: o, locationId: l, data },
      update: { data },
    });
    await this.s.enqueueAuto(row);
    return row;
  }

  @Post('ai/text')
  async ai(@Req() r: RequestWithContext, @Param('org') o: string, @Param('loc') l: string, @Body() d: GeneratePostAiTextDto) {
    await this.s.access(r, o, l, 'posts.generate_ai');
    return this.s.generatePostAiWithQuota(o, d);
  }

  @Post('ai/now')
  async now(@Req() r: RequestWithContext, @Param('org') o: string, @Param('loc') l: string) {
    await this.s.access(r, o, l, 'posts.manage_auto');
    await this.s.access(r, o, l, 'posts.create');
    await this.s.access(r, o, l, 'posts.generate_ai');
    const settings = await this.s.db.postAutoSettings.findUnique({ where: { locationId: l } });
    if (!settings) throw new BadRequestException('Save Auto-Post settings first');
    await this.s.generateAuto(settings.id);
    return this.s.db.postAutoSettings.findUnique({ where: { id: settings.id } });
  }

  @Get('ai/images')
  async imageStatus(@Req() r: RequestWithContext, @Param('org') o: string, @Param('loc') l: string) {
    await this.s.access(r, o, l, 'posts.view');
    return this.s.images.status();
  }

  @Post('ai/images')
  async image(@Req() r: RequestWithContext, @Param('org') o: string, @Param('loc') l: string) {
    await this.s.access(r, o, l, 'posts.generate_images');
    return this.s.images.generate();
  }

  @Get('assets/list')
  async assets(@Req() r: RequestWithContext, @Param('org') o: string, @Param('loc') l: string) {
    await this.s.access(r, o, l, 'media.view');
    return {
      assets: await this.s.db.mediaAsset.findMany({ where: { organizationId: o, locationId: l } }),
      synced: await this.s.db.businessMedia.findMany({ where: { organizationId: o, locationId: l } }),
    };
  }

  @Post('assets/upload')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 8 * 1024 * 1024 } }))
  async upload(
    @Req() r: RequestWithContext,
    @Param('org') o: string,
    @Param('loc') l: string,
    @Body() d: UploadStudioAssetDto,
    @UploadedFile() file?: { buffer?: Buffer; originalname?: string },
  ) {
    await this.s.access(r, o, l, 'media.upload');
    const rawBase64 = typeof d?.base64 === 'string' ? d.base64.replace(/^data:[^;]+;base64,/, '') : '';
    const b = file?.buffer && file.buffer.length > 0 ? file.buffer : Buffer.from(rawBase64, 'base64');
    if (detectStudioVideoFormat(b)) {
      throw new BadRequestException(GBP_MEDIA_CAPABILITIES.localPosts.videoUnsupportedReason);
    }
    const mime = validateStudioImageBuffer(b);
    const filename = String(file?.originalname || d?.filename || 'image').slice(0, 200);
    const key = randomUUID();
    const stored = await this.s.storage.putObject(key, b, {
      mimeType: mime,
      filename,
      organizationId: o,
      locationId: l,
    });
    const asset = await this.s.db.mediaAsset.create({
      data: {
        organizationId: o,
        locationId: l,
        filename,
        mimeType: mime,
        size: b.length,
        storageKey: key,
        metadata: json({
          source: 'UPLOAD',
          storageProvider: stored.provider,
          persistent: stored.persistent,
          ...(stored.publicUrl ? { publicUrl: stored.publicUrl } : {}),
          ...(stored.publicId ? { publicId: stored.publicId } : {}),
        }),
      },
    });
    await invalidateAnalyticsCache(this.s.redis);
    return asset;
  }

  @Get('assets/:id/file')
  async file(@Req() r: RequestWithContext, @Param('org') o: string, @Param('loc') l: string, @Param('id') id: string, @Res() res: Response) {
    await this.s.access(r, o, l, 'media.view');
    const a = await this.s.db.mediaAsset.findFirst({ where: { id, organizationId: o, locationId: l } });
    if (!a) throw new NotFoundException();
    const meta = (a.metadata || {}) as Data;
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.type(a.mimeType).send(await this.s.storage.getObject(a.storageKey, meta.publicUrl));
  }
}

@PlatformRoute()
@UseGuards(PlatformAdminAuthGuard)
@Controller('platform/studio/:org/:loc')
export class PostsController extends StudioControllerBase {
  constructor(s: PostsService) {
    super(s);
  }
}

@UseGuards(OrganizationMemberGuard)
@Controller('studio/:org/:loc')
export class TenantPostsController extends StudioControllerBase {
  constructor(s: PostsService) {
    super(s);
  }
}

@Processor('studio-clock')
export class StudioClockProcessor extends WorkerHost {
  constructor(private s: PostsService) {
    super();
  }
  async process(job: Job) {
    if (job.name === 'publish') return this.s.executePost(job.data.id, job.data.at);
    if (job.name === 'generate') return this.s.generateAuto(job.data.id, job.data.at);
  }
}

@Module({
  imports: [
    AiModule,
    UsageModule,
    AgencyModule,
    GoogleModule,
    AutomationModule,
    BullModule.registerQueue({ name: 'studio-clock' }),
  ],
  controllers: [PostsController, TenantPostsController, PlatformMediaController, TenantMediaController],
  providers: [PostsService, LocalAssetStorage, ImageGenerationProvider, StudioClockProcessor],
})
export class PostsModule {}
