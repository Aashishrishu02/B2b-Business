import {
  BadGatewayException,
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  InternalServerErrorException,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';

export type GoogleApiErrorCategory =
  | 'AUTH_REVOKED'
  | 'QUOTA_ZERO'
  | 'RATE_LIMITED'
  | 'API_DISABLED'
  | 'PERMISSION_DENIED'
  | 'TRANSIENT_UPSTREAM'
  | 'NOT_FOUND'
  | 'BAD_REQUEST'
  | 'DATABASE_ERROR'
  | 'UNKNOWN';

export interface ParsedGoogleApiError {
  statusCode: number;
  googleStatus?: string;
  googleReason?: string;
  service?: string;
  quotaLimit?: string;
  quotaLimitValue?: string;
  consumer?: string;
  message: string;
  category: GoogleApiErrorCategory;
  isAuthRevoked: boolean;
  isRateLimited: boolean;
  isQuotaZero: boolean;
  isQuotaZeroOrDisabled: boolean;
  isTransient: boolean;
  retryAfterSeconds?: number;
}

const PARSED_GBP_ERROR_SYMBOL = Symbol.for('b2b.gbp.parsedError');

const SENSITIVE_KEY_PATTERN =
  /(token|secret|authorization|cookie|password|credential|private|api[-_]?key)/i;

const TRANSIENT_NETWORK_CODES = new Set([
  'ECONNRESET',
  'ECONNABORTED',
  'ETIMEDOUT',
  'ESOCKETTIMEDOUT',
  'EAI_AGAIN',
  'ENOTFOUND',
  'EPIPE',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
]);

interface GoogleRpcDetail {
  '@type'?: string;
  reason?: string;
  domain?: string;
  metadata?: Record<string, unknown>;
}

interface RawGoogleErrorShape {
  code?: number | string;
  status?: number;
  message?: string;
  errors?: Array<{
    message?: string;
    domain?: string;
    reason?: string;
  }>;
  response?: {
    status?: number;
    statusText?: string;
    headers?: Record<string, unknown>;
    data?: {
      error?:
        | string
        | {
            code?: number;
            message?: string;
            status?: string;
            errors?: Array<{
              message?: string;
              domain?: string;
              reason?: string;
            }>;
            details?: GoogleRpcDetail[];
          };
      error_description?: string;
    };
  };
}

function getHeaderValue(
  headers: Record<string, unknown> | undefined,
  headerName: string,
): unknown {
  if (!headers) return undefined;
  const target = headerName.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === target) {
      return v;
    }
  }
  return undefined;
}

export function parseRetryAfterSeconds(
  headers: Record<string, unknown> | undefined,
): number | undefined {
  const raw = getHeaderValue(headers, 'retry-after');
  if (raw === undefined || raw === null) return undefined;

  const str = String(Array.isArray(raw) ? raw[0] : raw).trim();
  if (!str) return undefined;

  if (/^\d+(\.\d+)?$/.test(str)) {
    const parsed = Math.ceil(Number(str));
    return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
  }

  const timestamp = Date.parse(str);
  if (Number.isFinite(timestamp)) {
    const deltaSeconds = Math.ceil((timestamp - Date.now()) / 1000);
    return deltaSeconds > 0 ? deltaSeconds : 1;
  }

  return undefined;
}

export function sanitizeValueForLog(
  value: unknown,
  depth = 0,
): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value !== 'object') return value;
  if (depth > 5) return '[Truncated]';

  if (Array.isArray(value)) {
    return value.slice(0, 10).map((item) => sanitizeValueForLog(item, depth + 1));
  }

  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    const lower = key.toLowerCase();
    if (
      lower === 'config' ||
      lower === 'request' ||
      lower === 'socket' ||
      lower === 'agent' ||
      SENSITIVE_KEY_PATTERN.test(lower)
    ) {
      out[key] = '[REDACTED]';
      continue;
    }
    out[key] = sanitizeValueForLog(val, depth + 1);
  }
  return out;
}

export function sanitizeGoogleErrorForLog(
  error: unknown,
  context?: Record<string, unknown>,
): Record<string, unknown> {
  const parsed = parseGoogleApiError(error);
  const errObj = error as RawGoogleErrorShape | undefined;
  const responseHeaders = errObj?.response?.headers;

  return {
    ...(context ? (sanitizeValueForLog(context) as Record<string, unknown>) : {}),
    category: parsed.category,
    statusCode: parsed.statusCode,
    googleStatus: parsed.googleStatus,
    googleReason: parsed.googleReason,
    service: parsed.service,
    quotaLimit: parsed.quotaLimit,
    quotaLimitValue: parsed.quotaLimitValue,
    consumer: parsed.consumer,
    retryAfterSeconds: parsed.retryAfterSeconds,
    message: parsed.message,
    responseHeaders: responseHeaders
      ? sanitizeValueForLog({
          'retry-after': getHeaderValue(responseHeaders, 'retry-after'),
          'content-type': getHeaderValue(responseHeaders, 'content-type'),
          'x-ratelimit-limit': getHeaderValue(
            responseHeaders,
            'x-ratelimit-limit',
          ),
          'x-ratelimit-remaining': getHeaderValue(
            responseHeaders,
            'x-ratelimit-remaining',
          ),
          'x-ratelimit-reset': getHeaderValue(
            responseHeaders,
            'x-ratelimit-reset',
          ),
        })
      : undefined,
  };
}

function isPrismaError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const obj = error as Record<string, unknown>;
  return (
    (typeof obj.name === 'string' && obj.name.startsWith('PrismaClient')) ||
    typeof obj.clientVersion === 'string'
  );
}

export function parseGoogleApiError(error: unknown): ParsedGoogleApiError {
  if (
    typeof error === 'object' &&
    error !== null &&
    PARSED_GBP_ERROR_SYMBOL in error
  ) {
    return (error as Record<symbol, ParsedGoogleApiError>)[
      PARSED_GBP_ERROR_SYMBOL
    ];
  }

  if (isPrismaError(error)) {
    const errObj = error as { message?: string };
    return {
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      message: errObj?.message ?? 'Internal database error',
      category: 'DATABASE_ERROR',
      isAuthRevoked: false,
      isRateLimited: false,
      isQuotaZero: false,
      isQuotaZeroOrDisabled: false,
      isTransient: false,
    };
  }

  const errObj = error as RawGoogleErrorShape | undefined;
  const responseError = errObj?.response?.data?.error;
  const structuredError =
    typeof responseError === 'object' && responseError !== null
      ? responseError
      : undefined;

  const networkCode =
    typeof errObj?.code === 'string' ? errObj.code.toUpperCase() : undefined;
  const isNetworkTransient = Boolean(
    networkCode && TRANSIENT_NETWORK_CODES.has(networkCode),
  );

  const httpStatus =
    errObj?.response?.status ??
    (typeof errObj?.status === 'number' ? errObj.status : undefined) ??
    (typeof structuredError?.code === 'number'
      ? structuredError.code
      : undefined) ??
    (typeof errObj?.code === 'number' ? errObj.code : undefined) ??
    (isNetworkTransient ? 503 : 502);

  const googleStatus = structuredError?.status;

  const errorInfo = structuredError?.details?.find(
    (d) =>
      d?.['@type']?.includes('ErrorInfo') ||
      Boolean(d?.reason) ||
      Boolean(d?.metadata),
  );
  const metadata = errorInfo?.metadata;

  const googleReason =
    errorInfo?.reason ??
    structuredError?.errors?.[0]?.reason ??
    errObj?.errors?.[0]?.reason;

  const service =
    typeof metadata?.service === 'string' ? metadata.service : undefined;
  const quotaLimit =
    typeof metadata?.quota_limit === 'string'
      ? metadata.quota_limit
      : undefined;
  const quotaLimitValue =
    typeof metadata?.quota_limit_value === 'string' ||
    typeof metadata?.quota_limit_value === 'number'
      ? String(metadata.quota_limit_value)
      : undefined;
  const consumer =
    typeof metadata?.consumer === 'string' ? metadata.consumer : undefined;

  const rawMessage =
    (typeof responseError === 'string'
      ? errObj?.response?.data?.error_description || responseError
      : structuredError?.message) ??
    errObj?.message ??
    'Google Business Profile API request failed';

  const normalized = rawMessage.toLowerCase();
  const normalizedReason = (googleReason ?? '').toLowerCase();
  const retryAfterSeconds = parseRetryAfterSeconds(errObj?.response?.headers);

  const isAuthRevoked =
    httpStatus === 401 ||
    normalizedReason === 'autherror' ||
    normalizedReason === 'access_token_expired' ||
    normalizedReason === 'credentials_invalid' ||
    normalized.includes('invalid_grant') ||
    normalized.includes('invalid_token') ||
    normalized.includes('invalid credentials') ||
    normalized.includes('login required') ||
    normalized.includes('token has been expired or revoked') ||
    normalized.includes('unauthorized');

  const isApiDisabled =
    !isAuthRevoked &&
    (httpStatus === 403 || httpStatus === 400) &&
    (normalizedReason === 'service_disabled' ||
      normalizedReason === 'api_disabled' ||
      normalizedReason === 'accessnotconfigured' ||
      normalized.includes('has not been used in project') ||
      normalized.includes('is disabled') ||
      normalized.includes('access not configured'));

  const isQuotaZero =
    !isAuthRevoked &&
    !isApiDisabled &&
    (quotaLimitValue === '0' ||
      /\blimit\s*[:=]\s*0\b/i.test(rawMessage) ||
      normalized.includes('quota limit is 0') ||
      (httpStatus === 403 &&
        (normalized.includes('quota') ||
          normalizedReason === 'quota_exceeded')));

  const isRateLimited =
    !isAuthRevoked &&
    !isApiDisabled &&
    !isQuotaZero &&
    (httpStatus === 429 ||
      normalizedReason === 'rate_limit_exceeded' ||
      normalizedReason === 'ratelimitexceeded' ||
      normalizedReason === 'user_rate_limit_exceeded' ||
      normalizedReason === 'userratelimitexceeded' ||
      normalized.includes('rate_limit_exceeded') ||
      normalized.includes('ratelimitexceeded') ||
      normalized.includes('too many requests') ||
      normalized.includes('quota exceeded'));

  const isTransient =
    isRateLimited ||
    httpStatus >= 500 ||
    isNetworkTransient ||
    normalized.includes('timed out') ||
    normalized.includes('socket hang up');

  const isQuotaZeroOrDisabled = isQuotaZero || isApiDisabled;

  let category: GoogleApiErrorCategory = 'UNKNOWN';
  if (isAuthRevoked) {
    category = 'AUTH_REVOKED';
  } else if (isQuotaZero) {
    category = 'QUOTA_ZERO';
  } else if (isApiDisabled) {
    category = 'API_DISABLED';
  } else if (isRateLimited) {
    category = 'RATE_LIMITED';
  } else if (httpStatus === 403) {
    category = 'PERMISSION_DENIED';
  } else if (httpStatus === 404) {
    category = 'NOT_FOUND';
  } else if (httpStatus === 400) {
    category = 'BAD_REQUEST';
  } else if (isTransient) {
    category = 'TRANSIENT_UPSTREAM';
  }

  return {
    statusCode: httpStatus,
    googleStatus,
    googleReason,
    service,
    quotaLimit,
    quotaLimitValue,
    consumer,
    message: rawMessage,
    category,
    isAuthRevoked,
    isRateLimited,
    isQuotaZero,
    isQuotaZeroOrDisabled,
    isTransient,
    retryAfterSeconds,
  };
}

function attachParsedError<T extends HttpException>(
  exception: T,
  parsed: ParsedGoogleApiError,
): T {
  Object.defineProperty(exception, PARSED_GBP_ERROR_SYMBOL, {
    value: parsed,
    enumerable: false,
  });
  return exception;
}

export function toNestGoogleException(
  error: unknown,
  options?: { isBackgroundJob?: boolean },
): HttpException {
  const parsed = parseGoogleApiError(error);

  if (parsed.isAuthRevoked) {
    return attachParsedError(
      new UnauthorizedException(
        'Google authorization expired or was revoked. Please reconnect your Google account.',
      ),
      parsed,
    );
  }

  if (parsed.isQuotaZero) {
    const scopeHint = parsed.service
      ? ` for ${parsed.service}${parsed.consumer ? ` (${parsed.consumer})` : ''}`
      : parsed.consumer
        ? ` (${parsed.consumer})`
        : '';
    return attachParsedError(
      new ForbiddenException(
        `Google Business Profile API quota is 0${scopeHint}. Google Business Profile API access approval or a quota increase in Google Cloud Console is required before syncing.`,
      ),
      parsed,
    );
  }

  if (parsed.isQuotaZeroOrDisabled) {
    return attachParsedError(
      new ForbiddenException(
        `Google Business Profile API is not enabled or approved for this Google Cloud project: ${parsed.message}`,
      ),
      parsed,
    );
  }

  if (parsed.isRateLimited) {
    const retryHint = parsed.retryAfterSeconds
      ? ` Try again after ${parsed.retryAfterSeconds} seconds.`
      : '';
    const message = options?.isBackgroundJob
      ? `Google Business Profile API rate limit exceeded. Background sync will retry automatically.${retryHint}`
      : `Google Business Profile API rate limit exceeded. Please wait briefly before retrying or run an asynchronous background sync.${retryHint}`;

    return attachParsedError(
      new HttpException(message, HttpStatus.TOO_MANY_REQUESTS),
      parsed,
    );
  }

  if (parsed.statusCode === 403) {
    return attachParsedError(
      new ForbiddenException(
        `Google Business Profile permission denied: ${parsed.message}`,
      ),
      parsed,
    );
  }

  if (parsed.statusCode === 404) {
    return attachParsedError(
      new NotFoundException(
        `Google Business Profile resource not found: ${parsed.message}`,
      ),
      parsed,
    );
  }

  if (parsed.statusCode === 400) {
    return attachParsedError(
      new BadRequestException(
        `Invalid Google Business Profile API request: ${parsed.message}`,
      ),
      parsed,
    );
  }

  if (parsed.category === 'DATABASE_ERROR') {
    return attachParsedError(
      new InternalServerErrorException(
        `Internal database error during synchronization: ${parsed.message}`,
      ),
      parsed,
    );
  }

  if (parsed.isTransient) {
    return attachParsedError(
      new ServiceUnavailableException(
        `Google Business Profile API is temporarily unavailable: ${parsed.message}`,
      ),
      parsed,
    );
  }

  return attachParsedError(
    new BadGatewayException(
      `Google Business Profile API error: ${parsed.message}`,
    ),
    parsed,
  );
}
