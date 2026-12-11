import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  Optional,
  ServiceUnavailableException,
  UnauthorizedException,
  forwardRef,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { isUUID } from 'class-validator';
import { google } from 'googleapis';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { AuditService } from '../audit/audit.service.js';
import {
  JWT_ISSUER,
  JWT_USER_AUDIENCE,
} from '../common/constants/api.constants.js';
import {
  InvalidTokenException,
  TokenReuseDetectedException,
} from '../common/exceptions/app.exceptions.js';
import type {
  UserAccessTokenPayload,
  UserRefreshTokenPayload,
} from '../common/types/auth.types.js';
import {
  generateOpaqueToken,
  generateUuid,
  hashPassword,
  hashToken,
  verifyDummyPassword,
  verifyPassword,
} from '../common/utils/crypto.util.js';
import { AuditActorType, UserStatus } from '../generated/prisma/enums.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { PlatformAdminService } from '../platform-admin/platform-admin.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RedisService } from '../queue/redis.service.js';
import { USER_SAFE_SELECT } from '../users/users.service.js';
import { parseDurationToSeconds } from './duration.util.js';
import { LoginDto } from './dto/login.dto.js';
import {
  ConfirmEmailVerificationDto,
  ConfirmPasswordResetDto,
  RequestPasswordResetDto,
} from './dto/recovery.dto.js';
import { RegisterDto } from './dto/register.dto.js';

export interface RequestMeta {
  ipAddress?: string;
  userAgent?: string;
}

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
  tokenType: 'Bearer';
  expiresIn: number;
}

const GOOGLE_LOGIN_SCOPES = [
  'openid',
  'https://www.googleapis.com/auth/userinfo.email',
  'https://www.googleapis.com/auth/userinfo.profile',
] as const;

const GOOGLE_LOGIN_STATE_PREFIX = 'oauth:auth-login:state:';
const GOOGLE_LOGIN_EXCHANGE_PREFIX = 'oauth:auth-login:exchange:';
const GOOGLE_LOGIN_TTL_SECONDS = 600;
const GOOGLE_EXCHANGE_TTL_SECONDS = 60;

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private readonly accessExpiresInSec: number;
  private readonly refreshExpiresInSec: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly auditService: AuditService,
    private readonly notificationsService: NotificationsService,
    @Optional() private readonly redisService?: RedisService,
    @Optional()
    @Inject(forwardRef(() => PlatformAdminService))
    private readonly platformAdminService?: PlatformAdminService,
  ) {
    this.accessExpiresInSec = parseDurationToSeconds(
      this.configService.get<string>('jwt.accessExpiresIn') ?? '15m',
    );
    this.refreshExpiresInSec = parseDurationToSeconds(
      this.configService.get<string>('jwt.refreshExpiresIn') ?? '7d',
    );
  }

  async register(dto: RegisterDto, meta: RequestMeta) {
    if (!this.configService.get<boolean>('allowPublicRegistration')) {
      throw new ForbiddenException(
        'Public registration is disabled. Internal accounts are provisioned by the Super Admin.',
      );
    }

    const email = dto.email.trim().toLowerCase();

    const existing = await this.prisma.user.findUnique({
      where: { email },
      select: { id: true },
    });

    if (existing) {
      throw new ConflictException('An account with this email already exists');
    }

    const passwordHash = await hashPassword(dto.password);

    const user = await this.prisma.user.create({
      data: {
        email,
        name: dto.name.trim(),
        passwordHash,
        isEmailVerified: false,
        status: UserStatus.ACTIVE,
      },
      select: USER_SAFE_SELECT,
    });

    const tokens = await this.createSessionAndTokens(user, meta);

    await this.auditService.record({
      actorType: AuditActorType.USER,
      userId: user.id,
      action: 'USER_REGISTERED',
      resourceType: 'User',
      resourceId: user.id,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      metadata: { email: user.email },
    });

    return { user, tokens };
  }

  async login(dto: LoginDto, meta: RequestMeta) {
    const email = dto.email.trim().toLowerCase();

    const userRecord = await this.prisma.user.findUnique({
      where: { email },
      select: {
        ...USER_SAFE_SELECT,
        passwordHash: true,
      },
    });

    if (!userRecord) {
      await verifyDummyPassword(dto.password);
      throw new UnauthorizedException('Invalid email or password');
    }

    const passwordValid = await verifyPassword(
      dto.password,
      userRecord.passwordHash,
    );

    if (!passwordValid) {
      throw new UnauthorizedException('Invalid email or password');
    }

    if (userRecord.status !== UserStatus.ACTIVE) {
      throw new UnauthorizedException('User account is not active');
    }

    const updatedUser = await this.prisma.user.update({
      where: { id: userRecord.id },
      data: { lastLoginAt: new Date() },
      select: USER_SAFE_SELECT,
    });

    const tokens = await this.createSessionAndTokens(updatedUser, meta);

    await this.auditService.record({
      actorType: AuditActorType.USER,
      userId: updatedUser.id,
      action: 'USER_LOGGED_IN',
      resourceType: 'User',
      resourceId: updatedUser.id,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    return { user: updatedUser, tokens };
  }

  async teamLogin(dto: LoginDto, meta: RequestMeta) {
    const email = dto.email.trim().toLowerCase();

    const [userRecord, adminConflict] = await Promise.all([
      this.prisma.user.findUnique({
        where: { email },
        select: {
          ...USER_SAFE_SELECT,
          passwordHash: true,
        },
      }),
      this.prisma.platformAdmin.findUnique({
        where: { email },
        select: { id: true },
      }),
    ]);

    if (userRecord && adminConflict) {
      await verifyDummyPassword(dto.password);
      this.logger.error(
        `[TEAM_LOGIN_REJECTED] reason=ambiguous_duplicate_account userId=${userRecord.id} adminId=${adminConflict.id}`,
      );
      throw new UnauthorizedException('Invalid email or password');
    }

    if (userRecord) {
      const passwordValid = await verifyPassword(
        dto.password,
        userRecord.passwordHash,
      );

      if (!passwordValid) {
        this.logger.warn(
          `[TEAM_LOGIN_REJECTED] accountType=BUSINESS_USER reason=invalid_password userId=${userRecord.id}`,
        );
        throw new UnauthorizedException('Invalid email or password');
      }

      if (userRecord.status !== UserStatus.ACTIVE) {
        this.logger.warn(
          `[TEAM_LOGIN_REJECTED] accountType=BUSINESS_USER reason=inactive_status status=${userRecord.status} userId=${userRecord.id}`,
        );
        throw new UnauthorizedException('Invalid email or password');
      }

      const updatedUser = await this.prisma.user.update({
        where: { id: userRecord.id },
        data: { lastLoginAt: new Date() },
        select: USER_SAFE_SELECT,
      });

      const tokens = await this.createSessionAndTokens(updatedUser, meta);

      await this.auditService.record({
        actorType: AuditActorType.USER,
        userId: updatedUser.id,
        action: 'USER_LOGGED_IN',
        resourceType: 'User',
        resourceId: updatedUser.id,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });

      return {
        accountType: 'BUSINESS_USER' as const,
        user: updatedUser,
        tokens,
      };
    }

    if (this.platformAdminService) {
      return this.platformAdminService.loginForTeamAuth(
        email,
        dto.password,
        meta,
      );
    }

    await verifyDummyPassword(dto.password);
    this.logger.warn('[TEAM_LOGIN_REJECTED] reason=account_not_found');
    throw new UnauthorizedException('Invalid email or password');
  }

  async refreshTokens(refreshToken: string, meta: RequestMeta) {
    let payload: UserRefreshTokenPayload;
    try {
      payload = await this.jwtService.verifyAsync<UserRefreshTokenPayload>(
        refreshToken,
        {
          secret: this.configService.getOrThrow<string>('jwt.refreshSecret'),
          issuer: JWT_ISSUER,
          audience: JWT_USER_AUDIENCE,
        },
      );
    } catch {
      throw new InvalidTokenException('Invalid or expired refresh token');
    }

    if (
      payload.tokenType !== 'refresh' ||
      payload.scope !== 'user' ||
      !payload.sessionId ||
      !payload.sub ||
      !isUUID(payload.sessionId) ||
      !isUUID(payload.sub)
    ) {
      throw new InvalidTokenException('Invalid refresh token scope');
    }

    const tokenHash = hashToken(refreshToken);

    const session = await this.prisma.refreshSession.findUnique({
      where: { id: payload.sessionId },
      include: {
        user: {
          select: USER_SAFE_SELECT,
        },
      },
    });

    if (!session || session.userId !== payload.sub) {
      throw new InvalidTokenException('Refresh session not found');
    }

    if (session.revokedAt !== null || session.tokenHash !== tokenHash) {
      await this.prisma.refreshSession.updateMany({
        where: { familyId: session.familyId, revokedAt: null },
        data: { revokedAt: new Date() },
      });

      await this.auditService.record({
        actorType: AuditActorType.SYSTEM,
        userId: session.userId,
        action: 'REFRESH_TOKEN_REUSE_DETECTED',
        resourceType: 'RefreshSession',
        resourceId: session.id,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        metadata: { familyId: session.familyId },
      });

      throw new TokenReuseDetectedException();
    }

    if (session.expiresAt <= new Date()) {
      throw new InvalidTokenException('Refresh session has expired');
    }

    if (session.user.status !== UserStatus.ACTIVE) {
      throw new UnauthorizedException('User account is not active');
    }

    const nextSessionId = generateUuid();
    const { accessToken, refreshToken: nextRefreshToken } =
      await this.signUserTokens(
        session.user,
        nextSessionId,
        session.familyId,
      );

    const nextTokenHash = hashToken(nextRefreshToken);
    const now = new Date();
    const nextExpiresAt = new Date(
      now.getTime() + this.refreshExpiresInSec * 1000,
    );

    const rotated = await this.prisma.$transaction(async (tx) => {
      const revoked = await tx.refreshSession.updateMany({
        where: {
          id: session.id,
          revokedAt: null,
          tokenHash,
        },
        data: {
          revokedAt: now,
          replacedBySessionId: nextSessionId,
        },
      });

      if (revoked.count !== 1) {
        return false;
      }

      await tx.refreshSession.create({
        data: {
          id: nextSessionId,
          userId: session.userId,
          tokenHash: nextTokenHash,
          familyId: session.familyId,
          ipAddress: meta.ipAddress ?? null,
          userAgent: meta.userAgent ?? null,
          expiresAt: nextExpiresAt,
        },
      });

      return true;
    });

    if (!rotated) {
      await this.prisma.refreshSession.updateMany({
        where: { familyId: session.familyId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      throw new TokenReuseDetectedException();
    }

    await this.auditService.record({
      actorType: AuditActorType.USER,
      userId: session.userId,
      action: 'TOKEN_REFRESHED',
      resourceType: 'RefreshSession',
      resourceId: nextSessionId,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    return {
      user: session.user,
      tokens: {
        accessToken,
        refreshToken: nextRefreshToken,
        tokenType: 'Bearer' as const,
        expiresIn: this.accessExpiresInSec,
      },
    };
  }

  async logout(
    userId: string,
    refreshToken: string,
    meta: RequestMeta,
  ): Promise<{ revoked: boolean }> {
    const tokenHash = hashToken(refreshToken);

    const result = await this.prisma.refreshSession.updateMany({
      where: {
        userId,
        tokenHash,
        revokedAt: null,
      },
      data: {
        revokedAt: new Date(),
      },
    });

    await this.auditService.record({
      actorType: AuditActorType.USER,
      userId,
      action: 'USER_LOGGED_OUT',
      resourceType: 'RefreshSession',
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      metadata: { revoked: result.count > 0 },
    });

    return { revoked: result.count > 0 };
  }

  async logoutAll(
    userId: string,
    meta: RequestMeta,
  ): Promise<{ revokedSessionsCount: number }> {
    const result = await this.prisma.refreshSession.updateMany({
      where: {
        userId,
        revokedAt: null,
      },
      data: {
        revokedAt: new Date(),
      },
    });

    await this.auditService.record({
      actorType: AuditActorType.USER,
      userId,
      action: 'USER_LOGGED_OUT_ALL',
      resourceType: 'User',
      resourceId: userId,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      metadata: { revokedSessionsCount: result.count },
    });

    return { revokedSessionsCount: result.count };
  }

  async requestPasswordReset(
    dto: RequestPasswordResetDto,
    meta: RequestMeta,
  ): Promise<{ message: string }> {
    // Must not fake email delivery when no real provider is configured
    this.notificationsService.ensureEmailDeliveryConfigured();

    const email = dto.email.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({
      where: { email },
      select: { id: true, email: true, name: true, status: true },
    });

    if (user && user.status === UserStatus.ACTIVE) {
      const rawToken = generateOpaqueToken(48);
      const tokenHash = hashToken(rawToken);
      const now = new Date();
      const expiresAt = new Date(now.getTime() + 30 * 60 * 1000);

      await this.prisma.$transaction(async (tx) => {
        await tx.passwordResetToken.updateMany({
          where: { userId: user.id, usedAt: null },
          data: { usedAt: now },
        });
        await tx.passwordResetToken.create({
          data: {
            userId: user.id,
            tokenHash,
            expiresAt,
            requestedIp: meta.ipAddress ?? null,
          },
        });
      });

      const frontendUrl = this.configService.getOrThrow<string>('frontendUrl');
      const resetUrl = `${frontendUrl}/reset-password?token=${encodeURIComponent(rawToken)}`;

      await this.notificationsService.sendTransactionalEmail({
        to: user.email,
        subject: 'Password reset request',
        text: `Reset your password using this link (valid for 30 minutes): ${resetUrl}`,
      });

      await this.auditService.record({
        actorType: AuditActorType.USER,
        userId: user.id,
        action: 'PASSWORD_RESET_REQUESTED',
        resourceType: 'User',
        resourceId: user.id,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });
    }

    return {
      message:
        'If an active account exists for that email, a password reset link has been sent.',
    };
  }

  async confirmPasswordReset(
    dto: ConfirmPasswordResetDto,
    meta: RequestMeta,
  ): Promise<{ message: string }> {
    const tokenHash = hashToken(dto.token);
    const now = new Date();

    const resetToken = await this.prisma.passwordResetToken.findUnique({
      where: { tokenHash },
      select: {
        id: true,
        userId: true,
        expiresAt: true,
        usedAt: true,
      },
    });

    if (!resetToken || resetToken.usedAt !== null || resetToken.expiresAt <= now) {
      throw new InvalidTokenException('Invalid or expired password reset token');
    }

    const newHash = await hashPassword(dto.newPassword);

    await this.prisma.$transaction(async (tx) => {
      const consumed = await tx.passwordResetToken.updateMany({
        where: {
          id: resetToken.id,
          usedAt: null,
          expiresAt: { gt: now },
        },
        data: { usedAt: now },
      });

      if (consumed.count !== 1) {
        throw new InvalidTokenException(
          'Invalid or expired password reset token',
        );
      }

      await tx.user.update({
        where: { id: resetToken.userId },
        data: {
          passwordHash: newHash,
          mustChangePassword: false,
          sessionVersion: { increment: 1 },
        },
      });

      await tx.refreshSession.updateMany({
        where: { userId: resetToken.userId, revokedAt: null },
        data: { revokedAt: now },
      });
    });

    await this.auditService.record({
      actorType: AuditActorType.USER,
      userId: resetToken.userId,
      action: 'PASSWORD_RESET_COMPLETED',
      resourceType: 'User',
      resourceId: resetToken.userId,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    return { message: 'Password has been reset successfully.' };
  }

  async requestEmailVerification(
    userId: string,
    meta: RequestMeta,
  ): Promise<{ message: string }> {
    this.notificationsService.ensureEmailDeliveryConfigured();

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true, isEmailVerified: true },
    });

    if (!user) {
      throw new UnauthorizedException('User not found');
    }

    if (user.isEmailVerified) {
      return { message: 'Email is already verified.' };
    }

    const rawToken = generateOpaqueToken(48);
    const tokenHash = hashToken(rawToken);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 24 * 60 * 60 * 1000);

    await this.prisma.$transaction(async (tx) => {
      await tx.emailVerificationToken.updateMany({
        where: { userId: user.id, usedAt: null },
        data: { usedAt: now },
      });
      await tx.emailVerificationToken.create({
        data: {
          userId: user.id,
          tokenHash,
          expiresAt,
        },
      });
    });

    const frontendUrl = this.configService.getOrThrow<string>('frontendUrl');
    const verifyUrl = `${frontendUrl}/verify-email?token=${encodeURIComponent(rawToken)}`;

    await this.notificationsService.sendTransactionalEmail({
      to: user.email,
      subject: 'Verify your email address',
      text: `Verify your email address using this link (valid for 24 hours): ${verifyUrl}`,
    });

    await this.auditService.record({
      actorType: AuditActorType.USER,
      userId: user.id,
      action: 'EMAIL_VERIFICATION_REQUESTED',
      resourceType: 'User',
      resourceId: user.id,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    return { message: 'Verification email has been sent.' };
  }

  async confirmEmailVerification(
    dto: ConfirmEmailVerificationDto,
    meta: RequestMeta,
  ): Promise<{ message: string }> {
    const tokenHash = hashToken(dto.token);
    const now = new Date();

    const verificationToken =
      await this.prisma.emailVerificationToken.findUnique({
        where: { tokenHash },
        select: {
          id: true,
          userId: true,
          expiresAt: true,
          usedAt: true,
        },
      });

    if (
      !verificationToken ||
      verificationToken.usedAt !== null ||
      verificationToken.expiresAt <= now
    ) {
      throw new InvalidTokenException(
        'Invalid or expired email verification token',
      );
    }

    await this.prisma.$transaction(async (tx) => {
      const consumed = await tx.emailVerificationToken.updateMany({
        where: {
          id: verificationToken.id,
          usedAt: null,
          expiresAt: { gt: now },
        },
        data: { usedAt: now },
      });

      if (consumed.count !== 1) {
        throw new InvalidTokenException(
          'Invalid or expired email verification token',
        );
      }

      await tx.user.update({
        where: { id: verificationToken.userId },
        data: {
          isEmailVerified: true,
          emailVerifiedAt: now,
        },
      });
    });

    await this.auditService.record({
      actorType: AuditActorType.USER,
      userId: verificationToken.userId,
      action: 'EMAIL_VERIFIED',
      resourceType: 'User',
      resourceId: verificationToken.userId,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    return { message: 'Email address verified successfully.' };
  }

  getGoogleLoginStatus(): { configured: boolean } {
    return { configured: this.getGoogleOAuthSettings().configured };
  }

  isGoogleLoginState(state?: string): boolean {
    return typeof state === 'string' && state.startsWith('login.');
  }

  async createGoogleLoginUrl(
    returnPath = '/login',
  ): Promise<{ authorizationUrl: string; expiresInSeconds: number }> {
    const settings = this.getGoogleOAuthSettings();
    if (!settings.configured) {
      throw new ServiceUnavailableException(
        'Google Sign-In is not configured on this server',
      );
    }

    const redis = this.redisService?.getClient?.();
    if (!redis) {
      throw new ServiceUnavailableException(
        'Redis session store is unavailable for Google Sign-In',
      );
    }

    const safeReturnPath =
      returnPath === '/register' || returnPath === '/login'
        ? returnPath
        : '/login';

    const nonce = generateOpaqueToken(24);
    const sig = this.signGoogleLoginNonce(nonce);
    const state = `login.${nonce}.${sig}`;

    await redis.set(
      `${GOOGLE_LOGIN_STATE_PREFIX}${nonce}`,
      JSON.stringify({
        returnPath: safeReturnPath,
        createdAt: new Date().toISOString(),
      }),
      'EX',
      GOOGLE_LOGIN_TTL_SECONDS,
    );

    const oauth2Client = new google.auth.OAuth2(
      settings.clientId,
      settings.clientSecret,
      settings.redirectUri,
    );

    const authorizationUrl = oauth2Client.generateAuthUrl({
      access_type: 'online',
      prompt: 'select_account',
      scope: [...GOOGLE_LOGIN_SCOPES],
      state,
    });

    return {
      authorizationUrl,
      expiresInSeconds: GOOGLE_LOGIN_TTL_SECONDS,
    };
  }

  async handleGoogleLoginCallback(
    code: string,
    state: string,
    meta: RequestMeta,
  ): Promise<{ exchangeCode: string; returnPath: string }> {
    if (!code || !state) {
      throw new BadRequestException('Missing Google OAuth code or state');
    }

    const settings = this.getGoogleOAuthSettings();
    if (!settings.configured) {
      throw new ServiceUnavailableException(
        'Google Sign-In is not configured on this server',
      );
    }

    const redis = this.redisService?.getClient?.();
    if (!redis) {
      throw new ServiceUnavailableException(
        'Redis session store is unavailable for Google Sign-In',
      );
    }

    const parts = state.split('.');
    if (parts.length !== 3 || parts[0] !== 'login' || !parts[1] || !parts[2]) {
      throw new BadRequestException('Invalid Google login state format');
    }

    const [, nonce, signature] = parts;
    const expectedSig = this.signGoogleLoginNonce(nonce);
    const sigBuf = Buffer.from(signature, 'utf8');
    const expBuf = Buffer.from(expectedSig, 'utf8');
    if (sigBuf.length !== expBuf.length || !timingSafeEqual(sigBuf, expBuf)) {
      throw new UnauthorizedException('Invalid Google login state signature');
    }

    const stateKey = `${GOOGLE_LOGIN_STATE_PREFIX}${nonce}`;
    const rawState = await redis.get(stateKey);
    await redis.del(stateKey);
    if (!rawState) {
      throw new UnauthorizedException(
        'Google login session has expired or already been used',
      );
    }

    let returnPath = '/login';
    try {
      const parsedState = JSON.parse(rawState) as { returnPath?: string };
      if (
        parsedState.returnPath === '/login' ||
        parsedState.returnPath === '/register'
      ) {
        returnPath = parsedState.returnPath;
      }
    } catch {
      returnPath = '/login';
    }

    const oauth2Client = new google.auth.OAuth2(
      settings.clientId,
      settings.clientSecret,
      settings.redirectUri,
    );

    let idToken: string | undefined | null;
    try {
      const tokenRes = await oauth2Client.getToken(code);
      idToken = tokenRes.tokens.id_token;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Token exchange failed';
      this.logger.warn(`Google login token exchange failed: ${msg}`);
      throw new UnauthorizedException(
        'Failed to exchange Google authorization code',
      );
    }

    if (!idToken) {
      throw new UnauthorizedException(
        'Google response did not include a verified ID token',
      );
    }

    let email: string | undefined;
    let displayName: string | undefined;
    try {
      const ticket = await oauth2Client.verifyIdToken({
        idToken,
        audience: settings.clientId,
      });
      const payload = ticket.getPayload();
      if (!payload?.email || !payload.email_verified) {
        throw new UnauthorizedException(
          'Google account email is missing or not verified',
        );
      }
      email = payload.email.trim().toLowerCase();
      displayName = payload.name?.trim();
    } catch (err) {
      if (err instanceof UnauthorizedException) {
        throw err;
      }
      const msg = err instanceof Error ? err.message : 'Verification failed';
      this.logger.warn(`Google ID token verification failed: ${msg}`);
      throw new UnauthorizedException('Invalid Google identity token');
    }

    const now = new Date();
    const existing = await this.prisma.user.findUnique({
      where: { email },
      select: USER_SAFE_SELECT,
    });

    let user: typeof existing;
    let auditAction = 'USER_LOGGED_IN_GOOGLE';

    if (existing) {
      if (existing.status !== UserStatus.ACTIVE) {
        throw new UnauthorizedException('User account is not active');
      }
      user = await this.prisma.user.update({
        where: { id: existing.id },
        data: {
          lastLoginAt: now,
          isEmailVerified: true,
          emailVerifiedAt: existing.emailVerifiedAt ?? now,
        },
        select: USER_SAFE_SELECT,
      });
    } else {
      if (!this.configService.get<boolean>('allowPublicRegistration')) {
        throw new ForbiddenException(
          'Public self-registration is disabled. Contact your Super Admin for access.',
        );
      }
      const randomPasswordHash = await hashPassword(generateOpaqueToken(48));
      user = await this.prisma.user.create({
        data: {
          email,
          name: (displayName || email.split('@')[0] || 'Google User').slice(
            0,
            100,
          ),
          passwordHash: randomPasswordHash,
          isEmailVerified: true,
          emailVerifiedAt: now,
          status: UserStatus.ACTIVE,
          lastLoginAt: now,
        },
        select: USER_SAFE_SELECT,
      });
      auditAction = 'USER_REGISTERED_GOOGLE';
    }

    const tokens = await this.createSessionAndTokens(user, meta);

    await this.auditService.record({
      actorType: AuditActorType.USER,
      userId: user.id,
      action: auditAction,
      resourceType: 'User',
      resourceId: user.id,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      metadata: { email: user.email, provider: 'google' },
    });

    const exchangeCode = generateOpaqueToken(32);
    await redis.set(
      `${GOOGLE_LOGIN_EXCHANGE_PREFIX}${hashToken(exchangeCode)}`,
      JSON.stringify({ user, tokens }),
      'EX',
      GOOGLE_EXCHANGE_TTL_SECONDS,
    );

    return { exchangeCode, returnPath };
  }

  async exchangeGoogleAuthCode(exchangeCode: string) {
    const redis = this.redisService?.getClient?.();
    if (!redis) {
      throw new ServiceUnavailableException(
        'Redis session store is unavailable for Google Sign-In',
      );
    }

    const key = `${GOOGLE_LOGIN_EXCHANGE_PREFIX}${hashToken(exchangeCode.trim())}`;
    const raw = await redis.get(key);
    const deletedCount = await redis.del(key);
    if (!raw || deletedCount !== 1) {
      throw new InvalidTokenException(
        'Google login exchange code is invalid or expired',
      );
    }

    return JSON.parse(raw) as {
      user: Record<string, unknown>;
      tokens: AuthTokens;
    };
  }

  private getGoogleOAuthSettings() {
    const clientId = this.configService.get<string>('google.clientId') ?? '';
    const clientSecret =
      this.configService.get<string>('google.clientSecret') ?? '';
    const redirectUri =
      this.configService.get<string>('google.redirectUri') ?? '';
    const isPlaceholder = (val: string) =>
      !val || /your-|replace-with|example/i.test(val);

    return {
      configured:
        !isPlaceholder(clientId) &&
        !isPlaceholder(clientSecret) &&
        !isPlaceholder(redirectUri),
      clientId,
      clientSecret,
      redirectUri,
    };
  }

  private signGoogleLoginNonce(nonce: string): string {
    const secret = this.configService.getOrThrow<string>('jwt.accessSecret');
    return createHmac('sha256', secret)
      .update(`google-auth-login:${nonce}`, 'utf8')
      .digest('base64url');
  }

  private async createSessionAndTokens(
    user: { id: string; email: string },
    meta: RequestMeta,
  ): Promise<AuthTokens> {
    const sessionId = generateUuid();
    const familyId = generateUuid();

    const { accessToken, refreshToken } = await this.signUserTokens(
      user,
      sessionId,
      familyId,
    );

    const tokenHash = hashToken(refreshToken);
    const expiresAt = new Date(Date.now() + this.refreshExpiresInSec * 1000);

    await this.prisma.refreshSession.create({
      data: {
        id: sessionId,
        userId: user.id,
        tokenHash,
        familyId,
        ipAddress: meta.ipAddress ?? null,
        userAgent: meta.userAgent ?? null,
        expiresAt,
      },
    });

    return {
      accessToken,
      refreshToken,
      tokenType: 'Bearer',
      expiresIn: this.accessExpiresInSec,
    };
  }

  private async signUserTokens(
    user: { id: string; email: string; sessionVersion?: number },
    sessionId: string,
    familyId: string,
  ): Promise<{ accessToken: string; refreshToken: string }> {
    let sessionVersion = user.sessionVersion;
    if (typeof sessionVersion !== 'number') {
      const row = await this.prisma.user.findUnique({
        where: { id: user.id },
        select: { sessionVersion: true },
      });
      sessionVersion = row?.sessionVersion ?? 1;
    }

    const accessPayload: UserAccessTokenPayload = {
      sub: user.id,
      email: user.email,
      tokenType: 'access',
      scope: 'user',
      jti: generateUuid(),
      sv: sessionVersion,
    };

    const refreshPayload: UserRefreshTokenPayload = {
      sub: user.id,
      sessionId,
      familyId,
      tokenType: 'refresh',
      scope: 'user',
      jti: generateUuid(),
    };

    const [accessToken, refreshToken] = await Promise.all([
      this.jwtService.signAsync(accessPayload, {
        secret: this.configService.getOrThrow<string>('jwt.accessSecret'),
        expiresIn: this.accessExpiresInSec,
        issuer: JWT_ISSUER,
        audience: JWT_USER_AUDIENCE,
      }),
      this.jwtService.signAsync(refreshPayload, {
        secret: this.configService.getOrThrow<string>('jwt.refreshSecret'),
        expiresIn: this.refreshExpiresInSec,
        issuer: JWT_ISSUER,
        audience: JWT_USER_AUDIENCE,
      }),
    ]);

    return { accessToken, refreshToken };
  }
}
