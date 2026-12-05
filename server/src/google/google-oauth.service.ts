import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { google, type Auth } from 'googleapis';
import { createHmac, timingSafeEqual } from 'node:crypto';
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
  UsageMetricType,
} from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RedisService } from '../queue/redis.service.js';
import { UsageService } from '../usage/usage.service.js';
import { TokenEncryptionService } from './token-encryption.service.js';

export const GOOGLE_GBP_SCOPES = [
  'https://www.googleapis.com/auth/business.manage',
  'https://www.googleapis.com/auth/userinfo.email',
] as const;

const OAUTH_STATE_PREFIX = 'oauth:google:state:';
const OAUTH_STATE_TTL_SECONDS = 600;

interface StoredOAuthState {
  organizationId: string;
  userId: string;
  returnPath: string;
  agencyClientId?: string;
  authModel: GoogleAuthModel;
  createdAt: string;
}

@Injectable()
export class GoogleOAuthService {
  private readonly logger = new Logger(GoogleOAuthService.name);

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
    },
  ): Promise<{ authorizationUrl: string; expiresInSeconds: number }> {
    const oauth2Client = this.createOAuth2Client();
    await this.usageService.checkQuota(
      organizationId,
      UsageMetricType.CONNECTED_GOOGLE_ACCOUNTS,
      1,
    );

    if (options?.agencyClientId) {
      const client = await this.prisma.agencyClient.findFirst({
        where: { id: options.agencyClientId, organizationId },
        select: { id: true, status: true },
      });
      if (!client || client.status === AgencyClientStatus.DISCONNECTED) {
        throw new NotFoundException(
          'Active agency client not found in this organization',
        );
      }
    }

    const safeReturnPath =
      returnPath.startsWith('/') && !returnPath.startsWith('//')
        ? returnPath
        : '/locations';

    const nonce = generateOpaqueToken(24);
    const sig = this.signNonce(nonce);
    const state = `${nonce}.${sig}`;

    const payload: StoredOAuthState = {
      organizationId,
      userId,
      returnPath: safeReturnPath,
      agencyClientId: options?.agencyClientId,
      authModel: options?.authModel ?? GoogleAuthModel.OWNER_OAUTH,
      createdAt: new Date().toISOString(),
    };

    const redis = this.redisService.getClient();
    await redis.set(
      `${OAUTH_STATE_PREFIX}${nonce}`,
      JSON.stringify(payload),
      'EX',
      OAUTH_STATE_TTL_SECONDS,
    );

    const authorizationUrl = oauth2Client.generateAuthUrl({
      access_type: 'offline',
      prompt: 'consent select_account',
      include_granted_scopes: true,
      scope: [...GOOGLE_GBP_SCOPES],
      state,
    });

    return {
      authorizationUrl,
      expiresInSeconds: OAUTH_STATE_TTL_SECONDS,
    };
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

    // Re-verify active OWNER/ADMIN membership in PostgreSQL before persisting anything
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
            },
          })
        : null;

      if (
        !clientPerm ||
        clientPerm.organizationId !== storedState.organizationId ||
        clientPerm.status !== MembershipStatus.ACTIVE ||
        !clientPerm.canManageConnections
      ) {
        throw new ForbiddenException(
          'User no longer has active OWNER, ADMIN, or CLIENT_OWNER connection permission',
        );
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
      : [...GOOGLE_GBP_SCOPES];

    const existingConnection = await this.prisma.googleConnection.findUnique({
      where: {
        organizationId_googleSubjectId: {
          organizationId: storedState.organizationId,
          googleSubjectId: identity.subjectId,
        },
      },
      select: {
        id: true,
        refreshTokenEncrypted: true,
      },
    });

    if (!existingConnection) {
      await this.usageService.checkQuota(
        storedState.organizationId,
        UsageMetricType.CONNECTED_GOOGLE_ACCOUNTS,
        1,
      );
    }

    const encryptedAccessToken = this.tokenEncryption.encrypt(
      tokens.access_token,
    );
    // Preserve existing refresh token if Google omits refresh_token during reconnect
    const encryptedRefreshToken = tokens.refresh_token
      ? this.tokenEncryption.encrypt(tokens.refresh_token)
      : (existingConnection?.refreshTokenEncrypted ?? null);

    const expiresAt = tokens.expiry_date
      ? new Date(tokens.expiry_date)
      : new Date(Date.now() + 3500 * 1000);
    const now = new Date();

    const connection = await this.prisma.googleConnection.upsert({
      where: {
        organizationId_googleSubjectId: {
          organizationId: storedState.organizationId,
          googleSubjectId: identity.subjectId,
        },
      },
      create: {
        organizationId: storedState.organizationId,
        connectedByUserId: storedState.userId,
        agencyClientId: storedState.agencyClientId ?? null,
        authModel: storedState.authModel ?? GoogleAuthModel.OWNER_OAUTH,
        consentConfirmedByUserId: storedState.userId,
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
        connectedByUserId: storedState.userId,
        ...(storedState.agencyClientId !== undefined
          ? { agencyClientId: storedState.agencyClientId }
          : {}),
        authModel: storedState.authModel ?? GoogleAuthModel.OWNER_OAUTH,
        consentConfirmedByUserId: storedState.userId,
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
      select: {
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
      },
    });

    if (!existingConnection) {
      await this.usageService.incrementUsage(
        storedState.organizationId,
        UsageMetricType.CONNECTED_GOOGLE_ACCOUNTS,
        1,
      );
    }

    await this.auditService.record({
      actorType: AuditActorType.USER,
      userId: storedState.userId,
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
      connection,
      organizationId: storedState.organizationId,
      userId: storedState.userId,
      returnPath: storedState.returnPath,
    };
  }

  async getAuthorizedClient(
    organizationId: string,
    connectionId: string,
  ): Promise<Auth.OAuth2Client> {
    const connection = await this.prisma.googleConnection.findFirst({
      where: {
        id: connectionId,
        organizationId,
      },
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

    if (!connection.accessTokenEncrypted && !connection.refreshTokenEncrypted) {
      throw new UnauthorizedException(
        'No OAuth credentials stored for this Google connection',
      );
    }

    const oauth2Client = this.createOAuth2Client();
    const accessToken = connection.accessTokenEncrypted
      ? this.tokenEncryption.decrypt(connection.accessTokenEncrypted)
      : undefined;
    const refreshToken = connection.refreshTokenEncrypted
      ? this.tokenEncryption.decrypt(connection.refreshTokenEncrypted)
      : undefined;

    oauth2Client.setCredentials({
      access_token: accessToken,
      refresh_token: refreshToken,
      expiry_date: connection.accessTokenExpiresAt?.getTime(),
    });

    const needsRefresh =
      !accessToken ||
      !connection.accessTokenExpiresAt ||
      connection.accessTokenExpiresAt.getTime() - Date.now() < 120_000;

    if (needsRefresh) {
      if (!refreshToken) {
        await this.markReauthRequired(
          connection.id,
          'Access token expired and no refresh token is available',
        );
        throw new UnauthorizedException(
          'Google access token expired and no refresh token is stored. Please reconnect.',
        );
      }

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
        });

        oauth2Client.setCredentials({
          access_token: nextCreds.access_token,
          refresh_token: nextCreds.refresh_token ?? refreshToken,
          expiry_date: nextExpiry.getTime(),
        });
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
    }

    return oauth2Client;
  }

  async listConnections(
    organizationId: string,
    allowedClientIds?: string[] | null,
  ) {
    return this.prisma.googleConnection.findMany({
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
        _count: {
          select: {
            googleAccounts: true,
          },
        },
      },
      orderBy: { connectedAt: 'desc' },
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
      metadata: { googleEmail: connection.googleEmail },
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
    const raw = await redis.get(key);
    await redis.del(key);

    if (!raw) {
      throw new BadRequestException(
        'OAuth state has expired or already been consumed',
      );
    }

    return JSON.parse(raw) as StoredOAuthState;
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
    const userinfo = await oauth2.userinfo.get();
    const subjectId = userinfo.data.id;
    if (!subjectId) {
      throw new BadRequestException(
        'Unable to determine Google account identity from OAuth response',
      );
    }
    return {
      subjectId,
      email: userinfo.data.email ?? null,
    };
  }
}
