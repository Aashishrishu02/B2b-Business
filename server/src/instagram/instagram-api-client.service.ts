import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  META_OPTIONAL_SCOPES,
  META_REQUIRED_SCOPES,
  parseMetaApiError,
  type DiscoveredInstagramAccount,
  type InstagramConfigurationStatus,
  type InstagramInsightPoint,
  type InstagramMediaInsightItem,
  type InstagramProfileResponse,
} from './instagram.types.js';

export interface MetaTokenExchangeResult {
  accessToken: string;
  tokenType?: string;
  expiresIn?: number;
}

export interface MetaUserProfile {
  id: string;
  name?: string;
  email?: string;
}

export interface MetaPageDiscoveryResult {
  accounts: DiscoveredInstagramAccount[];
  pagesWithoutInstagramCount: number;
  totalPagesInspected: number;
}

export interface MetaAccountInsightsResult {
  totals: {
    reach: number | null;
    views: number | null;
    accountsEngaged: number | null;
    totalInteractions: number | null;
    followerCountDelta: number | null;
  };
  series: InstagramInsightPoint[];
  warnings: string[];
}

export interface MetaGraphErrorResponse {
  error?: {
    message?: string;
    type?: string;
    code?: number;
    error_subcode?: number;
  };
}

@Injectable()
export class InstagramApiClientService {
  constructor(private readonly configService: ConfigService) {}

  getGraphVersion(): string {
    const raw =
      this.configService.get<string>('meta.graphApiVersion') ??
      process.env.META_GRAPH_API_VERSION ??
      'v22.0';
    return /^v\d+\.\d+$/.test(raw.trim()) ? raw.trim() : 'v22.0';
  }

  private getAppId(): string {
    return (
      this.configService.get<string>('meta.appId') ??
      process.env.META_APP_ID ??
      ''
    ).trim();
  }

  private getAppSecret(): string {
    return (
      this.configService.get<string>('meta.appSecret') ??
      process.env.META_APP_SECRET ??
      ''
    ).trim();
  }

  getRedirectUri(): string {
    const explicit = (
      this.configService.get<string>('meta.redirectUri') ??
      process.env.META_REDIRECT_URI ??
      ''
    ).trim();
    if (explicit) return explicit;
    const port = this.configService.get<number>('port') ?? 3000;
    return `http://localhost:${port}/api/v1/instagram/callback`;
  }

  getConfigurationStatus(): InstagramConfigurationStatus {
    const isPlaceholder = (val: string) =>
      !val || /your-|replace-with|example/i.test(val);
    const appId = this.getAppId();
    const appSecret = this.getAppSecret();
    const explicitRedirect = (
      this.configService.get<string>('meta.redirectUri') ??
      process.env.META_REDIRECT_URI ??
      ''
    ).trim();
    const missingEnvVars: string[] = [];
    if (isPlaceholder(appId)) missingEnvVars.push('META_APP_ID');
    if (isPlaceholder(appSecret)) missingEnvVars.push('META_APP_SECRET');

    return {
      configured: missingEnvVars.length === 0,
      graphApiVersion: this.getGraphVersion(),
      requiredScopes: META_REQUIRED_SCOPES,
      optionalScopes: META_OPTIONAL_SCOPES,
      redirectUriConfigured: Boolean(explicitRedirect && !isPlaceholder(explicitRedirect)),
      missingEnvVars,
      supportedAccountTypes: ['BUSINESS', 'CREATOR'],
      unsupportedNotice:
        'Only Instagram Professional accounts (Business or Creator) linked to a Facebook Page are supported by the Meta Instagram Graph API. Personal Instagram accounts and live publishing are not supported.',
    };
  }

  ensureConfigured(): void {
    const status = this.getConfigurationStatus();
    if (!status.configured) {
      throw new ServiceUnavailableException(
        `Meta Instagram integration is not configured. Missing environment variables: ${status.missingEnvVars.join(', ')}.`,
      );
    }
  }

  buildAuthorizationUrl(state: string): string {
    this.ensureConfigured();
    const version = this.getGraphVersion();
    const params = new URLSearchParams({
      client_id: this.getAppId(),
      redirect_uri: this.getRedirectUri(),
      state,
      scope: META_REQUIRED_SCOPES.join(','),
      response_type: 'code',
      auth_type: 'rerequest',
    });
    return `https://www.facebook.com/${version}/dialog/oauth?${params.toString()}`;
  }

  private async requestJson<T>(url: string, init?: RequestInit): Promise<T> {
    const resp = await fetch(url, {
      ...init,
      signal: AbortSignal.timeout(20_000),
    });
    const text = await resp.text();
    let json: unknown;
    try {
      json = text ? JSON.parse(text) : {};
    } catch {
      json = { error: { message: text.slice(0, 200) || `HTTP ${resp.status}` } };
    }
    if (!resp.ok) {
      const errObj = new Error(
        (json as MetaGraphErrorResponse)?.error?.message || `Meta Graph API error (HTTP ${resp.status})`,
      );
      const parsed = parseMetaApiError({
        status: resp.status,
        response: { status: resp.status, data: json as MetaGraphErrorResponse },
      });
      Object.defineProperty(errObj, 'metaParsed', { value: parsed, enumerable: false });
      throw errObj;
    }
    return json as T;
  }

  async exchangeCodeForShortLivedToken(code: string): Promise<MetaTokenExchangeResult> {
    this.ensureConfigured();
    const version = this.getGraphVersion();
    const params = new URLSearchParams({
      client_id: this.getAppId(),
      client_secret: this.getAppSecret(),
      redirect_uri: this.getRedirectUri(),
      code,
    });
    const data = await this.requestJson<{
      access_token: string;
      token_type?: string;
      expires_in?: number;
    }>(`https://graph.facebook.com/${version}/oauth/access_token?${params.toString()}`);
    return {
      accessToken: data.access_token,
      tokenType: data.token_type,
      expiresIn: data.expires_in,
    };
  }

  async exchangeForLongLivedToken(token: string): Promise<MetaTokenExchangeResult> {
    this.ensureConfigured();
    const version = this.getGraphVersion();
    const params = new URLSearchParams({
      grant_type: 'fb_exchange_token',
      client_id: this.getAppId(),
      client_secret: this.getAppSecret(),
      fb_exchange_token: token,
    });
    const data = await this.requestJson<{
      access_token: string;
      token_type?: string;
      expires_in?: number;
    }>(`https://graph.facebook.com/${version}/oauth/access_token?${params.toString()}`);
    return {
      accessToken: data.access_token,
      tokenType: data.token_type,
      expiresIn: data.expires_in,
    };
  }

  async getMe(accessToken: string): Promise<MetaUserProfile> {
    const version = this.getGraphVersion();
    const params = new URLSearchParams({
      fields: 'id,name,email',
      access_token: accessToken,
    });
    return this.requestJson<MetaUserProfile>(
      `https://graph.facebook.com/${version}/me?${params.toString()}`,
    );
  }

  async getGrantedPermissions(accessToken: string): Promise<string[]> {
    const version = this.getGraphVersion();
    const params = new URLSearchParams({ access_token: accessToken });
    const data = await this.requestJson<{
      data?: Array<{ permission: string; status: string }>;
    }>(`https://graph.facebook.com/${version}/me/permissions?${params.toString()}`);
    return (data.data ?? [])
      .filter((p) => p.status === 'granted')
      .map((p) => p.permission);
  }

  async discoverProfessionalAccounts(accessToken: string): Promise<MetaPageDiscoveryResult> {
    const version = this.getGraphVersion();
    const fields =
      'id,name,access_token,instagram_business_account{id,username,name,profile_picture_url,biography,website,followers_count,follows_count,media_count}';
    const params = new URLSearchParams({
      fields,
      limit: '100',
      access_token: accessToken,
    });
    const data = await this.requestJson<{
      data?: Array<{
        id: string;
        name?: string;
        access_token?: string;
        instagram_business_account?: InstagramProfileResponse;
      }>;
    }>(`https://graph.facebook.com/${version}/me/accounts?${params.toString()}`);

    const pages = data.data ?? [];
    const accounts: DiscoveredInstagramAccount[] = [];
    let pagesWithoutInstagramCount = 0;

    for (const page of pages) {
      const ig = page.instagram_business_account;
      if (!ig?.id) {
        pagesWithoutInstagramCount += 1;
        continue;
      }
      accounts.push({
        igUserId: ig.id,
        facebookPageId: page.id,
        facebookPageName: page.name || page.id,
        pageAccessToken: page.access_token,
        username: ig.username || ig.id,
        name: ig.name ?? null,
        accountType: 'BUSINESS',
        profilePictureUrl: ig.profile_picture_url ?? null,
        biography: ig.biography ?? null,
        website: ig.website ?? null,
        followersCount: typeof ig.followers_count === 'number' ? ig.followers_count : null,
        followsCount: typeof ig.follows_count === 'number' ? ig.follows_count : null,
        mediaCount: typeof ig.media_count === 'number' ? ig.media_count : null,
      });
    }

    return {
      accounts,
      pagesWithoutInstagramCount,
      totalPagesInspected: pages.length,
    };
  }

  async getProfile(igUserId: string, accessToken: string): Promise<InstagramProfileResponse> {
    const version = this.getGraphVersion();
    const params = new URLSearchParams({
      fields: 'id,username,name,profile_picture_url,biography,website,followers_count,follows_count,media_count',
      access_token: accessToken,
    });
    return this.requestJson<InstagramProfileResponse>(
      `https://graph.facebook.com/${version}/${encodeURIComponent(igUserId)}?${params.toString()}`,
    );
  }

  async getAccountInsights(
    igUserId: string,
    accessToken: string,
    sinceUnix: number,
    untilUnix: number,
  ): Promise<MetaAccountInsightsResult> {
    const version = this.getGraphVersion();
    const warnings: string[] = [];
    const totals: MetaAccountInsightsResult['totals'] = {
      reach: null,
      views: null,
      accountsEngaged: null,
      totalInteractions: null,
      followerCountDelta: null,
    };

    // Total value metrics (Graph API v22.0+ — avoids deprecated impressions/plays)
    try {
      const totalParams = new URLSearchParams({
        metric: 'reach,views,accounts_engaged,total_interactions',
        period: 'day',
        metric_type: 'total_value',
        since: String(sinceUnix),
        until: String(untilUnix),
        access_token: accessToken,
      });
      const res = await this.requestJson<{
        data?: Array<{
          name: string;
          total_value?: { value?: number };
        }>;
      }>(`https://graph.facebook.com/${version}/${encodeURIComponent(igUserId)}/insights?${totalParams.toString()}`);
      for (const metric of res.data ?? []) {
        const val = typeof metric.total_value?.value === 'number' ? metric.total_value.value : null;
        if (metric.name === 'reach') totals.reach = val;
        else if (metric.name === 'views') totals.views = val;
        else if (metric.name === 'accounts_engaged') totals.accountsEngaged = val;
        else if (metric.name === 'total_interactions') totals.totalInteractions = val;
      }
    } catch (err) {
      const parsed = parseMetaApiError(err);
      if (parsed.isAuthError || parsed.isRateLimited) throw err;
      warnings.push(`Account total insights unavailable: ${parsed.message}`);
    }

    // Time series metrics (follower_count, reach) — gracefully handle <100 follower threshold
    const byDate = new Map<string, InstagramInsightPoint>();
    const ensureDate = (date: string): InstagramInsightPoint => {
      let pt = byDate.get(date);
      if (!pt) {
        pt = { date, reach: null, views: null, accountsEngaged: null, totalInteractions: null, followerCountDelta: null };
        byDate.set(date, pt);
      }
      return pt;
    };

    try {
      const seriesParams = new URLSearchParams({
        metric: 'reach,follower_count',
        period: 'day',
        since: String(sinceUnix),
        until: String(untilUnix),
        access_token: accessToken,
      });
      const res = await this.requestJson<{
        data?: Array<{
          name: string;
          values?: Array<{ end_time?: string; value?: number }>;
        }>;
      }>(`https://graph.facebook.com/${version}/${encodeURIComponent(igUserId)}/insights?${seriesParams.toString()}`);
      let followerDeltaTotal = 0;
      let sawFollower = false;
      for (const metric of res.data ?? []) {
        for (const v of metric.values ?? []) {
          const date = typeof v.end_time === 'string' ? v.end_time.slice(0, 10) : '';
          if (!date) continue;
          const pt = ensureDate(date);
          const num = typeof v.value === 'number' ? v.value : null;
          if (metric.name === 'reach') pt.reach = num;
          else if (metric.name === 'follower_count') {
            pt.followerCountDelta = num;
            if (num !== null) {
              followerDeltaTotal += num;
              sawFollower = true;
            }
          }
        }
      }
      if (sawFollower) totals.followerCountDelta = followerDeltaTotal;
    } catch (err) {
      const parsed = parseMetaApiError(err);
      if (parsed.isAuthError || parsed.isRateLimited) throw err;
      warnings.push(
        `Daily follower/reach series unavailable (Meta requires 100+ followers for demographic and follower_count insights): ${parsed.message}`,
      );
    }

    const series = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
    return { totals, series, warnings };
  }

  async getRecentMediaWithInsights(
    igUserId: string,
    accessToken: string,
    limit = 12,
  ): Promise<InstagramMediaInsightItem[]> {
    const version = this.getGraphVersion();
    const params = new URLSearchParams({
      fields: 'id,caption,media_type,media_url,thumbnail_url,permalink,timestamp,like_count,comments_count',
      limit: String(Math.min(25, Math.max(1, limit))),
      access_token: accessToken,
    });
    const list = await this.requestJson<{
      data?: Array<{
        id: string;
        caption?: string;
        media_type?: string;
        media_url?: string;
        thumbnail_url?: string;
        permalink?: string;
        timestamp?: string;
        like_count?: number;
        comments_count?: number;
      }>;
    }>(`https://graph.facebook.com/${version}/${encodeURIComponent(igUserId)}/media?${params.toString()}`);

    const items = list.data ?? [];
    const results: InstagramMediaInsightItem[] = [];

    for (const m of items) {
      const baseItem: InstagramMediaInsightItem = {
        id: m.id,
        caption: m.caption ?? null,
        mediaType: m.media_type ?? 'IMAGE',
        mediaUrl: m.media_url ?? null,
        thumbnailUrl: m.thumbnail_url ?? m.media_url ?? null,
        permalink: m.permalink ?? null,
        timestamp: m.timestamp ?? null,
        likeCount: typeof m.like_count === 'number' ? m.like_count : null,
        commentsCount: typeof m.comments_count === 'number' ? m.comments_count : null,
        views: null,
        reach: null,
        saved: null,
        shares: null,
        totalInteractions: null,
        insightsUnavailableReason: null,
      };

      try {
        const insightParams = new URLSearchParams({
          metric: 'views,reach,saved,shares,total_interactions',
          access_token: accessToken,
        });
        const insightRes = await this.requestJson<{
          data?: Array<{
            name: string;
            values?: Array<{ value?: number }>;
          }>;
        }>(`https://graph.facebook.com/${version}/${encodeURIComponent(m.id)}/insights?${insightParams.toString()}`);
        for (const metric of insightRes.data ?? []) {
          const val = typeof metric.values?.[0]?.value === 'number' ? metric.values[0].value : null;
          if (metric.name === 'views') baseItem.views = val;
          else if (metric.name === 'reach') baseItem.reach = val;
          else if (metric.name === 'saved') baseItem.saved = val;
          else if (metric.name === 'shares') baseItem.shares = val;
          else if (metric.name === 'total_interactions') baseItem.totalInteractions = val;
        }
      } catch (err) {
        const parsed = parseMetaApiError(err);
        if (parsed.isAuthError || parsed.isRateLimited) throw err;
        baseItem.insightsUnavailableReason = parsed.message;
      }

      results.push(baseItem);
    }

    return results;
  }
}
