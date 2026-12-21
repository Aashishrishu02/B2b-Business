export const META_REQUIRED_SCOPES = [
  'instagram_basic',
  'instagram_manage_insights',
  'pages_show_list',
  'pages_read_engagement',
] as const;

export const META_OPTIONAL_SCOPES = ['business_management'] as const;

export const INSTAGRAM_CACHE_TTL_SECONDS = 300; // 5 minutes
export const INSTAGRAM_OAUTH_STATE_TTL_SECONDS = 600; // 10 minutes
export const INSTAGRAM_OAUTH_STATE_PREFIX = 'oauth:instagram:state:';
export const INSTAGRAM_CACHE_PREFIX = 'instagram:insights:';

export type InstagramConnectionStatus = 'ACTIVE' | 'REAUTH_REQUIRED' | 'DISCONNECTED';

export type InstagramErrorCategory =
  | 'META_NOT_CONFIGURED'
  | 'TOKEN_EXPIRED'
  | 'AUTH_REVOKED'
  | 'PERMISSION_DENIED'
  | 'RATE_LIMITED'
  | 'UNSUPPORTED_ACCOUNT'
  | 'TRANSIENT_UPSTREAM'
  | 'NOT_FOUND'
  | 'BAD_REQUEST'
  | 'UNKNOWN';

export interface ParsedMetaApiError {
  statusCode: number;
  metaCode?: number;
  metaSubcode?: number;
  metaType?: string;
  message: string;
  category: InstagramErrorCategory;
  isAuthError: boolean;
  isRateLimited: boolean;
  isPermissionDenied: boolean;
  isTransient: boolean;
}

export interface InstagramConfigurationStatus {
  configured: boolean;
  graphApiVersion: string;
  requiredScopes: readonly string[];
  optionalScopes: readonly string[];
  redirectUriConfigured: boolean;
  missingEnvVars: string[];
  supportedAccountTypes: readonly string[];
  unsupportedNotice: string;
}

export interface DiscoveredInstagramAccount {
  igUserId: string;
  facebookPageId: string;
  facebookPageName: string;
  pageAccessToken?: string;
  username: string;
  name: string | null;
  accountType: 'BUSINESS' | 'CREATOR';
  profilePictureUrl: string | null;
  biography: string | null;
  website: string | null;
  followersCount: number | null;
  followsCount: number | null;
  mediaCount: number | null;
}

export interface InstagramProfileResponse {
  id: string;
  username: string;
  name?: string;
  profile_picture_url?: string;
  biography?: string;
  website?: string;
  followers_count?: number;
  follows_count?: number;
  media_count?: number;
}

export interface InstagramInsightPoint {
  date: string;
  reach: number | null;
  views: number | null;
  accountsEngaged: number | null;
  totalInteractions: number | null;
  followerCountDelta: number | null;
}

export interface InstagramMediaInsightItem {
  id: string;
  caption: string | null;
  mediaType: string;
  mediaUrl: string | null;
  thumbnailUrl: string | null;
  permalink: string | null;
  timestamp: string | null;
  likeCount: number | null;
  commentsCount: number | null;
  views: number | null;
  reach: number | null;
  saved: number | null;
  shares: number | null;
  totalInteractions: number | null;
  insightsUnavailableReason?: string | null;
}

export function parseMetaApiError(error: unknown): ParsedMetaApiError {
  if (error instanceof Error && 'metaParsed' in error && (error as { metaParsed?: ParsedMetaApiError }).metaParsed) {
    return (error as { metaParsed: ParsedMetaApiError }).metaParsed;
  }

  const errObj = error as {
    status?: number;
    statusCode?: number;
    code?: number;
    error_subcode?: number;
    type?: string;
    message?: string;
    response?: {
      status?: number;
      data?: {
        error?: {
          message?: string;
          type?: string;
          code?: number;
          error_subcode?: number;
        };
      };
    };
  };

  const nested = errObj?.response?.data?.error;
  const statusCode = Number(errObj?.response?.status ?? errObj?.status ?? errObj?.statusCode ?? 502);
  const metaCode = nested?.code ?? (typeof errObj?.code === 'number' ? errObj.code : undefined);
  const metaSubcode = nested?.error_subcode ?? errObj?.error_subcode;
  const metaType = nested?.type ?? errObj?.type;
  const rawMessage = nested?.message ?? errObj?.message ?? 'Meta Instagram Graph API request failed';
  const lower = rawMessage.toLowerCase();

  // Meta Graph API error codes:
  // 190: Invalid/expired/revoked OAuth access token (subcodes 463 = expired, 460/458/467 = revoked/password changed)
  // 4, 17, 32, 613, 80001: Rate limiting / call count limits
  // 10, 200-299: Missing/revoked permissions
  const isTokenExpired =
    metaCode === 190 && (metaSubcode === 463 || lower.includes('expired'));
  const isAuthRevoked =
    !isTokenExpired &&
    (metaCode === 190 ||
      statusCode === 401 ||
      lower.includes('invalid oauth') ||
      lower.includes('session has been invalidated') ||
      lower.includes('revoked'));
  const isRateLimited =
    statusCode === 429 ||
    metaCode === 4 ||
    metaCode === 17 ||
    metaCode === 32 ||
    metaCode === 613 ||
    metaCode === 80001 ||
    lower.includes('rate limit') ||
    lower.includes('request limit reached');
  const isPermissionDenied =
    !isTokenExpired &&
    !isAuthRevoked &&
    !isRateLimited &&
    (statusCode === 403 ||
      metaCode === 10 ||
      (typeof metaCode === 'number' && metaCode >= 200 && metaCode < 300) ||
      lower.includes('permission') ||
      lower.includes('requires instagram_'));
  const isTransient =
    isRateLimited || statusCode >= 500 || metaCode === 1 || metaCode === 2 || lower.includes('temporarily unavailable');

  let category: InstagramErrorCategory = 'UNKNOWN';
  if (isTokenExpired) category = 'TOKEN_EXPIRED';
  else if (isAuthRevoked) category = 'AUTH_REVOKED';
  else if (isRateLimited) category = 'RATE_LIMITED';
  else if (isPermissionDenied) category = 'PERMISSION_DENIED';
  else if (statusCode === 404) category = 'NOT_FOUND';
  else if (statusCode === 400) category = 'BAD_REQUEST';
  else if (isTransient) category = 'TRANSIENT_UPSTREAM';

  return {
    statusCode,
    metaCode,
    metaSubcode,
    metaType,
    message: rawMessage,
    category,
    isAuthError: isTokenExpired || isAuthRevoked,
    isRateLimited,
    isPermissionDenied,
    isTransient,
  };
}
