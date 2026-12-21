import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { TenantAccessPolicyService } from '../agency/tenant-access-policy.service.js';
import { AuditService } from '../audit/audit.service.js';
import {
  PERMISSION_KEYS,
  type PermissionKey,
} from '../common/constants/permissions.constants.js';
import type { OrganizationContext } from '../common/types/auth.types.js';
import { AuditActorType, PlatformRole } from '../generated/prisma/enums.js';
import { TokenEncryptionService } from '../google/token-encryption.service.js';
import { PermissionsService } from '../permissions/permissions.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RedisService } from '../queue/redis.service.js';
import type {
  InstagramCallbackQueryDto,
  InstagramConnectQueryDto,
  InstagramDiscoverQueryDto,
  InstagramInsightsQueryDto,
  InstagramMapAccountDto,
  InstagramUpdateAccountDto,
} from './dto/instagram.dto.js';
import { InstagramApiClientService } from './instagram-api-client.service.js';
import {
  INSTAGRAM_CACHE_PREFIX,
  INSTAGRAM_CACHE_TTL_SECONDS,
  INSTAGRAM_OAUTH_STATE_PREFIX,
  INSTAGRAM_OAUTH_STATE_TTL_SECONDS,
  parseMetaApiError,
  type DiscoveredInstagramAccount,
  type InstagramMediaInsightItem,
} from './instagram.types.js';

export type InstagramActor =
  | {
      kind: 'USER';
      userId: string;
      orgContext: OrganizationContext;
      ipAddress?: string;
      userAgent?: string;
    }
  | {
      kind: 'PLATFORM_ADMIN';
      adminId: string;
      role: PlatformRole;
      organizationId: string;
      ipAddress?: string;
      userAgent?: string;
    };

interface StoredInstagramOAuthState {
  organizationId: string;
  actorKind: 'USER' | 'PLATFORM_ADMIN';
  actorId: string;
  returnPath: string;
  connectionId?: string;
  createdAt: string;
}

const SAFE_CONNECTION_SELECT = {
  id: true,
  organizationId: true,
  metaUserId: true,
  metaUserName: true,
  metaUserEmail: true,
  tokenExpiresAt: true,
  grantedScopes: true,
  status: true,
  connectedAt: true,
  lastRefreshedAt: true,
  lastSyncedAt: true,
  lastError: true,
  createdAt: true,
  updatedAt: true,
} as const;

const SAFE_ACCOUNT_SELECT = {
  id: true,
  organizationId: true,
  locationId: true,
  connectionId: true,
  igUserId: true,
  facebookPageId: true,
  facebookPageName: true,
  username: true,
  name: true,
  accountType: true,
  profilePictureUrl: true,
  biography: true,
  website: true,
  followersCount: true,
  followsCount: true,
  mediaCount: true,
  isDefault: true,
  isActive: true,
  lastSyncedAt: true,
  lastError: true,
  createdAt: true,
  updatedAt: true,
  location: { select: { id: true, name: true } },
  connection: {
    select: {
      id: true,
      metaUserName: true,
      status: true,
      tokenExpiresAt: true,
      lastRefreshedAt: true,
    },
  },
} as const;

function sanitizeReturnPath(raw?: string): string {
  const value = (raw ?? '/instagram').trim();
  if (!value.startsWith('/') || value.startsWith('//') || value.includes('\\')) {
    return '/instagram';
  }
  return value.slice(0, 180);
}

function resolveDateRange(query: InstagramInsightsQueryDto): {
  startDate: string;
  endDate: string;
  sinceUnix: number;
  untilUnix: number;
} {
  const today = new Date();
  const formatDay = (d: Date) => d.toISOString().slice(0, 10);

  if (query.preset === 'custom' && query.startDate && query.endDate) {
    const startMs = Date.parse(`${query.startDate}T00:00:00Z`);
    const endMs = Date.parse(`${query.endDate}T23:59:59Z`);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) {
      throw new BadRequestException('Invalid custom date range');
    }
    const maxSpanMs = 365 * 86_400_000;
    if (endMs - startMs > maxSpanMs) {
      throw new BadRequestException('Date range cannot exceed 365 days');
    }
    return {
      startDate: query.startDate,
      endDate: query.endDate,
      sinceUnix: Math.floor(startMs / 1000),
      untilUnix: Math.floor(endMs / 1000),
    };
  }

  const days = query.preset === '7d' ? 7 : query.preset === '90d' ? 90 : 30;
  const end = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
  const start = new Date(end.getTime() - (days - 1) * 86_400_000);
  return {
    startDate: formatDay(start),
    endDate: formatDay(end),
    sinceUnix: Math.floor(start.getTime() / 1000),
    untilUnix: Math.floor((end.getTime() + 86_399_000) / 1000),
  };
}

@Injectable()
export class InstagramService {
  private readonly logger = new Logger(InstagramService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly apiClient: InstagramApiClientService,
    private readonly tokenEncryption: TokenEncryptionService,
    private readonly permissions: PermissionsService,
    private readonly accessPolicy: TenantAccessPolicyService,
    private readonly configService: ConfigService,
    @Optional() private readonly redis?: RedisService,
    @Optional() private readonly auditService?: AuditService,
  ) {}

  private getStateSigningSecret(): string {
    return (
      this.configService.get<string>('jwt.accessSecret') ??
      process.env.JWT_ACCESS_SECRET ??
      'instagram-oauth-dev-secret'
    );
  }

  private signNonce(nonce: string): string {
    return createHmac('sha256', this.getStateSigningSecret())
      .update(`instagram:${nonce}`)
      .digest('base64url');
  }

  private encodeState(nonce: string): string {
    return `${nonce}.${this.signNonce(nonce)}`;
  }

  private verifyState(rawState: string): string | null {
    const parts = rawState.split('.');
    if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
    const expected = this.signNonce(parts[0]);
    const a = Buffer.from(parts[1]);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
    return parts[0];
  }

  private async assertAccess(
    actor: InstagramActor,
    permission: PermissionKey,
    locationId?: string | null,
  ): Promise<string> {
    if (actor.kind === 'PLATFORM_ADMIN') {
      await this.permissions.assertPlatformAccess(
        actor.adminId,
        actor.role,
        [permission],
        actor.organizationId,
      );
      if (locationId) {
        const loc = await this.prisma.location.findFirst({
          where: { id: locationId, organizationId: actor.organizationId },
          select: { id: true },
        });
        if (!loc) {
          throw new NotFoundException('Location not found in this business');
        }
      }
      return actor.organizationId;
    }

    const orgId = actor.orgContext.organizationId;
    await this.permissions.assertTenantPermissions(
      actor.userId,
      orgId,
      actor.orgContext.role,
      [permission],
    );
    if (locationId) {
      const scope = await this.accessPolicy.resolveLocationAccessScope(
        actor.orgContext,
        actor.userId,
      );
      if (!scope.unrestricted && !scope.allowedLocationIds?.includes(locationId)) {
        throw new ForbiddenException('Location is not assigned to this user');
      }
      const loc = await this.prisma.location.findFirst({
        where: { id: locationId, organizationId: orgId },
        select: { id: true },
      });
      if (!loc) {
        throw new NotFoundException('Location not found in this business');
      }
    }
    return orgId;
  }

  private async getAllowedLocationIds(actor: InstagramActor): Promise<string[] | null> {
    if (actor.kind === 'PLATFORM_ADMIN') return null;
    const scope = await this.accessPolicy.resolveLocationAccessScope(
      actor.orgContext,
      actor.userId,
    );
    return scope.unrestricted ? null : scope.allowedLocationIds ?? [];
  }

  private async recordAudit(
    actor: InstagramActor | { organizationId: string; actorKind: 'SYSTEM' },
    action: string,
    resourceType: string,
    resourceId?: string,
    metadata?: Record<string, unknown>,
  ): Promise<void> {
    if (!this.auditService) return;
    if ('actorKind' in actor) {
      await this.auditService.record({
        actorType: AuditActorType.SYSTEM,
        organizationId: actor.organizationId,
        action,
        resourceType,
        resourceId,
        metadata,
      });
      return;
    }
    const orgId = actor.kind === 'PLATFORM_ADMIN' ? actor.organizationId : actor.orgContext.organizationId;
    await this.auditService.record({
      actorType: actor.kind === 'PLATFORM_ADMIN' ? AuditActorType.PLATFORM_ADMIN : AuditActorType.USER,
      platformAdminId: actor.kind === 'PLATFORM_ADMIN' ? actor.adminId : undefined,
      userId: actor.kind === 'USER' ? actor.userId : undefined,
      organizationId: orgId,
      action,
      resourceType,
      resourceId,
      metadata,
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
    });
  }

  private async invalidateOrgCache(organizationId: string): Promise<void> {
    if (!this.redis) return;
    try {
      const client = this.redis.getClient();
      const keys = await client.keys(`${INSTAGRAM_CACHE_PREFIX}${organizationId}:*`);
      if (keys.length > 0) await client.del(...keys);
    } catch {
      // Cache invalidation failure is non-fatal
    }
  }

  private handleMetaError(
    error: unknown,
    connectionId?: string,
    organizationId?: string,
  ): never {
    const parsed = parseMetaApiError(error);
    if (connectionId && organizationId && parsed.isAuthError) {
      void this.prisma.instagramConnection
        .updateMany({
          where: { id: connectionId, organizationId },
          data: { status: 'REAUTH_REQUIRED', lastError: parsed.message },
        })
        .catch(() => undefined);
    }
    if (parsed.isAuthError) {
      throw new UnauthorizedException(
        parsed.category === 'TOKEN_EXPIRED'
          ? 'Instagram access token has expired. Please reconnect your Meta account.'
          : 'Instagram authorization was revoked or invalidated. Please reconnect your Meta account.',
      );
    }
    if (parsed.isRateLimited) {
      throw new HttpException(
        `Meta Instagram API rate limit reached. Please wait briefly before retrying. (${parsed.message})`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    if (parsed.isPermissionDenied) {
      throw new ForbiddenException(
        `Missing or revoked Meta Instagram permission: ${parsed.message}. Ensure instagram_basic, instagram_manage_insights, pages_show_list, and pages_read_engagement are granted.`,
      );
    }
    if (parsed.isTransient) {
      throw new ServiceUnavailableException(
        `Meta Instagram Graph API is temporarily unavailable: ${parsed.message}`,
      );
    }
    throw new BadRequestException(`Meta Instagram API error: ${parsed.message}`);
  }

  private async getUsableAccessToken(
    organizationId: string,
    connectionId: string,
  ): Promise<{
    connection: {
      id: string;
      status: string;
      tokenExpiresAt: Date | null;
      accessTokenEncrypted: string;
    };
    accessToken: string;
  }> {
    const conn = await this.prisma.instagramConnection.findFirst({
      where: { id: connectionId, organizationId },
      select: {
        id: true,
        status: true,
        tokenExpiresAt: true,
        accessTokenEncrypted: true,
      },
    });
    if (!conn) {
      throw new NotFoundException('Instagram connection not found for this business');
    }
    if (conn.status === 'DISCONNECTED') {
      throw new ConflictException('Instagram connection is disconnected. Connect again to resume syncing.');
    }
    if (conn.status === 'REAUTH_REQUIRED') {
      throw new UnauthorizedException('Instagram connection requires re-authentication before syncing.');
    }
    if (conn.tokenExpiresAt && conn.tokenExpiresAt.getTime() <= Date.now()) {
      await this.prisma.instagramConnection.update({
        where: { id: conn.id },
        data: { status: 'REAUTH_REQUIRED', lastError: 'Long-lived Meta access token expired.' },
      });
      throw new UnauthorizedException('Instagram access token expired. Please reconnect your Meta account.');
    }
    const accessToken = this.tokenEncryption.decrypt(conn.accessTokenEncrypted);
    if (!accessToken || accessToken === 'DISCONNECTED') {
      throw new UnauthorizedException('Stored Instagram credentials are unavailable. Please reconnect.');
    }
    return { connection: conn, accessToken };
  }

  async getStatus(actor: InstagramActor) {
    const organizationId = await this.assertAccess(actor, PERMISSION_KEYS.INSTAGRAM_VIEW);
    const allowedLocationIds = await this.getAllowedLocationIds(actor);
    const configStatus = this.apiClient.getConfigurationStatus();

    const [connections, accounts] = await Promise.all([
      this.prisma.instagramConnection.findMany({
        where: { organizationId },
        select: SAFE_CONNECTION_SELECT,
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.instagramAccount.findMany({
        where: {
          organizationId,
          ...(allowedLocationIds !== null
            ? { OR: [{ locationId: null }, { locationId: { in: allowedLocationIds } }] }
            : {}),
        },
        select: SAFE_ACCOUNT_SELECT,
        orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }],
      }),
    ]);

    return {
      metaConfig: configStatus,
      connections,
      accounts,
    };
  }

  async getAuthorizationUrl(actor: InstagramActor, query: InstagramConnectQueryDto) {
    const organizationId = await this.assertAccess(actor, PERMISSION_KEYS.INSTAGRAM_MANAGE);
    this.apiClient.ensureConfigured();

    if (query.connectionId) {
      const existing = await this.prisma.instagramConnection.findFirst({
        where: { id: query.connectionId, organizationId },
        select: { id: true },
      });
      if (!existing) {
        throw new NotFoundException('Instagram connection not found for reconnect');
      }
    }

    const nonce = randomBytes(24).toString('base64url');
    const statePayload: StoredInstagramOAuthState = {
      organizationId,
      actorKind: actor.kind,
      actorId: actor.kind === 'PLATFORM_ADMIN' ? actor.adminId : actor.userId,
      returnPath: sanitizeReturnPath(query.returnPath),
      connectionId: query.connectionId,
      createdAt: new Date().toISOString(),
    };

    if (!this.redis) {
      throw new ServiceUnavailableException('Redis state store is required for OAuth authorization.');
    }
    await this.redis
      .getClient()
      .set(
        `${INSTAGRAM_OAUTH_STATE_PREFIX}${nonce}`,
        JSON.stringify(statePayload),
        'EX',
        INSTAGRAM_OAUTH_STATE_TTL_SECONDS,
      );

    const authorizationUrl = this.apiClient.buildAuthorizationUrl(this.encodeState(nonce));
    return {
      authorizationUrl,
      expiresInSeconds: INSTAGRAM_OAUTH_STATE_TTL_SECONDS,
    };
  }

  async handleOAuthCallback(query: InstagramCallbackQueryDto): Promise<{
    redirectUrl: string;
  }> {
    const frontendUrl = (
      this.configService.get<string>('frontendUrl') ??
      process.env.FRONTEND_URL ??
      'http://localhost:5173'
    ).replace(/\/+$/, '');

    const makeRedirect = (path: string, params: Record<string, string>) => {
      const url = new URL(`${frontendUrl}${sanitizeReturnPath(path)}`);
      for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
      return url.toString();
    };

    if (query.error) {
      return {
        redirectUrl: makeRedirect('/instagram', {
          instagram_error: query.error_description || query.error,
        }),
      };
    }

    if (!query.code || !query.state) {
      return {
        redirectUrl: makeRedirect('/instagram', {
          instagram_error: 'Missing OAuth code or state from Meta callback.',
        }),
      };
    }

    const nonce = this.verifyState(query.state);
    if (!nonce || !this.redis) {
      return {
        redirectUrl: makeRedirect('/instagram', {
          instagram_error: 'Invalid or expired OAuth state. Please try connecting again.',
        }),
      };
    }

    const stateKey = `${INSTAGRAM_OAUTH_STATE_PREFIX}${nonce}`;
    const rawState = await this.redis.getClient().get(stateKey);
    if (!rawState) {
      return {
        redirectUrl: makeRedirect('/instagram', {
          instagram_error: 'OAuth session expired or already used. Please retry connecting.',
        }),
      };
    }
    await this.redis.getClient().del(stateKey);
    const state = JSON.parse(rawState) as StoredInstagramOAuthState;

    try {
      const shortLived = await this.apiClient.exchangeCodeForShortLivedToken(query.code);
      const longLived = await this.apiClient
        .exchangeForLongLivedToken(shortLived.accessToken)
        .catch(() => shortLived);

      const [me, grantedScopes] = await Promise.all([
        this.apiClient.getMe(longLived.accessToken),
        this.apiClient.getGrantedPermissions(longLived.accessToken).catch(() => []),
      ]);

      const tokenExpiresAt = longLived.expiresIn
        ? new Date(Date.now() + longLived.expiresIn * 1000)
        : new Date(Date.now() + 60 * 86_400_000);
      const encrypted = this.tokenEncryption.encrypt(longLived.accessToken);

      const connection = await this.prisma.instagramConnection.upsert({
        where: {
          organizationId_metaUserId: {
            organizationId: state.organizationId,
            metaUserId: me.id,
          },
        },
        create: {
          organizationId: state.organizationId,
          metaUserId: me.id,
          metaUserName: me.name ?? null,
          metaUserEmail: me.email ?? null,
          accessTokenEncrypted: encrypted,
          tokenExpiresAt,
          grantedScopes,
          status: 'ACTIVE',
          lastRefreshedAt: new Date(),
        },
        update: {
          metaUserName: me.name ?? undefined,
          metaUserEmail: me.email ?? undefined,
          accessTokenEncrypted: encrypted,
          tokenExpiresAt,
          grantedScopes,
          status: 'ACTIVE',
          lastRefreshedAt: new Date(),
          lastError: null,
        },
        select: SAFE_CONNECTION_SELECT,
      });

      await this.invalidateOrgCache(state.organizationId);
      await this.recordAudit(
        { organizationId: state.organizationId, actorKind: 'SYSTEM' },
        'INSTAGRAM_CONNECTED',
        'InstagramConnection',
        connection.id,
        { metaUserId: me.id, grantedScopes },
      );

      return {
        redirectUrl: makeRedirect(state.returnPath, {
          instagram_connected: connection.id,
        }),
      };
    } catch (err) {
      const parsed = parseMetaApiError(err);
      this.logger.warn(`Instagram OAuth callback failed: ${parsed.message}`);
      return {
        redirectUrl: makeRedirect(state.returnPath, {
          instagram_error: parsed.message,
        }),
      };
    }
  }

  async refreshToken(actor: InstagramActor, connectionId: string) {
    const organizationId = await this.assertAccess(actor, PERMISSION_KEYS.INSTAGRAM_MANAGE);
    const { connection, accessToken } = await this.getUsableAccessToken(organizationId, connectionId);

    try {
      const refreshed = await this.apiClient.exchangeForLongLivedToken(accessToken);
      const tokenExpiresAt = refreshed.expiresIn
        ? new Date(Date.now() + refreshed.expiresIn * 1000)
        : new Date(Date.now() + 60 * 86_400_000);
      const updated = await this.prisma.instagramConnection.update({
        where: { id: connection.id },
        data: {
          accessTokenEncrypted: this.tokenEncryption.encrypt(refreshed.accessToken),
          tokenExpiresAt,
          lastRefreshedAt: new Date(),
          status: 'ACTIVE',
          lastError: null,
        },
        select: SAFE_CONNECTION_SELECT,
      });
      await this.recordAudit(actor, 'INSTAGRAM_TOKEN_REFRESHED', 'InstagramConnection', connection.id);
      return updated;
    } catch (err) {
      this.handleMetaError(err, connection.id, organizationId);
    }
  }

  async disconnect(actor: InstagramActor, connectionId: string) {
    const organizationId = await this.assertAccess(actor, PERMISSION_KEYS.INSTAGRAM_MANAGE);
    const conn = await this.prisma.instagramConnection.findFirst({
      where: { id: connectionId, organizationId },
      select: { id: true },
    });
    if (!conn) {
      throw new NotFoundException('Instagram connection not found for this business');
    }

    const [updated] = await this.prisma.$transaction([
      this.prisma.instagramConnection.update({
        where: { id: conn.id },
        data: {
          status: 'DISCONNECTED',
          accessTokenEncrypted: this.tokenEncryption.encrypt('DISCONNECTED'),
          tokenExpiresAt: null,
          lastError: null,
        },
        select: SAFE_CONNECTION_SELECT,
      }),
      this.prisma.instagramAccount.updateMany({
        where: { connectionId: conn.id, organizationId },
        data: {
          isActive: false,
          isDefault: false,
          pageAccessTokenEncrypted: null,
        },
      }),
    ]);

    await this.invalidateOrgCache(organizationId);
    await this.recordAudit(actor, 'INSTAGRAM_DISCONNECTED', 'InstagramConnection', conn.id);
    return { disconnected: true, connection: updated };
  }

  async discoverAccounts(actor: InstagramActor, query: InstagramDiscoverQueryDto) {
    const organizationId = await this.assertAccess(actor, PERMISSION_KEYS.INSTAGRAM_MANAGE);
    const connections = await this.prisma.instagramConnection.findMany({
      where: {
        organizationId,
        status: 'ACTIVE',
        ...(query.connectionId ? { id: query.connectionId } : {}),
      },
      select: { id: true, metaUserName: true },
    });
    if (connections.length === 0) {
      throw new BadRequestException('No active Instagram connection found. Connect a Meta account first.');
    }

    const discovered: Array<Omit<DiscoveredInstagramAccount, 'pageAccessToken'> & { connectionId: string; alreadyMapped: boolean }> = [];
    let pagesWithoutInstagramCount = 0;
    let totalPagesInspected = 0;

    const existingAccounts = await this.prisma.instagramAccount.findMany({
      where: { organizationId },
      select: { igUserId: true },
    });
    const existingSet = new Set(existingAccounts.map((a) => a.igUserId));

    for (const conn of connections) {
      const { accessToken } = await this.getUsableAccessToken(organizationId, conn.id);
      try {
        const res = await this.apiClient.discoverProfessionalAccounts(accessToken);
        pagesWithoutInstagramCount += res.pagesWithoutInstagramCount;
        totalPagesInspected += res.totalPagesInspected;
        for (const acc of res.accounts) {
          const { pageAccessToken: _omit, ...safe } = acc;
          void _omit;
          discovered.push({
            ...safe,
            connectionId: conn.id,
            alreadyMapped: existingSet.has(acc.igUserId),
          });
        }
      } catch (err) {
        this.handleMetaError(err, conn.id, organizationId);
      }
    }

    return {
      accounts: discovered,
      pagesWithoutInstagramCount,
      totalPagesInspected,
      notice:
        pagesWithoutInstagramCount > 0
          ? `${pagesWithoutInstagramCount} Facebook Page(s) had no linked Instagram Professional (Business or Creator) account.`
          : null,
    };
  }

  async mapAccount(actor: InstagramActor, dto: InstagramMapAccountDto) {
    const organizationId = await this.assertAccess(
      actor,
      PERMISSION_KEYS.INSTAGRAM_MANAGE,
      dto.locationId ?? null,
    );
    const { connection, accessToken } = await this.getUsableAccessToken(
      organizationId,
      dto.connectionId,
    );

    let match: DiscoveredInstagramAccount | undefined;
    try {
      const res = await this.apiClient.discoverProfessionalAccounts(accessToken);
      match = res.accounts.find((a) => a.igUserId === dto.igUserId);
    } catch (err) {
      this.handleMetaError(err, connection.id, organizationId);
    }

    if (!match) {
      throw new NotFoundException(
        'Instagram Professional account not found or not accessible through this Meta connection.',
      );
    }

    if (dto.isDefault) {
      await this.prisma.instagramAccount.updateMany({
        where: { organizationId, isDefault: true },
        data: { isDefault: false },
      });
    }

    const mapped = await this.prisma.instagramAccount.upsert({
      where: {
        organizationId_igUserId: {
          organizationId,
          igUserId: match.igUserId,
        },
      },
      create: {
        organizationId,
        locationId: dto.locationId ?? null,
        connectionId: connection.id,
        igUserId: match.igUserId,
        facebookPageId: match.facebookPageId,
        facebookPageName: match.facebookPageName,
        pageAccessTokenEncrypted: match.pageAccessToken
          ? this.tokenEncryption.encrypt(match.pageAccessToken)
          : null,
        username: match.username,
        name: match.name,
        accountType: match.accountType,
        profilePictureUrl: match.profilePictureUrl,
        biography: match.biography,
        website: match.website,
        followersCount: match.followersCount,
        followsCount: match.followsCount,
        mediaCount: match.mediaCount,
        isDefault: Boolean(dto.isDefault),
        isActive: true,
        lastSyncedAt: new Date(),
      },
      update: {
        locationId: dto.locationId ?? null,
        connectionId: connection.id,
        facebookPageId: match.facebookPageId,
        facebookPageName: match.facebookPageName,
        ...(match.pageAccessToken
          ? { pageAccessTokenEncrypted: this.tokenEncryption.encrypt(match.pageAccessToken) }
          : {}),
        username: match.username,
        name: match.name,
        profilePictureUrl: match.profilePictureUrl,
        biography: match.biography,
        website: match.website,
        followersCount: match.followersCount,
        followsCount: match.followsCount,
        mediaCount: match.mediaCount,
        ...(dto.isDefault !== undefined ? { isDefault: dto.isDefault } : {}),
        isActive: true,
        lastSyncedAt: new Date(),
        lastError: null,
      },
      select: SAFE_ACCOUNT_SELECT,
    });

    await this.invalidateOrgCache(organizationId);
    await this.recordAudit(actor, 'INSTAGRAM_ACCOUNT_MAPPED', 'InstagramAccount', mapped.id, {
      igUserId: mapped.igUserId,
      username: mapped.username,
      locationId: mapped.locationId,
    });
    return mapped;
  }

  async updateAccountMapping(
    actor: InstagramActor,
    accountId: string,
    dto: InstagramUpdateAccountDto,
  ) {
    const organizationId = await this.assertAccess(
      actor,
      PERMISSION_KEYS.INSTAGRAM_MANAGE,
      dto.locationId ?? null,
    );
    const existing = await this.prisma.instagramAccount.findFirst({
      where: { id: accountId, organizationId },
      select: { id: true, locationId: true },
    });
    if (!existing) {
      throw new NotFoundException('Mapped Instagram account not found');
    }

    if (dto.isDefault) {
      await this.prisma.instagramAccount.updateMany({
        where: { organizationId, isDefault: true, id: { not: accountId } },
        data: { isDefault: false },
      });
    }

    const updated = await this.prisma.instagramAccount.update({
      where: { id: accountId },
      data: {
        ...(dto.locationId !== undefined ? { locationId: dto.locationId } : {}),
        ...(dto.isDefault !== undefined ? { isDefault: dto.isDefault } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
      },
      select: SAFE_ACCOUNT_SELECT,
    });
    await this.invalidateOrgCache(organizationId);
    await this.recordAudit(actor, 'INSTAGRAM_ACCOUNT_UPDATED', 'InstagramAccount', updated.id);
    return updated;
  }

  async removeAccountMapping(actor: InstagramActor, accountId: string) {
    const organizationId = await this.assertAccess(actor, PERMISSION_KEYS.INSTAGRAM_MANAGE);
    const existing = await this.prisma.instagramAccount.findFirst({
      where: { id: accountId, organizationId },
      select: { id: true, username: true },
    });
    if (!existing) {
      throw new NotFoundException('Mapped Instagram account not found');
    }
    await this.prisma.instagramAccount.delete({ where: { id: accountId } });
    await this.invalidateOrgCache(organizationId);
    await this.recordAudit(actor, 'INSTAGRAM_ACCOUNT_REMOVED', 'InstagramAccount', accountId, {
      username: existing.username,
    });
    return { deleted: true, id: accountId };
  }

  async getInsights(actor: InstagramActor, query: InstagramInsightsQueryDto) {
    const organizationId = await this.assertAccess(
      actor,
      PERMISSION_KEYS.INSTAGRAM_VIEW,
      query.locationId ?? null,
    );
    const allowedLocationIds = await this.getAllowedLocationIds(actor);
    const { startDate, endDate, sinceUnix, untilUnix } = resolveDateRange(query);

    const account = await this.prisma.instagramAccount.findFirst({
      where: {
        organizationId,
        isActive: true,
        ...(query.accountId ? { id: query.accountId } : {}),
        ...(query.locationId ? { locationId: query.locationId } : {}),
        ...(allowedLocationIds !== null
          ? { OR: [{ locationId: null }, { locationId: { in: allowedLocationIds } }] }
          : {}),
      },
      select: SAFE_ACCOUNT_SELECT,
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }],
    });

    if (!account) {
      return {
        status: 'NOT_MAPPED' as const,
        account: null,
        dateRange: { startDate, endDate },
        profile: null,
        totals: {
          followers: null,
          follows: null,
          mediaCount: null,
          reach: null,
          views: null,
          accountsEngaged: null,
          totalInteractions: null,
          followerCountDelta: null,
        },
        series: [],
        media: [] as InstagramMediaInsightItem[],
        warnings: [],
        cached: false,
      };
    }

    const cacheKey = `${INSTAGRAM_CACHE_PREFIX}${organizationId}:${account.id}:${startDate}:${endDate}`;
    if (!query.forceRefresh && this.redis) {
      try {
        const cached = await this.redis.getClient().get(cacheKey);
        if (cached) {
          return { ...JSON.parse(cached), cached: true };
        }
      } catch {
        // Proceed to live fetch
      }
    }

    const { connection, accessToken } = await this.getUsableAccessToken(
      organizationId,
      account.connectionId,
    );

    try {
      const [profile, accountInsights, media] = await Promise.all([
        this.apiClient.getProfile(account.igUserId, accessToken),
        this.apiClient.getAccountInsights(account.igUserId, accessToken, sinceUnix, untilUnix),
        this.apiClient.getRecentMediaWithInsights(account.igUserId, accessToken, 12),
      ]);

      const now = new Date();
      await this.prisma.instagramAccount.update({
        where: { id: account.id },
        data: {
          username: profile.username || account.username,
          name: profile.name ?? account.name,
          profilePictureUrl: profile.profile_picture_url ?? account.profilePictureUrl,
          biography: profile.biography ?? account.biography,
          website: profile.website ?? account.website,
          followersCount: typeof profile.followers_count === 'number' ? profile.followers_count : account.followersCount,
          followsCount: typeof profile.follows_count === 'number' ? profile.follows_count : account.followsCount,
          mediaCount: typeof profile.media_count === 'number' ? profile.media_count : account.mediaCount,
          lastSyncedAt: now,
          lastError: null,
        },
      });
      await this.prisma.instagramConnection.update({
        where: { id: connection.id },
        data: { lastSyncedAt: now, lastError: null },
      });

      // Persist daily real insight snapshots cleanly
      if (accountInsights.series.length > 0 && typeof this.prisma.instagramInsightSnapshot?.upsert === 'function') {
        for (const pt of accountInsights.series) {
          await this.prisma.instagramInsightSnapshot.upsert({
            where: {
              instagramAccountId_metricDate: {
                instagramAccountId: account.id,
                metricDate: pt.date,
              },
            },
            create: {
              organizationId,
              instagramAccountId: account.id,
              metricDate: pt.date,
              reach: pt.reach,
              views: pt.views,
              accountsEngaged: pt.accountsEngaged,
              totalInteractions: pt.totalInteractions,
              followerCountDelta: pt.followerCountDelta,
              syncedAt: now,
            },
            update: {
              reach: pt.reach,
              views: pt.views,
              accountsEngaged: pt.accountsEngaged,
              totalInteractions: pt.totalInteractions,
              followerCountDelta: pt.followerCountDelta,
              syncedAt: now,
            },
          });
        }
      }

      const payload = {
        status: 'SYNCED' as const,
        account: {
          ...account,
          username: profile.username || account.username,
          name: profile.name ?? account.name,
          profilePictureUrl: profile.profile_picture_url ?? account.profilePictureUrl,
          biography: profile.biography ?? account.biography,
          website: profile.website ?? account.website,
          lastSyncedAt: now.toISOString(),
        },
        dateRange: { startDate, endDate },
        profile: {
          id: profile.id,
          username: profile.username,
          name: profile.name ?? null,
          profilePictureUrl: profile.profile_picture_url ?? null,
          biography: profile.biography ?? null,
          website: profile.website ?? null,
          followersCount: profile.followers_count ?? null,
          followsCount: profile.follows_count ?? null,
          mediaCount: profile.media_count ?? null,
        },
        totals: {
          followers: profile.followers_count ?? null,
          follows: profile.follows_count ?? null,
          mediaCount: profile.media_count ?? null,
          ...accountInsights.totals,
        },
        series: accountInsights.series,
        media,
        warnings: accountInsights.warnings,
        syncedAt: now.toISOString(),
        cached: false,
      };

      if (this.redis) {
        try {
          await this.redis
            .getClient()
            .set(cacheKey, JSON.stringify(payload), 'EX', INSTAGRAM_CACHE_TTL_SECONDS);
        } catch {
          // Non-fatal
        }
      }

      return payload;
    } catch (err) {
      const parsed = parseMetaApiError(err);
      await this.prisma.instagramAccount.update({
        where: { id: account.id },
        data: { lastError: parsed.message },
      });
      this.handleMetaError(err, connection.id, organizationId);
    }
  }
}
