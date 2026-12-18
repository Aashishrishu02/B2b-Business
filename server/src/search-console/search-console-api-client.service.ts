import {
  BadGatewayException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import {
  GOOGLE_SEARCH_CONSOLE_READONLY_SCOPE,
  GoogleOAuthService,
} from '../google/google-oauth.service.js';

const GSC_WEBMASTERS_BASE = 'https://www.googleapis.com/webmasters/v3';
const REQUEST_TIMEOUT_MS = 15_000;
const MAX_RETRY_ATTEMPTS = 3;

export interface GscSiteApiEntry {
  siteUrl?: string;
  permissionLevel?: string;
}

export interface GscSearchAnalyticsRow {
  keys?: string[];
  clicks?: number;
  impressions?: number;
  ctr?: number;
  position?: number;
}

export interface GscSearchAnalyticsResponse {
  rows?: GscSearchAnalyticsRow[];
  responseAggregationType?: string;
}

@Injectable()
export class SearchConsoleApiClientService {
  private readonly logger = new Logger(SearchConsoleApiClientService.name);

  constructor(private readonly oauthService: GoogleOAuthService) {}

  async listSites(
    organizationId: string,
    connectionId: string,
  ): Promise<GscSiteApiEntry[]> {
    const res = await this.requestJson<{ siteEntry?: GscSiteApiEntry[] }>(
      organizationId,
      connectionId,
      {
        url: `${GSC_WEBMASTERS_BASE}/sites`,
        method: 'GET',
      },
    );
    return Array.isArray(res.siteEntry) ? res.siteEntry : [];
  }

  async querySearchAnalytics(
    organizationId: string,
    connectionId: string,
    siteUrl: string,
    body: Record<string, unknown>,
  ): Promise<GscSearchAnalyticsResponse> {
    return this.requestJson<GscSearchAnalyticsResponse>(
      organizationId,
      connectionId,
      {
        url: `${GSC_WEBMASTERS_BASE}/sites/${encodeURIComponent(siteUrl)}/searchAnalytics/query`,
        method: 'POST',
        body,
      },
    );
  }

  private async requestJson<T>(
    organizationId: string,
    connectionId: string,
    req: { url: string; method: 'GET' | 'POST'; body?: Record<string, unknown> },
  ): Promise<T> {
    const client = await this.oauthService.getAuthorizedClient(
      organizationId,
      connectionId,
      { requiredScope: GOOGLE_SEARCH_CONSOLE_READONLY_SCOPE },
    );

    const tokenRes = await client.getAccessToken();
    const accessToken = tokenRes?.token;
    if (!accessToken) {
      throw new UnauthorizedException(
        'Unable to obtain valid Google Search Console OAuth access token.',
      );
    }

    for (let attempt = 1; attempt <= MAX_RETRY_ATTEMPTS; attempt++) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

      try {
        const response = await fetch(req.url, {
          method: req.method,
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          ...(req.body ? { body: JSON.stringify(req.body) } : {}),
          signal: controller.signal,
        });
        clearTimeout(timeout);

        if (response.ok) {
          return (await response.json()) as T;
        }

        const rawText = await response.text().catch(() => '');
        let parsedMessage =
          rawText || response.statusText || 'Google Search Console API error';
        try {
          const parsed = JSON.parse(rawText) as {
            error?: { message?: string; status?: string };
          };
          if (parsed?.error?.message) parsedMessage = parsed.error.message;
        } catch {
          // preserve rawText fallback
        }

        if (response.status === 401) {
          await this.oauthService
            .markReauthRequired(connectionId, 'Google authorization expired. Reconnect the account.')
            .catch(() => undefined);
          throw new UnauthorizedException({
            message:
              'Google OAuth session expired or was revoked. Please reconnect.',
            code: 'REAUTH_REQUIRED',
          });
        }

        if (response.status === 403) {
          const lower = parsedMessage.toLowerCase();
          if (
            lower.includes('insufficient authentication scopes') ||
            lower.includes('scope')
          ) {
            throw new ForbiddenException({
              message:
                'This Google connection lacks Search Console read access (webmasters.readonly). Authorize Search Console permissions cleanly without affecting GBP or GA4.',
              code: 'GSC_SCOPE_MISSING',
            });
          }
          if (
            lower.includes('has not been used') ||
            lower.includes('disabled')
          ) {
            throw new ServiceUnavailableException({
              message:
                'Google Search Console API is not enabled in the configured Google Cloud project.',
              code: 'GSC_API_DISABLED',
            });
          }
          throw new ForbiddenException({
            message: 'Google Search Console access denied. Check the selected property and access.',
            code: 'GSC_SITE_PERMISSION_DENIED',
          });
        }

        const isTransient =
          response.status === 429 ||
          response.status === 500 ||
          response.status === 502 ||
          response.status === 503 ||
          response.status === 504;

        if (isTransient && attempt < MAX_RETRY_ATTEMPTS) {
          const retryAfterRaw = Number(
            response.headers.get('retry-after') ?? '',
          );
          const retryAfterMs =
            Number.isFinite(retryAfterRaw) && retryAfterRaw > 0
              ? Math.min(15_000, retryAfterRaw * 1000)
              : Math.min(10_000, 600 * Math.pow(2, attempt - 1)) +
                Math.floor(Math.random() * 250);
          this.logger.warn(
            `Transient Search Console API error [${response.status}] on attempt ${attempt}/${MAX_RETRY_ATTEMPTS}; retrying in ${retryAfterMs}ms`,
          );
          await new Promise((r) => setTimeout(r, retryAfterMs));
          continue;
        }

        if (response.status === 429) {
          throw new HttpException(
            {
              message:
                'Google Search Console API quota limit reached. Please retry shortly.',
              code: 'GSC_QUOTA_EXCEEDED',
            },
            HttpStatus.TOO_MANY_REQUESTS,
          );
        }

        throw new BadGatewayException(
          'Google Search Console API error. Check the selected property and access.',
        );
      } catch (err) {
        clearTimeout(timeout);
        if (err instanceof HttpException) throw err;
        if (attempt < MAX_RETRY_ATTEMPTS) {
          const backoffMs = 500 * attempt + Math.floor(Math.random() * 200);
          await new Promise((r) => setTimeout(r, backoffMs));
          continue;
        }
      }
    }

    throw new BadGatewayException(
      'Failed to contact Google Search Console API. Please try again.',
    );
  }
}
