import {
  ForbiddenException,
  HttpStatus,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import {
  parseGoogleApiError,
  sanitizeGoogleErrorForLog,
  toNestGoogleException,
} from './gbp-error.util.js';

describe('gbp-error.util', () => {
  it('classifies HTTP 429 with quota_limit_value=0 as QUOTA_ZERO (non-transient 403)', () => {
    const googleQuotaZeroErr = {
      message:
        "Quota exceeded for quota metric 'Requests' and limit 'Requests per minute' of service 'mybusinessaccountmanagement.googleapis.com' for consumer 'project_number:876435649921'.",
      status: 429,
      response: {
        status: 429,
        headers: {},
        data: {
          error: {
            code: 429,
            message:
              "Quota exceeded for quota metric 'Requests' and limit 'Requests per minute' of service 'mybusinessaccountmanagement.googleapis.com' for consumer 'project_number:876435649921'.",
            status: 'RESOURCE_EXHAUSTED',
            details: [
              {
                '@type': 'type.googleapis.com/google.rpc.ErrorInfo',
                reason: 'RATE_LIMIT_EXCEEDED',
                domain: 'googleapis.com',
                metadata: {
                  service: 'mybusinessaccountmanagement.googleapis.com',
                  quota_unit: '1/min/{project}',
                  quota_limit_value: '0',
                  quota_limit: 'DefaultRequestsPerMinutePerProject',
                  consumer: 'projects/876435649921',
                },
              },
            ],
          },
        },
      },
    };

    const parsed = parseGoogleApiError(googleQuotaZeroErr);
    expect(parsed.category).toBe('QUOTA_ZERO');
    expect(parsed.statusCode).toBe(429);
    expect(parsed.isQuotaZero).toBe(true);
    expect(parsed.isQuotaZeroOrDisabled).toBe(true);
    expect(parsed.isRateLimited).toBe(false);
    expect(parsed.isTransient).toBe(false);
    expect(parsed.quotaLimitValue).toBe('0');
    expect(parsed.service).toBe('mybusinessaccountmanagement.googleapis.com');
    expect(parsed.consumer).toBe('projects/876435649921');

    const ex = toNestGoogleException(googleQuotaZeroErr, {
      isBackgroundJob: false,
    });
    expect(ex).toBeInstanceOf(ForbiddenException);
    expect(ex.message).toContain('quota is 0');
    expect(ex.message).toContain('projects/876435649921');
    expect(ex.message).not.toContain('retry automatically');
  });

  it('classifies transient 429 rate limits with Retry-After and differentiates sync vs async message', () => {
    const rateLimitErr = {
      response: {
        status: 429,
        headers: {
          'Retry-After': '18',
        },
        data: {
          error: {
            code: 429,
            message: 'Quota exceeded for quota metric Requests per minute.',
            status: 'RESOURCE_EXHAUSTED',
            details: [
              {
                '@type': 'type.googleapis.com/google.rpc.ErrorInfo',
                reason: 'RATE_LIMIT_EXCEEDED',
                metadata: {
                  quota_limit_value: '60',
                },
              },
            ],
          },
        },
      },
    };

    const parsed = parseGoogleApiError(rateLimitErr);
    expect(parsed.category).toBe('RATE_LIMITED');
    expect(parsed.isRateLimited).toBe(true);
    expect(parsed.isTransient).toBe(true);
    expect(parsed.isQuotaZero).toBe(false);
    expect(parsed.retryAfterSeconds).toBe(18);

    const syncEx = toNestGoogleException(rateLimitErr, {
      isBackgroundJob: false,
    });
    expect(syncEx.getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
    expect(syncEx.message).not.toContain('retry automatically');
    expect(syncEx.message).toContain('18 seconds');

    const bgEx = toNestGoogleException(rateLimitErr, {
      isBackgroundJob: true,
    });
    expect(bgEx.getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
    expect(bgEx.message).toContain('Background sync will retry automatically');
  });

  it('parses HTTP-date Retry-After headers', () => {
    const futureDate = new Date(Date.now() + 25_000).toUTCString();
    const parsed = parseGoogleApiError({
      response: {
        status: 429,
        headers: { 'retry-after': futureDate },
        data: { error: { message: 'Too many requests' } },
      },
    });
    expect(parsed.isRateLimited).toBe(true);
    expect(parsed.retryAfterSeconds).toBeGreaterThanOrEqual(20);
    expect(parsed.retryAfterSeconds).toBeLessThanOrEqual(30);
  });

  it('distinguishes 403 disabled API vs 403 permission denied vs 401 revoked credentials vs 503 transient', () => {
    const disabledParsed = parseGoogleApiError({
      response: {
        status: 403,
        data: {
          error: {
            message:
              'My Business Account Management API has not been used in project 123 before or it is disabled.',
          },
        },
      },
    });
    expect(disabledParsed.category).toBe('API_DISABLED');
    expect(disabledParsed.isQuotaZeroOrDisabled).toBe(true);
    expect(disabledParsed.isTransient).toBe(false);

    const permParsed = parseGoogleApiError({
      response: {
        status: 403,
        data: {
          error: {
            message: 'Caller does not have permission on resource locations/99',
          },
        },
      },
    });
    expect(permParsed.category).toBe('PERMISSION_DENIED');
    expect(permParsed.isQuotaZeroOrDisabled).toBe(false);

    const revokedEx = toNestGoogleException({
      response: {
        status: 401,
        data: { error: 'invalid_grant', error_description: 'Token expired' },
      },
    });
    expect(revokedEx).toBeInstanceOf(UnauthorizedException);

    const upstreamEx = toNestGoogleException({
      code: 'ECONNRESET',
      message: 'socket hang up',
    });
    expect(upstreamEx).toBeInstanceOf(ServiceUnavailableException);
    expect(parseGoogleApiError(upstreamEx).isTransient).toBe(true);
  });

  it('redacts tokens, secrets, and request configs when logging Google errors', () => {
    const sensitiveError = {
      message: 'Request failed with status code 429',
      config: {
        headers: { Authorization: 'Bearer super-secret-oauth-token' },
        data: { refresh_token: '1//secret-refresh' },
      },
      response: {
        status: 429,
        headers: {
          'retry-after': '12',
          'set-cookie': 'session=secret',
        },
        data: {
          error: {
            code: 429,
            message: 'Too many requests',
          },
        },
      },
    };

    const sanitized = sanitizeGoogleErrorForLog(sensitiveError, {
      organizationId: 'org-1',
      accessToken: 'should-be-redacted',
      clientSecret: 'should-be-redacted',
    });

    const serialized = JSON.stringify(sanitized);
    expect(serialized).not.toContain('super-secret-oauth-token');
    expect(serialized).not.toContain('1//secret-refresh');
    expect(serialized).not.toContain('should-be-redacted');
    expect(sanitized.accessToken).toBe('[REDACTED]');
    expect(sanitized.clientSecret).toBe('[REDACTED]');
    expect(sanitized.category).toBe('RATE_LIMITED');
    expect(sanitized.retryAfterSeconds).toBe(12);
  });

  it('classifies Prisma errors as DATABASE_ERROR (non-transient 500), never Google API unavailability', () => {
    const prismaValidationErr = Object.assign(
      new Error(
        "Invalid `prisma.location.upsert()` invocation:\n\nValue 'DISABLED' not found in enum 'ReplyMode'",
      ),
      {
        name: 'PrismaClientValidationError',
        clientVersion: '7.10.1',
      },
    );

    const parsed = parseGoogleApiError(prismaValidationErr);
    expect(parsed.category).toBe('DATABASE_ERROR');
    expect(parsed.isTransient).toBe(false);
    expect(parsed.statusCode).toBe(HttpStatus.INTERNAL_SERVER_ERROR);

    const ex = toNestGoogleException(prismaValidationErr, {
      isBackgroundJob: true,
    });
    expect(ex.getStatus()).toBe(HttpStatus.INTERNAL_SERVER_ERROR);
    expect(ex.message).toContain('Internal database error during synchronization');
    expect(ex.message).not.toContain('Google Business Profile API');
  });
});
