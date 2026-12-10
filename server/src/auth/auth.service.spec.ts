import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { InMemoryPrismaService } from '../../test/helpers/in-memory-prisma.js';
import { AuditService } from '../audit/audit.service.js';
import {
  DeliveryProviderNotConfiguredException,
  TokenReuseDetectedException,
} from '../common/exceptions/app.exceptions.js';
import { generateOpaqueToken, hashToken } from '../common/utils/crypto.util.js';
import { DatabaseService } from '../database/database.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { AuthService } from './auth.service.js';

describe('AuthService', () => {
  let prisma: InMemoryPrismaService;
  let authService: AuthService;

  beforeEach(() => {
    prisma = new InMemoryPrismaService();
    const configService = new ConfigService({
      frontendUrl: 'http://localhost:3001',
      allowPublicRegistration: true,
      jwt: {
        accessSecret: 'test-access-secret-must-be-32-chars-minimum!',
        refreshSecret: 'test-refresh-secret-must-be-32-chars-minimum!',
        accessExpiresIn: '15m',
        refreshExpiresIn: '7d',
      },
    });
    const jwtService = new JwtService({});
    const database = new DatabaseService(prisma as unknown as PrismaService);
    const auditService = new AuditService(
      prisma as unknown as PrismaService,
      database,
    );
    const notificationsService = new NotificationsService(undefined, undefined);

    authService = new AuthService(
      prisma as unknown as PrismaService,
      jwtService,
      configService,
      auditService,
      notificationsService,
    );
  });

  it('registers user with Argon2id hash, hashed refresh session, and safe response', async () => {
    const result = await authService.register(
      {
        name: 'Alice',
        email: 'Alice@Example.com',
        password: 'StrongPassword#2026',
      },
      { ipAddress: '127.0.0.1' },
    );

    expect(result.user.email).toBe('alice@example.com');
    expect((result.user as Record<string, unknown>).passwordHash).toBeUndefined();
    expect(result.tokens.accessToken).toBeTruthy();
    expect(result.tokens.refreshToken).toBeTruthy();

    expect(prisma.users).toHaveLength(1);
    expect(prisma.users[0].passwordHash).toMatch(/^\$argon2id\$/);

    expect(prisma.refreshSessions).toHaveLength(1);
    expect(prisma.refreshSessions[0].tokenHash).toBe(
      hashToken(result.tokens.refreshToken),
    );
    expect(prisma.refreshSessions[0].tokenHash).not.toBe(
      result.tokens.refreshToken,
    );
  });

  it('rotates refresh tokens atomically and revokes entire token family on reuse', async () => {
    const registered = await authService.register(
      {
        name: 'Bob',
        email: 'bob@example.com',
        password: 'StrongPassword#2026',
      },
      {},
    );

    const firstRefresh = registered.tokens.refreshToken;
    const rotated = await authService.refreshTokens(firstRefresh, {});

    expect(rotated.tokens.refreshToken).not.toBe(firstRefresh);
    expect(prisma.refreshSessions).toHaveLength(2);
    expect(prisma.refreshSessions[0].revokedAt).not.toBeNull();
    expect(prisma.refreshSessions[1].revokedAt).toBeNull();
    expect(prisma.refreshSessions[0].familyId).toBe(
      prisma.refreshSessions[1].familyId,
    );

    // Replaying the already-rotated first refresh token must revoke the active second session!
    await expect(
      authService.refreshTokens(firstRefresh, {}),
    ).rejects.toBeInstanceOf(TokenReuseDetectedException);

    expect(prisma.refreshSessions[1].revokedAt).not.toBeNull();
  });

  it('logs out a single session and logs out all sessions', async () => {
    const reg = await authService.register(
      {
        name: 'Carol',
        email: 'carol@example.com',
        password: 'StrongPassword#2026',
      },
      {},
    );
    const login2 = await authService.login(
      { email: 'carol@example.com', password: 'StrongPassword#2026' },
      {},
    );

    await authService.logout(reg.user.id, reg.tokens.refreshToken, {});
    expect(prisma.refreshSessions[0].revokedAt).not.toBeNull();
    expect(prisma.refreshSessions[1].revokedAt).toBeNull();

    const logoutAllResult = await authService.logoutAll(reg.user.id, {});
    expect(logoutAllResult.revokedSessionsCount).toBe(1);
    expect(prisma.refreshSessions[1].revokedAt).not.toBeNull();

    await expect(
      authService.refreshTokens(login2.tokens.refreshToken, {}),
    ).rejects.toBeInstanceOf(TokenReuseDetectedException);
  });

  it('returns 503 ServiceUnavailable when requesting reset or verification without delivery provider', async () => {
    const reg = await authService.register(
      {
        name: 'Dave',
        email: 'dave@example.com',
        password: 'StrongPassword#2026',
      },
      {},
    );

    await expect(
      authService.requestPasswordReset({ email: 'dave@example.com' }, {}),
    ).rejects.toBeInstanceOf(DeliveryProviderNotConfiguredException);

    await expect(
      authService.requestEmailVerification(reg.user.id, {}),
    ).rejects.toBeInstanceOf(DeliveryProviderNotConfiguredException);
  });

  it('completes password reset and email verification when valid hashed tokens exist', async () => {
    const reg = await authService.register(
      {
        name: 'Eve',
        email: 'eve@example.com',
        password: 'OldPassword#2026',
      },
      {},
    );

    const rawVerifyToken = generateOpaqueToken(32);
    await prisma.emailVerificationToken.create({
      data: {
        userId: reg.user.id,
        tokenHash: hashToken(rawVerifyToken),
        expiresAt: new Date(Date.now() + 60_000),
      },
    });

    await authService.confirmEmailVerification({ token: rawVerifyToken }, {});
    expect(prisma.users[0].isEmailVerified).toBe(true);

    const rawResetToken = generateOpaqueToken(32);
    await prisma.passwordResetToken.create({
      data: {
        userId: reg.user.id,
        tokenHash: hashToken(rawResetToken),
        expiresAt: new Date(Date.now() + 60_000),
      },
    });

    await authService.confirmPasswordReset(
      { token: rawResetToken, newPassword: 'NewPassword#2026' },
      {},
    );

    // Active refresh session must be revoked on password reset
    expect(prisma.refreshSessions[0].revokedAt).not.toBeNull();

    // New password works for login
    const loginResult = await authService.login(
      { email: 'eve@example.com', password: 'NewPassword#2026' },
      {},
    );
    expect(loginResult.tokens.accessToken).toBeTruthy();

    // Replaying already-used password reset token fails
    await expect(
      authService.confirmPasswordReset(
        { token: rawResetToken, newPassword: 'AnotherPassword#2026' },
        {},
      ),
    ).rejects.toThrow(/Invalid or expired/);
  });

  it('rejects expired and concurrently replayed reset/verification tokens', async () => {
    const reg = await authService.register(
      {
        name: 'Frank',
        email: 'frank@example.com',
        password: 'StrongPassword#2026',
      },
      {},
    );

    const expiredToken = generateOpaqueToken(32);
    await prisma.passwordResetToken.create({
      data: {
        userId: reg.user.id,
        tokenHash: hashToken(expiredToken),
        expiresAt: new Date(Date.now() - 1_000),
      },
    });

    await expect(
      authService.confirmPasswordReset(
        { token: expiredToken, newPassword: 'NewPassword#2026' },
        {},
      ),
    ).rejects.toThrow(/Invalid or expired/);

    const raceToken = generateOpaqueToken(32);
    await prisma.emailVerificationToken.create({
      data: {
        userId: reg.user.id,
        tokenHash: hashToken(raceToken),
        expiresAt: new Date(Date.now() + 60_000),
      },
    });

    const attempts = await Promise.allSettled([
      authService.confirmEmailVerification({ token: raceToken }, {}),
      authService.confirmEmailVerification({ token: raceToken }, {}),
    ]);
    const fulfilled = attempts.filter((a) => a.status === 'fulfilled');
    const rejected = attempts.filter((a) => a.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
  });

  it('supports Google OAuth Sign-In URL generation, state checks, and single-use exchange codes', async () => {
    expect(authService.getGoogleLoginStatus()).toEqual({ configured: false });
    expect(authService.isGoogleLoginState('login.nonce.sig')).toBe(true);
    expect(authService.isGoogleLoginState('gbp.state')).toBe(false);
    expect(authService.isGoogleLoginState(undefined)).toBe(false);

    const redisStore = new Map<string, string>();
    const setMock = async (
      key: string,
      value: string,
      _mode?: string,
      _ttl?: number,
    ) => {
      redisStore.set(key, value);
      return 'OK';
    };
    const getMock = async (key: string) => redisStore.get(key) ?? null;
    const delMock = async (key: string) => (redisStore.delete(key) ? 1 : 0);

    const deps = authService as unknown as {
      prisma: unknown;
      jwtService: unknown;
      auditService: unknown;
      notificationsService: unknown;
    };

    const googleConfigValues: Record<string, string> = {
      'jwt.accessExpiresIn': '15m',
      'jwt.refreshExpiresIn': '7d',
      'jwt.accessSecret': 'unit-test-access-secret-value-at-least-32-chars',
      'jwt.refreshSecret': 'unit-test-refresh-secret-value-at-least-32-chars',
      'google.clientId': '1234567890-test.apps.googleusercontent.com',
      'google.clientSecret': 'GOCSPX-unit-test-secret',
      'google.redirectUri': 'http://localhost:5001/api/v1/google/callback',
    };

    const fakeConfigService = {
      get: <T>(key: string): T | undefined =>
        googleConfigValues[key] as T | undefined,
      getOrThrow: <T>(key: string): T => {
        const val = googleConfigValues[key];
        if (!val) throw new Error(`Missing config ${key}`);
        return val as T;
      },
    };

    const fakeRedisService = {
      getClient: () => ({
        set: setMock,
        get: getMock,
        del: delMock,
      }),
    };

    const ServiceCtor = authService.constructor as new (
      ...args: unknown[]
    ) => typeof authService;

    const googleAuthService = new ServiceCtor(
      deps.prisma,
      deps.jwtService,
      fakeConfigService,
      deps.auditService,
      deps.notificationsService,
      fakeRedisService,
    );

    expect(googleAuthService.getGoogleLoginStatus()).toEqual({
      configured: true,
    });

    const urlRes = await googleAuthService.createGoogleLoginUrl('/register');
    expect(urlRes.expiresInSeconds).toBe(600);

    const parsedUrl = new URL(urlRes.authorizationUrl);
    const state = parsedUrl.searchParams.get('state');
    expect(state).toBeTruthy();
    expect(googleAuthService.isGoogleLoginState(state ?? '')).toBe(true);
    expect(parsedUrl.searchParams.get('redirect_uri')).toBe(
      'http://localhost:5001/api/v1/google/callback',
    );

    const scopes = (parsedUrl.searchParams.get('scope') ?? '').split(/\s+/);
    expect(scopes).toContain('openid');
    expect(scopes).toContain('https://www.googleapis.com/auth/userinfo.email');
    expect(scopes).toContain(
      'https://www.googleapis.com/auth/userinfo.profile',
    );
    expect(scopes.join(' ')).not.toContain('business.manage');

    const nonce = (state ?? '').split('.')[1];
    const storedState = redisStore.get(`oauth:auth-login:state:${nonce}`);
    expect(storedState).toBeTruthy();
    expect(JSON.parse(storedState as string).returnPath).toBe('/register');

    await expect(
      googleAuthService.handleGoogleLoginCallback('code-1', 'gbp.bad.state', {}),
    ).rejects.toThrow('Invalid Google login state format');

    await expect(
      googleAuthService.handleGoogleLoginCallback(
        'code-1',
        `login.${nonce}.tampered-signature`,
        {},
      ),
    ).rejects.toThrow('Invalid Google login state signature');

    redisStore.delete(`oauth:auth-login:state:${nonce}`);
    await expect(
      googleAuthService.handleGoogleLoginCallback('code-1', state as string, {}),
    ).rejects.toThrow('Google login session has expired or already been used');

    const exchangeCode = 'single-use-test-exchange-code-123456';
    const expectedPayload = {
      user: { id: 'user-1', email: 'google@example.com' },
      tokens: {
        accessToken: 'acc-1',
        refreshToken: 'ref-1',
        tokenType: 'Bearer',
        expiresIn: 900,
      },
    };
    redisStore.set(
      `oauth:auth-login:exchange:${hashToken(exchangeCode)}`,
      JSON.stringify(expectedPayload),
    );

    const firstExchange =
      await googleAuthService.exchangeGoogleAuthCode(exchangeCode);
    expect(firstExchange).toEqual(expectedPayload);

    await expect(
      googleAuthService.exchangeGoogleAuthCode(exchangeCode),
    ).rejects.toThrow('Google login exchange code is invalid or expired');
  });
});
