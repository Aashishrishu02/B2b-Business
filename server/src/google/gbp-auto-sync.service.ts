import {
  Injectable,
  Logger,
  OnModuleInit,
  OnModuleDestroy,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EmergencyStopService } from '../automation/emergency-stop.service.js';
import {
  GoogleConnectionStatus,
  OrganizationStatus,
  SyncJobStatus,
  SyncJobType,
} from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RedisService } from '../queue/redis.service.js';
import { GbpSyncQueueService } from './gbp-sync.processor.js';

@Injectable()
export class GbpAutoSyncService
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(GbpAutoSyncService.name);
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = false;
  private stopped = false;

  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly queue: GbpSyncQueueService,
    private readonly emergencyStop: EmergencyStopService,
  ) {}

  onModuleInit(): void {
    if (this.config.get<string>('GBP_AUTO_SYNC_ENABLED') !== 'true') {
      return;
    }

    this.timer = setInterval(() => {
      void this.tick();
    }, 60_000);

    this.timer.unref();
    this.logger.log('Automatic GBP synchronization enabled');
  }

  onModuleDestroy(): void {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
  }

  private async tick(): Promise<void> {
    if (this.running || this.stopped) return;
    this.running = true;

    try {
      const stop = await this.emergencyStop.getStatus();
      if (!stop.verified || stop.active) return;

      const redis = this.redis.getClient();

      // Distributed scheduling window: one dispatcher per minute.
      const window = Math.floor(Date.now() / 60_000);
      const acquired = await redis.set(
        `gbp:auto-sync:dispatch:${window}`,
        '1',
        'EX',
        120,
        'NX',
      );

      if (acquired !== 'OK') return;

      const interval = (key: string, fallback: number) => {
        const value = Number(this.config.get<string>(key));
        return Number.isFinite(value) && value >= fallback
          ? Math.min(value, 10080)
          : fallback;
      };

      const schedules = [
        {
          type: SyncJobType.REVIEWS_SYNC,
          minutes: interval('GBP_SYNC_REVIEWS_MINUTES', 5),
        },
        {
          type: SyncJobType.POSTS_SYNC,
          minutes: interval('GBP_SYNC_POSTS_MINUTES', 5),
        },
        {
          type: SyncJobType.MEDIA_SYNC,
          minutes: interval('GBP_SYNC_MEDIA_MINUTES', 15),
        },
        {
          type: SyncJobType.PERFORMANCE_SYNC,
          minutes: interval('GBP_SYNC_PERFORMANCE_MINUTES', 360),
        },
      ];

      const locationCursorKey = 'gbp:auto-sync:location-cursor';
      const initialLocationCursor = await redis.get(locationCursorKey);
      let cursor = initialLocationCursor ?? undefined;
      let wrapped = !initialLocationCursor;
      let queued = 0;

      // Account-level profile synchronization.
      const profileMinutes = interval(
        'GBP_SYNC_PROFILE_MINUTES',
        60,
      );

      const accountCursorKey = 'gbp:auto-sync:account-cursor';
      let accountCursor = await redis.get(accountCursorKey);
      let accounts = await this.prisma.googleAccount.findMany({
        where: {
          ...(accountCursor ? { id: { gt: accountCursor } } : {}),
          status: GoogleConnectionStatus.ACTIVE,
          organization: {
            status: OrganizationStatus.ACTIVE,
          },
          googleConnection: {
            is: {
              status: GoogleConnectionStatus.ACTIVE,
            },
          },
        },
        select: {
          id: true,
          organizationId: true,
          googleConnectionId: true,
          agencyClientId: true,
        },
        orderBy: { id: 'asc' },
        take: 50,
      });
      if (accounts.length === 0 && accountCursor) {
        accountCursor = null;
        accounts = await this.prisma.googleAccount.findMany({
          where: {
            status: GoogleConnectionStatus.ACTIVE,
            organization: { status: OrganizationStatus.ACTIVE },
            googleConnection: {
              is: { status: GoogleConnectionStatus.ACTIVE },
            },
          },
          select: {
            id: true,
            organizationId: true,
            googleConnectionId: true,
            agencyClientId: true,
          },
          orderBy: { id: 'asc' },
          take: 50,
        });
      }

      for (const account of accounts) {
        if (this.stopped || queued >= 5) break;
        accountCursor = account.id;
        await redis.set(accountCursorKey, accountCursor, 'EX', 2_592_000);
        if (!account.googleConnectionId) continue;

        const latest = await this.prisma.syncJob.findFirst({
          where: {
            organizationId: account.organizationId,
            googleConnectionId: account.googleConnectionId,
            jobType: SyncJobType.LOCATIONS_SYNC,
            metadata: {
              path: ['googleAccountId'],
              equals: account.id,
            },
          },
          orderBy: { createdAt: 'desc' },
          select: {
            status: true,
            createdAt: true,
            completedAt: true,
          },
        });

        if (
          latest?.status === SyncJobStatus.QUEUED ||
          latest?.status === SyncJobStatus.RUNNING
        ) continue;

        const reference =
          latest?.completedAt ?? latest?.createdAt;

        if (
          reference &&
          Date.now() - reference.getTime() <
            profileMinutes * 60_000
        ) continue;

        const active = await this.prisma.syncJob.findFirst({
          where: {
            organizationId: account.organizationId,
            status: {
              in: [
                SyncJobStatus.QUEUED,
                SyncJobStatus.RUNNING,
              ],
            },
          },
          select: { id: true },
        });

        if (active) continue;

        const currentStop =
          await this.emergencyStop.getStatus();

        if (!currentStop.verified || currentStop.active) return;

        try {
          await this.queue.enqueueSyncJob({
            organizationId: account.organizationId,
            googleConnectionId: account.googleConnectionId,
            googleAccountId: account.id,
            agencyClientId: account.agencyClientId ?? undefined,
            jobType: SyncJobType.LOCATIONS_SYNC,
          });

          queued++;
        } catch {
          this.logger.warn(
            'Automatic GBP profile sync enqueue failed',
          );
        }
      }

      while (!this.stopped && queued < 20) {
        const locations = await this.prisma.location.findMany({
          where: {
            ...(wrapped
              ? {
                  ...(cursor ? { id: { gt: cursor } } : {}),
                  ...(initialLocationCursor
                    ? { id: { lte: initialLocationCursor } }
                    : {}),
                }
              : { id: { gt: cursor } }),
            isActive: true,
            organization: {
              status: OrganizationStatus.ACTIVE,
            },
            googleAccount: {
              status: GoogleConnectionStatus.ACTIVE,
              googleConnection: {
                is: {
                  status: GoogleConnectionStatus.ACTIVE,
                },
              },
            },
          },
          select: {
            id: true,
            organizationId: true,
            googleAccount: {
              select: {
                googleConnectionId: true,
              },
            },
          },
          orderBy: { id: 'asc' },
          take: 50,
        });

        if (!locations.length) {
          if (!wrapped && initialLocationCursor) {
            wrapped = true;
            cursor = undefined;
            continue;
          }
          break;
        }

        // Batch the "latest job per location/schedule" lookup for the whole page instead of
        // issuing one findFirst per location × schedule (previously up to 150 queries per tick).
        // Only jobs that could still suppress a schedule are relevant: created or completed
        // inside the longest schedule window. Older QUEUED/RUNNING jobs are still caught by
        // the per-candidate active-job check below before anything is enqueued.
        const windowStart = new Date(
          Date.now() - Math.max(...schedules.map((s) => s.minutes)) * 60_000,
        );
        const recentJobs = await this.prisma.syncJob.findMany({
          where: {
            locationId: { in: locations.map((l) => l.id) },
            jobType: { in: schedules.map((s) => s.type) },
            OR: [
              { createdAt: { gte: windowStart } },
              { completedAt: { gte: windowStart } },
              {
                status: {
                  in: [SyncJobStatus.QUEUED, SyncJobStatus.RUNNING],
                },
              },
            ],
          },
          orderBy: { createdAt: 'desc' },
          select: {
            organizationId: true,
            locationId: true,
            jobType: true,
            status: true,
            createdAt: true,
            completedAt: true,
          },
        });
        const latestByKey = new Map<
          string,
          { status: SyncJobStatus; createdAt: Date; completedAt: Date | null }
        >();
        for (const job of recentJobs) {
          const key = `${job.organizationId}:${job.locationId}:${job.jobType}`;
          if (!latestByKey.has(key)) latestByKey.set(key, job);
        }

        for (const loc of locations) {
          if (this.stopped || queued >= 20) break;
          cursor = loc.id;
          await redis.set(locationCursorKey, cursor, 'EX', 2_592_000);

          const connectionId =
            loc.googleAccount.googleConnectionId;

          if (!connectionId) continue;

          for (const schedule of schedules) {
            if (this.stopped || queued >= 20) break;

            const latest = latestByKey.get(
              `${loc.organizationId}:${loc.id}:${schedule.type}`,
            );

            if (
              latest?.status === SyncJobStatus.QUEUED ||
              latest?.status === SyncJobStatus.RUNNING
            ) continue;

            const reference =
              latest?.completedAt ?? latest?.createdAt;

            if (
              reference &&
              Date.now() - reference.getTime() <
                schedule.minutes * 60_000
            ) continue;

            const active = await this.prisma.syncJob.findFirst({
              where: {
                organizationId: loc.organizationId,
                status: {
                  in: [
                    SyncJobStatus.QUEUED,
                    SyncJobStatus.RUNNING,
                  ],
                },
                OR: [
                  { locationId: loc.id },
                  { locationId: null },
                ],
              },
              select: { id: true },
            });

            if (active) continue;

            const currentStop =
              await this.emergencyStop.getStatus();

            if (!currentStop.verified || currentStop.active) return;
            if (this.stopped) return;

            try {
              await this.queue.enqueueSyncJob({
                organizationId: loc.organizationId,
                googleConnectionId: connectionId,
                locationId: loc.id,
                jobType: schedule.type,
              });
              queued++;
            } catch {
              this.logger.warn(
                'Automatic GBP sync enqueue failed; will retry later',
              );
            }
          }
        }

        if (locations.length < 50) {
          if (!wrapped && initialLocationCursor) {
            wrapped = true;
            cursor = undefined;
            continue;
          }
          break;
        }
      }
    } catch {
      this.logger.warn(
        'Automatic GBP sync dispatch failed; will retry later',
      );
    } finally {
      this.running = false;
    }
  }
}
