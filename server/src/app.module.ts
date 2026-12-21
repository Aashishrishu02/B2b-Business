import { ReadCacheInterceptor } from './common/interceptors/read-cache.interceptor.js';
import { WorkflowNotificationInterceptor } from './notifications/workflow-notification.interceptor.js';
import {AdvancedAnalyticsModule} from './analytics/analytics.module.js';
import {PostsModule} from './posts/posts.module.js';
import 'dotenv/config';
import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { createObserveModule } from '@nestjs/observe';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { AgencyModule } from './agency/agency.module.js';
import { AiModule } from './ai/ai.module.js';
import { AuditModule } from './audit/audit.module.js';
import { AutomationModule } from './automation/automation.module.js';
import { AuthModule } from './auth/auth.module.js';
import { BillingModule } from './billing/billing.module.js';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter.js';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard.js';
import { RequestLoggingInterceptor } from './common/interceptors/request-logging.interceptor.js';
import { ResponseTransformInterceptor } from './common/interceptors/response-transform.interceptor.js';
import { RequestIdMiddleware } from './common/middleware/request-id.middleware.js';
import { AppConfigModule } from './config/app-config.module.js';
import { DatabaseModule } from './database/database.module.js';
import { HealthModule } from './health/health.module.js';
import { GoogleModule } from './google/google.module.js';
import { Ga4Module } from './ga4/ga4.module.js';
import { ReportsModule } from './reports/reports.module.js';
import { RankingModule } from './ranking/ranking.module.js';
import { SearchConsoleModule } from './search-console/search-console.module.js';
import { InstagramModule } from './instagram/instagram.module.js';
import { MembershipsModule } from './memberships/memberships.module.js';
import { NotificationsModule } from './notifications/notifications.module.js';
import { OrganizationsModule } from './organizations/organizations.module.js';
import { PlatformAdminModule } from './platform-admin/platform-admin.module.js';
import { PermissionsModule } from './permissions/permissions.module.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { QueueModule } from './queue/queue.module.js';
import { SubscriptionsModule } from './subscriptions/subscriptions.module.js';
import { UsageModule } from './usage/usage.module.js';
import { UsersModule } from './users/users.module.js';

export function isValidObserveTelemetryConfig(
  appKey?: string,
  appSecret?: string,
): boolean {
  const key = appKey?.trim();
  const secret = appSecret?.trim();
  return (
    Boolean(key) &&
    Boolean(secret) &&
    key !== 'YOUR_APP_KEY' &&
    secret !== 'YOUR_APP_SECRET'
  );
}

export const { ObserveModule, ObserveInstrument } = createObserveModule();

const observeAppKey = process.env.OBSERVE_APP_KEY?.trim();
const observeAppSecret = process.env.OBSERVE_APP_SECRET?.trim();
const hasValidObserveConfig = isValidObserveTelemetryConfig(
  observeAppKey,
  observeAppSecret,
);

@Module({
  imports: [
    AppConfigModule,
    AdvancedAnalyticsModule,
    PostsModule,
    ThrottlerModule.forRoot([
      {
        name: 'default',
        ttl: 60_000,
        limit: 120,
      },
    ]),
    ...(hasValidObserveConfig
      ? [
          ObserveModule.forRoot({
            appKey: observeAppKey!,
            appSecret: observeAppSecret!,
            serviceId: 'server',
          }),
        ]
      : []),
    PrismaModule,
    PermissionsModule,
    DatabaseModule,
    QueueModule,
    NotificationsModule,
    AuditModule,
    AuthModule,
    UsersModule,
    OrganizationsModule,
    MembershipsModule,
    PlatformAdminModule,
    SubscriptionsModule,
    BillingModule,
    UsageModule,
    AgencyModule,
    GoogleModule,
    Ga4Module,
    SearchConsoleModule,
    InstagramModule,
    ReportsModule,
    RankingModule,
    AiModule,
    AutomationModule,
    HealthModule,
  ],
  controllers: [AppController],
  providers: [
    { provide: APP_INTERCEPTOR, useClass: ReadCacheInterceptor },
    AppService,
    { provide: APP_INTERCEPTOR, useExisting: WorkflowNotificationInterceptor },
    {
      provide: APP_GUARD,
      useClass: JwtAuthGuard,
    },
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
    {
      provide: APP_FILTER,
      useClass: AllExceptionsFilter,
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: RequestLoggingInterceptor,
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: ResponseTransformInterceptor,
    },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(RequestIdMiddleware).forRoutes('*');
  }
}
