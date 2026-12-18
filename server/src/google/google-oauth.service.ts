import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { google, type Auth } from 'googleapis';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { AuditService } from '../audit/audit.service.js';
import { generateOpaqueToken } from '../common/utils/crypto.util.js';
import {
  AgencyClientStatus,
  AuditActorType,
  GoogleAuthModel,
  GoogleConnectionStatus,
  MembershipStatus,
  OrganizationRole,
  OrganizationStatus,
  PlatformAdminStatus,
  UsageMetricType,
} from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RedisService } from '../queue/redis.service.js';
import { UsageService } from '../usage/usage.service.js';
import { TokenEncryptionService } from './token-encryption.service.js';

export const GOOGLE_GBP_SCOPES = [
  'openid',
  'https://www.googleapis.com/auth/userinfo.email',
  'https://www.googleapis.com/auth/business.manage',
] as const;

export const GOOGLE_ANALYTICS_READONLY_SCOPE =
  'https://www.googleapis.com/auth/analytics.readonly';

export const GOOGLE_SEARCH_CONSOLE_READONLY_SCOPE =
  'https://www.googleapis.com/auth/webmasters.readonly';

export const GOOGLE_GBP_WITH_GA4_SCOPES = [
  ...GOOGLE_GBP_SCOPES,
  GOOGLE_ANALYTICS_READONLY_SCOPE,
] as const;

const OAUTH_STATE_PREFIX = 'oauth:google:state:';
const OAUTH_STATE_TTL_SECONDS = 600;
const TOKEN_REFRESH_LOCK_PREFIX = 'oauth:google:refresh-lock:';
const TOKEN_REFRESH_LOCK_TTL_SECONDS = 15;
const RELEASE_LOCK_LUA =
  'if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) else return 0 end';

const SAFE_GOOGLE_CONNECTION_SUMMARY_SELECT = {
  id: true,
  organizationId: true,
  agencyClientId: true,
  authModel: true,
  userConsentAt: true,
  googleSubjectId: true,
  googleEmail: true,
  scopes: true,
  status: true,
  accessTokenExpiresAt: true,
  connectedAt: true,
  lastRefreshedAt: true,
} as const;

const SAFE_GOOGLE_CONNECTION_CREDENTIAL_SELECT = {
  id: true,
  status: true,
  scopes: true,
  accessTokenEncrypted: true,
  refreshTokenEncrypted: true,
  accessTokenExpiresAt: true,
} as const;

interface StoredOAuthState {
  organizationId: string;
  userId: string;
  platformAdminId?: string;
  returnPath: string;
  agencyClientId?: string;
  authModel: GoogleAuthModel;
  reconnectConnectionId?: string;
  expectedGoogleSubjectId?: string;
  requestedScopes?: string[];
  createdAt: string;
}

@Injectable()
export class GoogleOAuthService {
  private readonly logger = new Logger(GoogleOAuthService.name);
  private readonly refreshInFlight = new Map<
    string,
    Promise<Auth.OAuth2Client>
  >();

  constructor(
    private readonly configService: ConfigService,
    private readonly prisma: PrismaService,
    private readonly redisService: RedisService,
    private readonly tokenEncryption: TokenEncryptionService,
    private readonly auditService: AuditService,
    private readonly usageService: UsageService,
  ) {}

  getConfigurationStatus() {
    const clientId = this.configService.get<string>('google.clientId') ?? '';
    const clientSecret =
      this.configService.get<string>('google.clientSecret') ?? '';
    const redirectUri =
      this.configService.get<string>('google.redirectUri') ?? '';
    const port = this.configService.get<number>('port') ?? 5001;

    const isPlaceholder = (val: string) =>
      !val || /your-|replace-with|example/i.test(val);

    const issues: string[] = [];
    if (isPlaceholder(clientId)) {
      issues.push('GOOGLE_CLIENT_ID is missing or uses a placeholder value');
    } else if (!clientId.endsWith('.apps.googleusercontent.com')) {
      issues.push(
        'GOOGLE_CLIENT_ID does not match standard *.apps.googleusercontent.com format',
      );
    }

    if (isPlaceholder(clientSecret)) {
      issues.push('GOOGLE_CLIENT_SECRET is missing or uses a placeholder value');
    }

    if (isPlaceholder(redirectUri)) {
      issues.push('GOOGLE_REDIRECT_URI is missing or uses a placeholder value');
    } else {
      const expectedCallback = `http://localhost:${port}/api/v1/google/callback`;
      if (!redirectUri.includes('/api/v1/google/callback')) {
        issues.push(
          `GOOGLE_REDIRECT_URI (${redirectUri}) does not match backend callback route (${expectedCallback})`,
        );
      }
    }

    return {
      configured:
        !isPlaceholder(clientId) &&
        !isPlaceholder(clientSecret) &&
        !isPlaceholder(redirectUri),
      validClientFormat: clientId.endsWith('.apps.googleusercontent.com'),
      redirectUri: redirectUri || null,
      issues,
      requiredScopes: [...GOOGLE_GBP_SCOPES],
    };
  }

  ensureConfigured(): {
    clientId: string;
    clientSecret: string;
    redirectUri: string;
  } {
    const status = this.getConfigurationStatus();
    if (!status.configured) {
      throw new ServiceUnavailableException(
        `Google OAuth is not configured: ${status.issues.join('; ')}`,
      );
    }

    return {
      clientId: this.configService.getOrThrow<string>('google.clientId'),
      clientSecret: this.configService.getOrThrow<string>(
        'google.clientSecret',
      ),
      redirectUri: this.configService.getOrThrow<string>('google.redirectUri'),
    };
  }

  createOAuth2Client(): Auth.OAuth2Client {
    const { clientId, clientSecret, redirectUri } = this.ensureConfigured();
    return new google.auth.OAuth2(clientId, clientSecret, redirectUri);
  }

  async createAuthorizationUrl(
    organizationId: string,
    userId: string,
    returnPath = '/locations',
    options?: {
      agencyClientId?: string;
      authModel?: GoogleAuthModel;
      reconnectConnectionId?: string;
      platformAdminId?: string;
      extraScopes?: string[];
    },
  ): Promise<{ authorizationUrl: string; expiresInSeconds: number }> {
    const oauth2Client = this.createOAuth2Client();

    let targetAgencyClientId = options?.agencyClientId;
    let targetAuthModel = options?.authModel ?? GoogleAuthModel.OWNER_OAUTH;
    let reconnectConnectionId: string | undefined;
    let expectedGoogleSubjectId: string | undefined;
    let loginHint: string | undefined;

    let existingConnScopes: string[] = [];
    if (options?.reconnectConnectionId) {
      const existingConn = await this.prisma.googleConnection.findFirst({
        where: {
          id: options.reconnectConnectionId,
          organizationId,
        },
        select: {
          id: true,
          status: true,
          agencyClientId: true,
          authModel: true,
          googleSubjectId: true,
          googleEmail: true,
          scopes: true,
        },
      });

      if (!existingConn) {
        throw new NotFoundException(
          'Google connection not found for reconnect in this organization',
        );
      }

      if (existingConn.status === GoogleConnectionStatus.DISCONNECTED) {
        await this.usageService.checkQuota(
          organizationId,
          UsageMetricType.CONNECTED_GOOGLE_ACCOUNTS,
          1,
        );
      }

      reconnectConnectionId = existingConn.id;
      expectedGoogleSubjectId = existingConn.googleSubjectId;
      existingConnScopes = existingConn.scopes ?? [];
      targetAgencyClientId =
        options.agencyClientId ?? existingConn.agencyClientId ?? undefined;
      targetAuthModel =
        options.authModel ?? existingConn.authModel ?? GoogleAuthModel.OWNER_OAUTH;
      loginHint = existingConn.googleEmail ?? undefined;
    } else {
      await this.usageService.checkQuota(
        organizationId,
        UsageMetricType.CONNECTED_GOOGLE_ACCOUNTS,
        1,
      );
    }

    if (targetAgencyClientId) {
      const client = await this.prisma.agencyClient.findFirst({
        where: { id: targetAgencyClientId, organizationId },
        select: { id: true, status: true },
      });
      if (!client || client.status === AgencyClientStatus.DISCONNECTED) {
        throw new NotFoundException(
          'Active agency client not found in this organization',
        );
      }
    }

    const safeReturnPath = this.sanitizeReturnPath(returnPath);

    const nonce = generateOpaqueToken(24);
    const sig = this.signNonce(nonce);
    const state = `${nonce}.${sig}`;

    const requestedScopes = Array.from(
      new Set([
        ...GOOGLE_GBP_SCOPES,
        ...existingConnScopes,
        ...(options?.extraScopes?.filter(Boolean) ?? []),
      ]),
    );

    const payload: StoredOAuthState = {
      organizationId,
      userId,
      ...(options?.platformAdminId ? { platformAdminId: options.platformAdminId } : {}),
      returnPath: safeReturnPath,
      agencyClientId: targetAgencyClientId,
      authModel: targetAuthModel,
      reconnectConnectionId,
      expectedGoogleSubjectId,
      requestedScopes,
      createdAt: new Date().toISOString(),
    };

    const redis = this.redisService.getClient();
    try {
      await redis.set(
        `${OAUTH_STATE_PREFIX}${nonce}`,
        JSON.stringify(payload),
        'EX',
        OAUTH_STATE_TTL_SECONDS,
      );
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Unknown error';
      this.logger.error(`Failed to persist Google OAuth state in Redis: ${msg}`);
      throw new ServiceUnavailableException(
        'OAuth session store is temporarily unavailable. Please try again shortly.',
      );
    }

    const authorizationUrl = oauth2Client.generateAuthUrl({
      access_type: 'offline',
      prompt: 'select_account consent',
      include_granted_scopes: true,
      scope: requestedScopes,
      ...(loginHint ? { login_hint: loginHint } : {}),
      state,
    });

    return {
      authorizationUrl,
      expiresInSeconds: OAUTH_STATE_TTL_SECONDS,
    };
  }

  async peekStateReturnPath(state?: string): Promise<string> {
    if (!state) return '/locations';
    const dotIdx = state.indexOf('.');
    if (dotIdx <= 0) return '/locations';

    const nonce = state.slice(0, dotIdx);
    const providedSig = state.slice(dotIdx + 1);

    try {
      const expectedSig = this.signNonce(nonce);

      const providedBuf = Buffer.from(providedSig, 'utf8');
      const expectedBuf = Buffer.from(expectedSig, 'utf8');
      if (
        providedBuf.length !== expectedBuf.length ||
        !timingSafeEqual(providedBuf, expectedBuf)
      ) {
        return '/locations';
      }

      const redis = this.redisService.getClient();
      const raw = await redis.get(`${OAUTH_STATE_PREFIX}${nonce}`);
      if (!raw) return '/locations';
      const parsed = JSON.parse(raw) as Partial<StoredOAuthState>;
      return this.sanitizeReturnPath(parsed.returnPath);
    } catch {
      return '/locations';
    }
  }

  async handleCallback(
    code: string,
    state: string,
    meta?: { ipAddress?: string; userAgent?: string },
  ) {
    if (!code || !state) {
      throw new BadRequestException('Missing OAuth code or state parameter');
    }

    const storedState = await this.consumeAndVerifyState(state);

    if (storedState.platformAdminId) {
      const [platformAdmin, orgRecord] = await Promise.all([
        this.prisma.platformAdmin.findUnique({
          where: { id: storedState.platformAdminId },
          select: { id: true, status: true },
        }),
        this.prisma.organization.findUnique({
          where: { id: storedState.organizationId },
          select: { id: true, status: true },
        }),
      ]);
      if (
        !platformAdmin ||
        platformAdmin.status !== PlatformAdminStatus.ACTIVE ||
        !orgRecord ||
        orgRecord.status !== OrganizationStatus.ACTIVE
      ) {
        throw new ForbiddenException(
          'Platform operator or target business is no longer active',
        );
      }
    } else {
      // Re-verify active OWNER/ADMIN or authorized client membership before persisting anything
      const membership = await this.prisma.organizationMembership.findUnique({
        where: {
          organizationId_userId: {
            organizationId: storedState.organizationId,
            userId: storedState.userId,
          },
        },
        include: {
          organization: {
            select: { id: true, status: true },
          },
        },
      });

      if (
        !membership ||
        membership.status !== MembershipStatus.ACTIVE ||
        membership.organization.status !== OrganizationStatus.ACTIVE
      ) {
        throw new ForbiddenException(
          'User no longer has active membership in this organization',
        );
      }

      const isOrgAdmin =
        membership.role === OrganizationRole.OWNER ||
        membership.role === OrganizationRole.ADMIN;

      if (!isOrgAdmin) {
        const clientPerm = storedState.agencyClientId
          ? await this.prisma.clientMembership.findUnique({
              where: {
                agencyClientId_userId: {
                  agencyClientId: storedState.agencyClientId,
                  userId: storedState.userId,
                },
              },
              select: {
                organizationId: true,
                status: true,
                canManageConnections: true,
                agencyClient: {
                  select: { status: true },
                },
              },
            })
          : null;

        if (
          !clientPerm ||
          clientPerm.organizationId !== storedState.organizationId ||
          clientPerm.status !== MembershipStatus.ACTIVE ||
          !clientPerm.canManageConnections ||
          clientPerm.agencyClient.status === AgencyClientStatus.DISCONNECTED
        ) {
          throw new ForbiddenException(
            'User no longer has active OWNER, ADMIN, or CLIENT_OWNER connection permission',
          );
        }
      }
    }

    const oauth2Client = this.createOAuth2Client();

    let tokens: Auth.Credentials;
    try {
      const tokenResponse = await oauth2Client.getToken(code);
      tokens = tokenResponse.tokens;
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Token exchange failed';
      this.logger.warn(`Google OAuth token exchange failed: ${msg}`);
      throw new BadRequestException(
        'Failed to exchange Google authorization code for OAuth tokens',
      );
    }

    if (!tokens.access_token) {
      throw new BadRequestException(
        'Google OAuth response did not include an access token',
      );
    }

    oauth2Client.setCredentials(tokens);

    const identity = await this.fetchGoogleIdentity(oauth2Client, tokens);
    const scopes = tokens.scope
      ? tokens.scope.split(/\s+/).filter(Boolean)
      : storedState.requestedScopes?.length
        ? [...storedState.requestedScopes]
        : [...GOOGLE_GBP_SCOPES];

    const expiresAt = tokens.expiry_date
      ? new Date(tokens.expiry_date)
      : new Date(Date.now() + 3500 * 1000);
    const now = new Date();
    const encryptedAccessToken = this.tokenEncryption.encrypt(
      tokens.access_token,
    );

    // Explicit Reconnect Flow
    if (storedState.reconnectConnectionId) {
      const target = await this.prisma.googleConnection.findFirst({
        where: {
          id: storedState.reconnectConnectionId,
          organizationId: storedState.organizationId,
        },
        select: {
          id: true,
          status: true,
          googleSubjectId: true,
          agencyClientId: true,
          authModel: true,
          refreshTokenEncrypted: true,
        },
      });

      if (!target) {
        throw new NotFoundException(
          'Target Google connection for reconnect no longer exists',
        );
      }

      if (target.googleSubjectId !== identity.subjectId) {
        throw new ConflictException(
          'Selected Google account does not match the connection being reconnected. Select the original Google account or use Add Google Account instead.',
        );
      }

      if (target.status === GoogleConnectionStatus.DISCONNECTED) {
        await this.usageService.checkQuota(
          storedState.organizationId,
          UsageMetricType.CONNECTED_GOOGLE_ACCOUNTS,
          1,
        );
      }

      const encryptedRefreshToken = tokens.refresh_token
        ? this.tokenEncryption.encrypt(tokens.refresh_token)
        : (target.refreshTokenEncrypted ?? null);

      const actorUserId = storedState.platformAdminId ? null : storedState.userId;
      const [reconnected] = await this.prisma.$transaction([
        this.prisma.googleConnection.update({
          where: { id: target.id },
          data: {
            connectedByUserId: actorUserId,
            consentConfirmedByUserId: actorUserId,
            userConsentAt: now,
            googleEmail: identity.email ?? undefined,
            accessTokenEncrypted: encryptedAccessToken,
            refreshTokenEncrypted: encryptedRefreshToken,
            accessTokenExpiresAt: expiresAt,
            scopes,
            status: GoogleConnectionStatus.ACTIVE,
            lastError: null,
            disconnectedAt: null,
            lastRefreshedAt: now,
          },
          select: SAFE_GOOGLE_CONNECTION_SUMMARY_SELECT,
        }),
        this.prisma.googleAccount.updateMany({
          where: {
            googleConnectionId: target.id,
            organizationId: storedState.organizationId,
          },
          data: {
            status: GoogleConnectionStatus.ACTIVE,
            lastSyncError: null,
          },
        }),
      ]);

      await this.auditService.record({
        actorType: storedState.platformAdminId
          ? AuditActorType.PLATFORM_ADMIN
          : AuditActorType.USER,
        userId: storedState.platformAdminId ? undefined : storedState.userId,
        platformAdminId: storedState.platformAdminId,
        organizationId: storedState.organizationId,
        action: 'GOOGLE_CONNECTION_RECONNECTED',
        resourceType: 'GoogleConnection',
        resourceId: reconnected.id,
        ipAddress: meta?.ipAddress,
        userAgent: meta?.userAgent,
        metadata: {
          googleEmail: reconnected.googleEmail,
          authModel: reconnected.authModel,
          agencyClientId: reconnected.agencyClientId,
          scopesCount: scopes.length,
          hasRefreshToken: Boolean(encryptedRefreshToken),
        },
      });

      return {
        connection: {
          ...reconnected,
          lastSyncedAt: null,
        },
        organizationId: storedState.organizationId,
        userId: storedState.platformAdminId ? undefined : storedState.userId,
        returnPath: storedState.returnPath,
        reconnected: true,
      };
    }

    // Add New Google Account Flow (reject duplicates & prevent accidental overwrite)
    const existingConnection = await this.prisma.googleConnection.findUnique({
      where: {
        organizationId_googleSubjectId: {
          organizationId: storedState.organizationId,
          googleSubjectId: identity.subjectId,
        },
      },
      select: {
        id: true,
        status: true,
        agencyClientId: true,
        refreshTokenEncrypted: true,
        _count: {
          select: { googleAccounts: true },
        },
      },
    });

    const targetClientId = storedState.agencyClientId ?? null;

    if (existingConnection) {
      const existingClientId = existingConnection.agencyClientId ?? null;

      if (existingConnection.status !== GoogleConnectionStatus.DISCONNECTED) {
        if (existingClientId !== targetClientId) {
          throw new ConflictException(
            'This Google account is already connected under a different client or scope in this workspace and cannot be overwritten.',
          );
        }
        throw new ConflictException(
          'This Google account is already connected to this workspace. Use Reconnect to refresh its authorization.',
        );
      }

      if (
        existingClientId !== targetClientId &&
        (existingConnection._count?.googleAccounts ?? 0) > 0
      ) {
        throw new ConflictException(
          'This Google account has existing GBP account history under a different client scope. Reconnect it in its original scope instead.',
        );
      }
    }

    await this.usageService.checkQuota(
      storedState.organizationId,
      UsageMetricType.CONNECTED_GOOGLE_ACCOUNTS,
      1,
    );

    const encryptedRefreshToken = tokens.refresh_token
      ? this.tokenEncryption.encrypt(tokens.refresh_token)
      : (existingConnection?.refreshTokenEncrypted ?? null);

    const actorUserId = storedState.platformAdminId ? null : storedState.userId;
    const connection = await this.prisma.googleConnection.upsert({
      where: {
        organizationId_googleSubjectId: {
          organizationId: storedState.organizationId,
          googleSubjectId: identity.subjectId,
        },
      },
      create: {
        organizationId: storedState.organizationId,
        connectedByUserId: actorUserId,
        agencyClientId: targetClientId,
        authModel: storedState.authModel ?? GoogleAuthModel.OWNER_OAUTH,
        consentConfirmedByUserId: actorUserId,
        userConsentAt: now,
        projectOwnershipNote:
          'Single SaaS Google Cloud OAuth project; multi-project ownership model awaits Google third-party policy confirmation.',
        googleSubjectId: identity.subjectId,
        googleEmail: identity.email,
        accessTokenEncrypted: encryptedAccessToken,
        refreshTokenEncrypted: encryptedRefreshToken,
        accessTokenExpiresAt: expiresAt,
        scopes,
        status: GoogleConnectionStatus.ACTIVE,
        connectedAt: now,
        lastRefreshedAt: now,
      },
      update: {
        connectedByUserId: actorUserId,
        agencyClientId: targetClientId,
        authModel: storedState.authModel ?? GoogleAuthModel.OWNER_OAUTH,
        consentConfirmedByUserId: actorUserId,
        userConsentAt: now,
        googleEmail: identity.email ?? undefined,
        accessTokenEncrypted: encryptedAccessToken,
        refreshTokenEncrypted: encryptedRefreshToken,
        accessTokenExpiresAt: expiresAt,
        scopes,
        status: GoogleConnectionStatus.ACTIVE,
        lastError: null,
        disconnectedAt: null,
        lastRefreshedAt: now,
      },
      select: SAFE_GOOGLE_CONNECTION_SUMMARY_SELECT,
    });

    if (existingConnection?.status === GoogleConnectionStatus.DISCONNECTED) {
      await this.prisma.googleAccount.updateMany({
        where: {
          googleConnectionId: connection.id,
          organizationId: storedState.organizationId,
        },
        data: {
          status: GoogleConnectionStatus.ACTIVE,
          lastSyncError: null,
        },
      });
    } else {
      await this.usageService.incrementUsage(
        storedState.organizationId,
        UsageMetricType.CONNECTED_GOOGLE_ACCOUNTS,
        1,
      );
    }

    await this.auditService.record({
      actorType: storedState.platformAdminId
        ? AuditActorType.PLATFORM_ADMIN
        : AuditActorType.USER,
      userId: storedState.platformAdminId ? undefined : storedState.userId,
      platformAdminId: storedState.platformAdminId,
      organizationId: storedState.organizationId,
      action: 'GOOGLE_CONNECTION_ESTABLISHED',
      resourceType: 'GoogleConnection',
      resourceId: connection.id,
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      metadata: {
        googleEmail: connection.googleEmail,
        authModel: connection.authModel,
        agencyClientId: connection.agencyClientId,
        scopesCount: scopes.length,
        hasRefreshToken: Boolean(encryptedRefreshToken),
      },
    });

    return {
      connection: {
        ...connection,
        lastSyncedAt: null,
      },
      organizationId: storedState.organizationId,
      userId: storedState.platformAdminId ? undefined : storedState.userId,
      returnPath: storedState.returnPath,
      reconnected: false,
    };
  }

  async getAuthorizedClient(
    organizationId: string,
    connectionId: string,
    options?: { requiredScope?: string },
  ): Promise<Auth.OAuth2Client> {
    const organization = await this.prisma.organization.findUnique({
      where: { id: organizationId },
      select: { status: true },
    });

    if (!organization || organization.status !== OrganizationStatus.ACTIVE) {
      throw new ForbiddenException(
        'Google API access is disabled for inactive businesses',
      );
    }

    const cacheKey = `${organizationId}:${connectionId}`;
    const connection = await this.prisma.googleConnection.findFirst({
      where: {
        id: connectionId,
        organizationId,
      },
      select: SAFE_GOOGLE_CONNECTION_CREDENTIAL_SELECT,
    });

    if (!connection) {
      throw new NotFoundException(
        'Google connection not found for this organization',
      );
    }

    if (connection.status === GoogleConnectionStatus.DISCONNECTED) {
      throw new UnauthorizedException(
        'Google connection has been disconnected. Please reconnect.',
      );
    }

    if (connection.status === GoogleConnectionStatus.REAUTH_REQUIRED) {
      throw new UnauthorizedException(
        'Google permissions were revoked or expired. Please reconnect.',
      );
    }

    const grantedScopes = connection.scopes ?? [];
    if (
      options?.requiredScope &&
      !grantedScopes.includes(options.requiredScope)
    ) {
      const isGsc =
        options.requiredScope === GOOGLE_SEARCH_CONSOLE_READONLY_SCOPE;
      throw new ForbiddenException({
        message: isGsc
          ? `Google Search Console read permission (${options.requiredScope}) has not been granted for this connection. Authorize Search Console access first.`
          : `Google Analytics read permission (${options.requiredScope}) has not been granted for this connection. Authorize GA4 access first.`,
        code: isGsc ? 'GSC_SCOPE_MISSING' : 'GA4_SCOPE_MISSING',
        requiredScope: options.requiredScope,
        connectionId: connection.id,
      });
    }

    if (!connection.accessTokenEncrypted && !connection.refreshTokenEncrypted) {
      throw new UnauthorizedException(
        'No OAuth credentials stored for this Google connection',
      );
    }

    const accessToken = connection.accessTokenEncrypted
      ? await this.decryptStoredToken(
          connection.id,
          connection.accessTokenEncrypted,
        )
      : undefined;
    const refreshToken = connection.refreshTokenEncrypted
      ? await this.decryptStoredToken(
          connection.id,
          connection.refreshTokenEncrypted,
        )
      : undefined;

    const needsRefresh =
      !accessToken ||
      !connection.accessTokenExpiresAt ||
      connection.accessTokenExpiresAt.getTime() - Date.now() < 120_000;

    if (!needsRefresh) {
      const oauth2Client = this.createOAuth2Client();
      oauth2Client.setCredentials({
        access_token: accessToken,
        refresh_token: refreshToken,
        expiry_date: connection.accessTokenExpiresAt?.getTime(),
      });
      return oauth2Client;
    }

    // Check this caller's organization, connection and required grant before
    // sharing credential renewal with another Google product.
    const existingRefresh = this.refreshInFlight.get(cacheKey);
    if (existingRefresh) {
      return existingRefresh;
    }

    const refreshPromise = this.refreshConnectionTokenWithConcurrencyGuard(
      organizationId,
      connectionId,
    ).finally(() => {
      this.refreshInFlight.delete(cacheKey);
    });

    this.refreshInFlight.set(cacheKey, refreshPromise);
    return refreshPromise;
  }

  private async refreshConnectionTokenWithConcurrencyGuard(
    organizationId: string,
    connectionId: string,
  ): Promise<Auth.OAuth2Client> {
    const redis = this.redisService?.getClient();
    const lockKey = `${TOKEN_REFRESH_LOCK_PREFIX}${connectionId}`;
    const lockToken = randomUUID();
    let lockAcquired = false;

    if (redis && typeof redis.set === 'function') {
      try {
        for (let attempt = 0; attempt < 5; attempt++) {
          const res = await redis.set(
            lockKey,
            lockToken,
            'EX',
            TOKEN_REFRESH_LOCK_TTL_SECONDS,
            'NX',
          );
          if (res === 'OK') {
            lockAcquired = true;
            break;
          }
          await new Promise((resolve) => setTimeout(resolve, 150));
        }
      } catch (error) {
        const msg = error instanceof Error ? error.message : 'Unknown error';
        this.logger.warn(
          `Redis refresh lock unavailable for connection ${connectionId}: ${msg}`,
        );
      }
    }

    try {
      const connection = await this.prisma.googleConnection.findFirst({
        where: { id: connectionId, organizationId },
        select: SAFE_GOOGLE_CONNECTION_CREDENTIAL_SELECT,
      });

      if (!connection) {
        throw new NotFoundException(
          'Google connection not found for this organization',
        );
      }

      if (connection.status === GoogleConnectionStatus.DISCONNECTED) {
        throw new UnauthorizedException(
          'Google connection has been disconnected. Please reconnect.',
        );
      }

      if (connection.status === GoogleConnectionStatus.REAUTH_REQUIRED) {
        throw new UnauthorizedException(
          'Google permissions were revoked or expired. Please reconnect.',
        );
      }

      const oauth2Client = this.createOAuth2Client();
      const accessToken = connection.accessTokenEncrypted
        ? await this.decryptStoredToken(
            connection.id,
            connection.accessTokenEncrypted,
          )
        : undefined;
      const refreshToken = connection.refreshTokenEncrypted
        ? await this.decryptStoredToken(
            connection.id,
            connection.refreshTokenEncrypted,
          )
        : undefined;

      // Another worker may have already refreshed the token while we waited for the lock
      const stillNeedsRefresh =
        !accessToken ||
        !connection.accessTokenExpiresAt ||
        connection.accessTokenExpiresAt.getTime() - Date.now() < 120_000;

      if (!stillNeedsRefresh) {
        oauth2Client.setCredentials({
          access_token: accessToken,
          refresh_token: refreshToken,
          expiry_date: connection.accessTokenExpiresAt?.getTime(),
        });
        return oauth2Client;
      }

      if (!refreshToken) {
        await this.markReauthRequired(
          connection.id,
          'Access token expired and no refresh token is available',
        );
        throw new UnauthorizedException(
          'Google access token expired and no refresh token is stored. Please reconnect.',
        );
      }

      oauth2Client.setCredentials({
        access_token: accessToken,
        refresh_token: refreshToken,
        expiry_date: connection.accessTokenExpiresAt?.getTime(),
      });

      try {
        const refreshed = await oauth2Client.refreshAccessToken();
        const nextCreds = refreshed.credentials;
        if (!nextCreds.access_token) {
          throw new Error('Refresh response omitted access_token');
        }

        const nextEncryptedAccess = this.tokenEncryption.encrypt(
          nextCreds.access_token,
        );
        const nextEncryptedRefresh = nextCreds.refresh_token
          ? this.tokenEncryption.encrypt(nextCreds.refresh_token)
          : connection.refreshTokenEncrypted;
        const nextExpiry = nextCreds.expiry_date
          ? new Date(nextCreds.expiry_date)
          : new Date(Date.now() + 3500 * 1000);

        await this.prisma.googleConnection.update({
          where: { id: connection.id },
          data: {
            accessTokenEncrypted: nextEncryptedAccess,
            refreshTokenEncrypted: nextEncryptedRefresh,
            accessTokenExpiresAt: nextExpiry,
            lastRefreshedAt: new Date(),
            lastError: null,
          },
          select: { id: true },
        });

        oauth2Client.setCredentials({
          access_token: nextCreds.access_token,
          refresh_token: nextCreds.refresh_token ?? refreshToken,
          expiry_date: nextExpiry.getTime(),
        });

        return oauth2Client;
      } catch (error) {
        const msg =
          error instanceof Error ? error.message : 'Token refresh failed';
        this.logger.warn(
          `Failed refreshing Google token for connection ${connection.id}: ${msg}`,
        );
        await this.markReauthRequired(
          connection.id,
          'Google OAuth refresh failed or permission revoked',
        );
        throw new UnauthorizedException(
          'Google authorization expired or was revoked. Please reconnect.',
        );
      }
    } finally {
      if (lockAcquired && redis && typeof redis.eval === 'function') {
        await redis
          .eval(RELEASE_LOCK_LUA, 1, lockKey, lockToken)
          .catch(() => undefined);
      }
    }
  }

  async getConnectionScope(
    organizationId: string,
    connectionId: string,
  ): Promise<{ id: string; agencyClientId: string | null }> {
    const connection = await this.prisma.googleConnection.findFirst({
      where: { id: connectionId, organizationId },
      select: { id: true, agencyClientId: true },
    });
    if (!connection) {
      throw new NotFoundException('Google connection not found');
    }
    return connection;
  }

  async listConnections(
    organizationId: string,
    allowedClientIds?: string[] | null,
  ) {
    const connections = await this.prisma.googleConnection.findMany({
      where: {
        organizationId,
        ...(allowedClientIds !== undefined && allowedClientIds !== null
          ? { agencyClientId: { in: allowedClientIds } }
          : {}),
      },
      select: {
        id: true,
        organizationId: true,
        agencyClientId: true,
        authModel: true,
        userConsentAt: true,
        offboardingStatus: true,
        offboardingDueAt: true,
        googleSubjectId: true,
        googleEmail: true,
        scopes: true,
        status: true,
        lastError: true,
        connectedAt: true,
        lastRefreshedAt: true,
        disconnectedAt: true,
        accessTokenExpiresAt: true,
        createdAt: true,
        updatedAt: true,
        agencyClient: {
          select: { id: true, name: true, slug: true, status: true },
        },
        googleAccounts: {
          select: {
            id: true,
            accountResourceName: true,
            accountName: true,
            accountType: true,
            role: true,
            status: true,
            lastSyncedAt: true,
            lastSyncError: true,
            _count: {
              select: { locations: true },
            },
          },
          orderBy: { createdAt: 'asc' },
        },
        _count: {
          select: {
            googleAccounts: true,
          },
        },
      },
      orderBy: { connectedAt: 'desc' },
    });

    return connections.map((conn) => {
      const accounts = conn.googleAccounts ?? [];
      const locationsCount = accounts.reduce(
        (sum, acct) => sum + (acct._count?.locations ?? 0),
        0,
      );

      let latestAccountSync: Date | null = null;
      for (const acct of accounts) {
        if (
          acct.lastSyncedAt &&
          (!latestAccountSync ||
            acct.lastSyncedAt.getTime() > latestAccountSync.getTime())
        ) {
          latestAccountSync = acct.lastSyncedAt;
        }
      }

      return {
        ...conn,
        lastSyncedAt: latestAccountSync,
        locationsCount,
      };
    });
  }

  async disconnectConnection(
    organizationId: string,
    connectionId: string,
    actorUserId: string,
    meta?: { ipAddress?: string; userAgent?: string },
  ): Promise<{ disconnected: boolean }> {
    const connection = await this.prisma.googleConnection.findFirst({
      where: { id: connectionId, organizationId },
      select: {
        id: true,
        agencyClientId: true,
        googleEmail: true,
        accessTokenEncrypted: true,
        refreshTokenEncrypted: true,
      },
    });

    if (!connection) {
      throw new NotFoundException('Google connection not found');
    }

    // Best-effort token revocation with Google
    try {
      const tokenToRevoke = connection.refreshTokenEncrypted
        ? this.tokenEncryption.decrypt(connection.refreshTokenEncrypted)
        : connection.accessTokenEncrypted
          ? this.tokenEncryption.decrypt(connection.accessTokenEncrypted)
          : null;

      if (tokenToRevoke && this.getConfigurationStatus().configured) {
        const oauth2Client = this.createOAuth2Client();
        await oauth2Client.revokeToken(tokenToRevoke);
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Unknown error';
      this.logger.warn(
        `Google token revocation returned warning for connection ${connection.id}: ${msg}`,
      );
    }

    const now = new Date();
    await this.prisma.$transaction([
      this.prisma.googleConnection.update({
        where: { id: connection.id },
        data: {
          status: GoogleConnectionStatus.DISCONNECTED,
          accessTokenEncrypted: null,
          refreshTokenEncrypted: null,
          accessTokenExpiresAt: null,
          disconnectedAt: now,
          lastError: null,
        },
        select: { id: true },
      }),
      this.prisma.googleAccount.updateMany({
        where: { googleConnectionId: connection.id, organizationId },
        data: {
          status: GoogleConnectionStatus.DISCONNECTED,
        },
      }),
    ]);

    await this.auditService.record({
      actorType: AuditActorType.USER,
      userId: actorUserId,
      organizationId,
      action: 'GOOGLE_CONNECTION_DISCONNECTED',
      resourceType: 'GoogleConnection',
      resourceId: connection.id,
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      metadata: {
        googleEmail: connection.googleEmail,
        agencyClientId: connection.agencyClientId,
      },
    });

    return { disconnected: true };
  }

  async markReauthRequired(connectionId: string, reason: string): Promise<void> {
    await this.prisma.$transaction([
      this.prisma.googleConnection.update({
        where: { id: connectionId },
        data: {
          status: GoogleConnectionStatus.REAUTH_REQUIRED,
          lastError: reason,
        },
        select: { id: true },
      }),
      this.prisma.googleAccount.updateMany({
        where: { googleConnectionId: connectionId },
        data: {
          status: GoogleConnectionStatus.REAUTH_REQUIRED,
          lastSyncError: reason,
        },
      }),
    ]);
  }

  private sanitizeReturnPath(returnPath?: string): string {
    if (returnPath && returnPath.startsWith('/') && !returnPath.startsWith('//')) {
      return returnPath;
    }
    return '/locations';
  }

  private signNonce(nonce: string): string {
    const secret = this.configService.getOrThrow<string>('jwt.accessSecret');
    return createHmac('sha256', secret).update(nonce).digest('base64url');
  }

  private async consumeAndVerifyState(
    state: string,
  ): Promise<StoredOAuthState> {
    const dotIdx = state.indexOf('.');
    if (dotIdx <= 0) {
      throw new BadRequestException('Malformed OAuth state parameter');
    }

    const nonce = state.slice(0, dotIdx);
    const providedSig = state.slice(dotIdx + 1);
    const expectedSig = this.signNonce(nonce);

    const providedBuf = Buffer.from(providedSig, 'utf8');
    const expectedBuf = Buffer.from(expectedSig, 'utf8');

    if (
      providedBuf.length !== expectedBuf.length ||
      !timingSafeEqual(providedBuf, expectedBuf)
    ) {
      throw new BadRequestException('Invalid OAuth state signature');
    }

    const redis = this.redisService.getClient();
    const key = `${OAUTH_STATE_PREFIX}${nonce}`;
    let raw: string | null;
    try {
      raw = await redis.get(key);
      await redis.del(key);
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Unknown error';
      this.logger.error(`Failed to read Google OAuth state from Redis: ${msg}`);
      throw new ServiceUnavailableException(
        'OAuth session store is temporarily unavailable. Please try again.',
      );
    }

    if (!raw) {
      throw new BadRequestException(
        'OAuth state has expired or already been consumed',
      );
    }

    try {
      return JSON.parse(raw) as StoredOAuthState;
    } catch {
      throw new BadRequestException('Corrupted OAuth state payload');
    }
  }

  private async decryptStoredToken(
    connectionId: string,
    encryptedPayload: string,
  ): Promise<string> {
    try {
      return this.tokenEncryption.decrypt(encryptedPayload);
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Decryption error';
      this.logger.warn(
        `Failed to decrypt stored Google OAuth token for connection ${connectionId}: ${msg}`,
      );
      await this.markReauthRequired(
        connectionId,
        'Stored Google OAuth credentials could not be decrypted. Please reconnect your Google account.',
      ).catch(() => undefined);
      throw new UnauthorizedException(
        'Google authorization credentials could not be read. Please reconnect.',
      );
    }
  }

  private async fetchGoogleIdentity(
    oauth2Client: Auth.OAuth2Client,
    tokens: Auth.Credentials,
  ): Promise<{ subjectId: string; email: string | null }> {
    if (tokens.id_token) {
      const parts = tokens.id_token.split('.');
      if (parts.length === 3) {
        try {
          const decoded = JSON.parse(
            Buffer.from(parts[1], 'base64url').toString('utf8'),
          ) as { sub?: string; email?: string };
          if (decoded.sub) {
            return {
              subjectId: decoded.sub,
              email: decoded.email ?? null,
            };
          }
        } catch {
          // Fall through to userinfo endpoint
        }
      }
    }

    const oauth2 = google.oauth2({ version: 'v2', auth: oauth2Client });
    let userinfoData: { id?: string | null; email?: string | null };
    try {
      const userinfo = await oauth2.userinfo.get();
      userinfoData = userinfo.data;
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Userinfo error';
      this.logger.warn(`Google OAuth userinfo lookup failed: ${msg}`);
      throw new BadGatewayException(
        'Failed to retrieve Google account identity from Google OAuth. Please retry and verify email permission was granted.',
      );
    }

    const subjectId = userinfoData.id;
    if (!subjectId) {
      throw new BadRequestException(
        'Unable to determine Google account identity from OAuth response',
      );
    }
    return {
      subjectId,
      email: userinfoData.email ?? null,
    };
  }

  async persistPlatformLoginGbpConnection(params: {
    organizationId: string;
    platformAdminId: string;
    googleSubjectId: string;
    googleEmail: string;
    accessToken: string;
    refreshToken?: string | null;
    expiryDate?: number | null;
    scopes: string[];
    ipAddress?: string;
    userAgent?: string;
  }) {
    const organization = await this.prisma.organization.findUnique({
      where: { id: params.organizationId },
      select: { status: true },
    });

    if (!organization || organization.status === OrganizationStatus.ARCHIVED) {
      throw new ForbiddenException(
        'Cannot connect Google account to an archived business',
      );
    }

    const now = new Date();
    const existing = await this.prisma.googleConnection.findUnique({
      where: {
        organizationId_googleSubjectId: {
          organizationId: params.organizationId,
          googleSubjectId: params.googleSubjectId,
        },
      },
      select: {
        id: true,
        status: true,
        refreshTokenEncrypted: true,
      },
    });

    const encryptedAccessToken = this.tokenEncryption.encrypt(params.accessToken);
    const encryptedRefreshToken = params.refreshToken
      ? this.tokenEncryption.encrypt(params.refreshToken)
      : (existing?.refreshTokenEncrypted ?? null);
    const expiresAt = params.expiryDate ? new Date(params.expiryDate) : null;

    const connection = await this.prisma.googleConnection.upsert({
      where: {
        organizationId_googleSubjectId: {
          organizationId: params.organizationId,
          googleSubjectId: params.googleSubjectId,
        },
      },
      create: {
        organizationId: params.organizationId,
        agencyClientId: null,
        authModel: GoogleAuthModel.OWNER_OAUTH,
        userConsentAt: now,
        projectOwnershipNote:
          'Internal Super Admin Google OAuth + GBP authorization.',
        googleSubjectId: params.googleSubjectId,
        googleEmail: params.googleEmail,
        accessTokenEncrypted: encryptedAccessToken,
        refreshTokenEncrypted: encryptedRefreshToken,
        accessTokenExpiresAt: expiresAt,
        scopes: params.scopes,
        status: GoogleConnectionStatus.ACTIVE,
        connectedAt: now,
        lastRefreshedAt: now,
      },
      update: {
        userConsentAt: now,
        googleEmail: params.googleEmail,
        accessTokenEncrypted: encryptedAccessToken,
        refreshTokenEncrypted: encryptedRefreshToken,
        accessTokenExpiresAt: expiresAt,
        scopes: params.scopes,
        status: GoogleConnectionStatus.ACTIVE,
        lastError: null,
        disconnectedAt: null,
        lastRefreshedAt: now,
      },
      select: SAFE_GOOGLE_CONNECTION_SUMMARY_SELECT,
    });

    if (existing?.status === GoogleConnectionStatus.DISCONNECTED) {
      await this.prisma.googleAccount.updateMany({
        where: {
          googleConnectionId: connection.id,
          organizationId: params.organizationId,
        },
        data: {
          status: GoogleConnectionStatus.ACTIVE,
          lastSyncError: null,
        },
      });
    }

    await this.auditService.record({
      actorType: AuditActorType.PLATFORM_ADMIN,
      platformAdminId: params.platformAdminId,
      organizationId: params.organizationId,
      action: existing
        ? 'GOOGLE_CONNECTION_REFRESHED_ON_LOGIN'
        : 'GOOGLE_CONNECTION_ESTABLISHED',
      resourceType: 'GoogleConnection',
      resourceId: connection.id,
      ipAddress: params.ipAddress,
      userAgent: params.userAgent,
      metadata: {
        googleEmail: connection.googleEmail,
        scopesCount: params.scopes.length,
        hasRefreshToken: Boolean(encryptedRefreshToken),
      },
    });

    return {
      connection,
      isNewConnection: !existing,
    };
  }
}
