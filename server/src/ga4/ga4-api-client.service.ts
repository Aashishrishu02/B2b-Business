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
  GOOGLE_ANALYTICS_READONLY_SCOPE,
  GoogleOAuthService,
} from '../google/google-oauth.service.js';

const GA4_ADMIN_BASE = 'https://analyticsadmin.googleapis.com/v1beta';
const GA4_DATA_BASE = 'https://analyticsdata.googleapis.com/v1beta';
const REQUEST_TIMEOUT_MS = 15_000;
const MAX_RETRY_ATTEMPTS = 3;

export interface Ga4RawRow {
  dimensionValues?: Array<{ value?: string }>;
  metricValues?: Array<{ value?: string }>;
}

export interface Ga4RawReportResponse {
  rows?: Ga4RawRow[];
  totals?: Ga4RawRow[];
  rowCount?: number;
  metadata?: {
    currencyCode?: string;
    timeZone?: string;
    dataLossFromOtherRow?: boolean;
    subjectToThresholding?: boolean;
  };
}

export interface Ga4AccountSummaryApi {
  name?: string;
  account?: string;
  displayName?: string;
  propertySummaries?: Array<{
    property?: string;
    displayName?: string;
    propertyType?: string;
    parent?: string;
  }>;
}

export interface Ga4PropertyMetadataApi {
  name?: string;
  displayName?: string;
  propertyType?: string;
  timeZone?: string;
  currencyCode?: string;
  industryCategory?: string;
  parent?: string;
}

@Injectable()
export class Ga4ApiClientService {
  private readonly logger = new Logger(Ga4ApiClientService.name);

  constructor(private readonly oauthService: GoogleOAuthService) {}

  async listAccountSummaries(
    organizationId: string,
    connectionId: string,
  ): Promise<Ga4AccountSummaryApi[]> {
    const out: Ga4AccountSummaryApi[] = [];
    let pageToken: string | undefined;

    for (let page = 0; page < 10; page++) {
      const qs = new URLSearchParams({ pageSize: '200' });
      if (pageToken) qs.set('pageToken', pageToken);
      const data = await this.requestJson<{
        accountSummaries?: Ga4AccountSummaryApi[];
        nextPageToken?: string;
      }>(organizationId, connectionId, {
        url: `${GA4_ADMIN_BASE}/accountSummaries?${qs.toString()}`,
        method: 'GET',
      });
      if (Array.isArray(data.accountSummaries)) {
        out.push(...data.accountSummaries);
      }
      if (!data.nextPageToken) break;
      pageToken = data.nextPageToken;
    }

    return out;
  }

  async getPropertyMetadata(
    organizationId: string,
    connectionId: string,
    propertyId: string,
  ): Promise<Ga4PropertyMetadataApi> {
    const cleanId = propertyId.replace(/^properties\//, '');
    return this.requestJson<Ga4PropertyMetadataApi>(organizationId, connectionId, {
      url: `${GA4_ADMIN_BASE}/properties/${encodeURIComponent(cleanId)}`,
      method: 'GET',
    });
  }

  async runReport(
    organizationId: string,
    connectionId: string,
    propertyId: string,
    body: Record<string, unknown>,
  ): Promise<Ga4RawReportResponse> {
    const cleanId = propertyId.replace(/^properties\//, '');
    return this.requestJson<Ga4RawReportResponse>(organizationId, connectionId, {
      url: `${GA4_DATA_BASE}/properties/${encodeURIComponent(cleanId)}:runReport`,
      method: 'POST',
      body,
    });
  }

  async runRealtimeReport(
    organizationId: string,
    connectionId: string,
    propertyId: string,
    body: Record<string, unknown>,
  ): Promise<Ga4RawReportResponse> {
    const cleanId = propertyId.replace(/^properties\//, '');
    return this.requestJson<Ga4RawReportResponse>(organizationId, connectionId, {
      url: `${GA4_DATA_BASE}/properties/${encodeURIComponent(cleanId)}:runRealtimeReport`,
      method: 'POST',
      body,
    });
  }

  private async requestJson<T>(
    organizationId: string,
    connectionId: string,
    req: { url: string; method: 'GET' | 'POST'; body?: Record<string, unknown> },
  ): Promise<T> {
    const client = await this.oauthService.getAuthorizedClient(
      organizationId,
      connectionId,
      { requiredScope: GOOGLE_ANALYTICS_READONLY_SCOPE },
    );

    const tokenRes = await client.getAccessToken();
    const accessToken = tokenRes?.token;
    if (!accessToken) {
      throw new UnauthorizedException(
        'Unable to obtain valid Google Analytics OAuth access token.',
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
        let parsedMessage = rawText || response.statusText || 'Google Analytics API error';
        try {
          const parsed = JSON.parse(rawText) as { error?: { message?: string; status?: string } };
          if (parsed?.error?.message) parsedMessage = parsed.error.message;
        } catch {
          // keep rawText fallback
        }

        if (response.status === 401) {
          await this.oauthService
            .markReauthRequired(connectionId, 'Google authorization expired. Reconnect the account.')
            .catch(() => undefined);
          throw new UnauthorizedException({
            message: 'Google OAuth session expired or was revoked. Please reconnect.',
            code: 'REAUTH_REQUIRED',
          });
        }

        if (response.status === 403) {
          const lower = parsedMessage.toLowerCase();
          if (lower.includes('insufficient authentication scopes') || lower.includes('scope')) {
            throw new ForbiddenException({
              message:
                'This Google connection lacks Google Analytics read access (analytics.readonly). Authorize GA4 permissions cleanly without affecting GBP.',
              code: 'GA4_SCOPE_MISSING',
            });
          }
          if (lower.includes('has not been used') || lower.includes('disabled')) {
            throw new ServiceUnavailableException({
              message:
                'Google Analytics Data/Admin API is not enabled in the configured Google Cloud project.',
              code: 'GA4_API_DISABLED',
            });
          }
          throw new ForbiddenException({
            message: 'Google Analytics access denied. Check the selected property and access.',
            code: 'GA4_PERMISSION_DENIED',
          });
        }

        const isTransient =
          response.status === 429 ||
          response.status === 500 ||
          response.status === 502 ||
          response.status === 503 ||
          response.status === 504;

        if (isTransient && attempt < MAX_RETRY_ATTEMPTS) {
          const retryAfterRaw = Number(response.headers.get('retry-after') ?? '');
          const retryAfterMs =
            Number.isFinite(retryAfterRaw) && retryAfterRaw > 0
              ? Math.min(15_000, retryAfterRaw * 1000)
              : Math.min(10_000, 600 * Math.pow(2, attempt - 1)) +
                Math.floor(Math.random() * 250);
          this.logger.warn(
            `Transient GA4 API error [${response.status}] on attempt ${attempt}/${MAX_RETRY_ATTEMPTS}; retrying in ${retryAfterMs}ms`,
          );
          await new Promise((r) => setTimeout(r, retryAfterMs));
          continue;
        }

        if (response.status === 429) {
          throw new HttpException(
            {
              message: 'Google Analytics API quota limit reached. Please retry shortly.',
              code: 'GA4_QUOTA_EXCEEDED',
            },
            HttpStatus.TOO_MANY_REQUESTS,
          );
        }

        throw new BadGatewayException('Google Analytics API error. Check the selected property and access.');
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
      'Failed to contact Google Analytics API. Please try again.',
    );
  }
}
