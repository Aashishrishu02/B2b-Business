import { Injectable, Logger } from '@nestjs/common';
import {
  google,
  type Auth,
  type mybusinessaccountmanagement_v1,
  type mybusinessbusinessinformation_v1,
} from 'googleapis';
import { parseGoogleApiError } from './gbp-error.util.js';

export const LOCATION_READ_MASK = [
  'name',
  'title',
  'storeCode',
  'languageCode',
  'phoneNumbers',
  'categories',
  'storefrontAddress',
  'websiteUri',
  'regularHours',
  'specialHours',
  'openInfo',
  'profile',
  'metadata',
  'latlng',
  'serviceArea',
  'labels',
].join(',');

export interface GoogleV4Review {
  name?: string;
  reviewId?: string;
  reviewer?: {
    profilePhotoUrl?: string;
    displayName?: string;
    isAnonymous?: boolean;
  };
  starRating?: string;
  comment?: string;
  createTime?: string;
  updateTime?: string;
  reviewReply?: {
    comment?: string;
    updateTime?: string;
  };
}

export interface GoogleV4ReviewsResponse {
  reviews?: GoogleV4Review[];
  averageRating?: number;
  totalReviewCount?: number;
  nextPageToken?: string;
}

export interface GoogleV4MediaItem {
  name?: string;
  mediaFormat?: string;
  locationAssociation?: {
    category?: string;
  };
  googleUrl?: string;
  thumbnailUrl?: string;
  description?: string;
  createTime?: string;
  dimensions?: {
    widthPixels?: number;
    heightPixels?: number;
  };
}

export interface GoogleV4LocalPost {
  name?: string;
  languageCode?: string;
  summary?: string;
  callToAction?: Record<string, unknown>;
  media?: unknown[];
  createTime?: string;
  updateTime?: string;
  state?: string;
  topicType?: string;
  searchUrl?: string;
}

@Injectable()
export class GbpApiClientService {
  private readonly logger = new Logger(GbpApiClientService.name);
  private readonly maxConcurrentRequests = 2;
  private readonly minRequestIntervalMs = 120;
  private activeRequests = 0;
  private lastRequestStartAt = 0;
  private readonly waitQueue: Array<() => void> = [];

  protected async sleep(ms: number): Promise<void> {
    if (ms <= 0) return;
    await new Promise<void>((resolve) => setTimeout(resolve, ms));
  }

  protected computeRetryDelayMs(
    attempt: number,
    retryAfterSeconds?: number,
  ): number {
    if (retryAfterSeconds && retryAfterSeconds > 0) {
      return Math.min(12_000, Math.max(500, retryAfterSeconds * 1000)) + Math.floor(Math.random() * 250);
    }
    const base = Math.min(8_000, 1_000 * Math.pow(2, Math.max(0, attempt - 1)));
    const jitter = Math.floor(Math.random() * 400);
    return base + jitter;
  }

  private async withQuotaSlot<T>(operation: () => Promise<T>): Promise<T> {
    if (this.activeRequests >= this.maxConcurrentRequests) {
      await new Promise<void>((resolve) => {
        this.waitQueue.push(resolve);
      });
    }
    this.activeRequests += 1;
    try {
      const elapsed = Date.now() - this.lastRequestStartAt;
      if (this.lastRequestStartAt > 0 && elapsed < this.minRequestIntervalMs) {
        await this.sleep(this.minRequestIntervalMs - elapsed);
      }
      this.lastRequestStartAt = Date.now();
      return await operation();
    } finally {
      this.activeRequests = Math.max(0, this.activeRequests - 1);
      const next = this.waitQueue.shift();
      if (next) next();
    }
  }

  async requestWithRetry<T>(
    label: string,
    operation: () => Promise<T>,
    maxAttempts = 3,
  ): Promise<T> {
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        return await this.withQuotaSlot(operation);
      } catch (error) {
        const parsed = parseGoogleApiError(error);
        const canRetry =
          attempt < maxAttempts &&
          !parsed.isAuthRevoked &&
          !parsed.isQuotaZeroOrDisabled &&
          (parsed.isRateLimited || parsed.isTransient) &&
          !(parsed.retryAfterSeconds && parsed.retryAfterSeconds > 12);

        if (!canRetry) {
          throw error;
        }

        const delayMs = this.computeRetryDelayMs(attempt, parsed.retryAfterSeconds);
        this.logger.warn(
          `Transient GBP API error on ${label} (${parsed.category}, status=${parsed.statusCode}, attempt=${attempt}/${maxAttempts}); retrying in ${delayMs}ms`,
        );
        await this.sleep(delayMs);
      }
    }
    throw new Error(`GBP requestWithRetry exhausted for ${label}`);
  }

  async listAccounts(auth: Auth.OAuth2Client) {
    const api = google.mybusinessaccountmanagement({ version: 'v1', auth });
    const accounts: mybusinessaccountmanagement_v1.Schema$Account[] = [];

    let pageToken: string | undefined;
    const seenPageTokens = new Set<string>();
    do {
      if (pageToken) {
        if (seenPageTokens.has(pageToken)) {
          throw new Error('Repeated Google listAccounts pagination token');
        }
        seenPageTokens.add(pageToken);
      }
      const response = await this.requestWithRetry('accounts.list', () =>
        api.accounts.list({
          pageSize: 20,
          pageToken,
        }),
      );
      if (
        response.data.accounts !== undefined &&
        !Array.isArray(response.data.accounts)
      ) {
        throw new Error('Invalid Google accounts collection');
      }
      if (
        response.data.nextPageToken !== undefined &&
        (typeof response.data.nextPageToken !== 'string' ||
          !response.data.nextPageToken)
      ) {
        throw new Error('Invalid Google accounts pagination token');
      }
      if (response.data.accounts) {
        accounts.push(...response.data.accounts);
      }
      pageToken = response.data.nextPageToken ?? undefined;
    } while (pageToken);

    return accounts;
  }

  async listLocations(auth: Auth.OAuth2Client, accountResourceName: string) {
    const api = google.mybusinessbusinessinformation({ version: 'v1', auth });
    const locations: mybusinessbusinessinformation_v1.Schema$Location[] = [];

    let pageToken: string | undefined;
    const seenPageTokens = new Set<string>();
    do {
      if (pageToken) {
        if (seenPageTokens.has(pageToken)) {
          throw new Error('Repeated Google listLocations pagination token');
        }
        seenPageTokens.add(pageToken);
      }
      const response = await this.requestWithRetry('locations.list', () =>
        api.accounts.locations.list({
          parent: accountResourceName,
          readMask: LOCATION_READ_MASK,
          pageSize: 100,
          pageToken,
        }),
      );
      if (
        response.data.locations !== undefined &&
        !Array.isArray(response.data.locations)
      ) {
        throw new Error('Invalid Google locations collection');
      }
      if (
        response.data.nextPageToken !== undefined &&
        (typeof response.data.nextPageToken !== 'string' ||
          !response.data.nextPageToken)
      ) {
        throw new Error('Invalid Google locations pagination token');
      }
      if (response.data.locations) {
        locations.push(...response.data.locations);
      }
      pageToken = response.data.nextPageToken ?? undefined;
    } while (pageToken);

    return locations;
  }

  async getLocation(auth: Auth.OAuth2Client, locationResourceName: string) {
    const api = google.mybusinessbusinessinformation({ version: 'v1', auth });
    const response = await this.requestWithRetry('locations.get', () =>
      api.locations.get({
        name: locationResourceName,
        readMask: LOCATION_READ_MASK,
      }),
    );
    return response.data;
  }

  async getLocationAttributes(
    auth: Auth.OAuth2Client,
    locationResourceName: string,
  ) {
    const api = google.mybusinessbusinessinformation({ version: 'v1', auth });
    const response = await this.requestWithRetry('locations.getAttributes', () =>
      api.locations.getAttributes({
        name: `${locationResourceName}/attributes`,
      }),
    );
    return response.data;
  }

  async listReviews(
    auth: Auth.OAuth2Client,
    accountResourceName: string,
    locationId: string,
    pageToken?: string,
  ): Promise<GoogleV4ReviewsResponse> {
    const url = `https://mybusiness.googleapis.com/v4/${accountResourceName}/locations/${locationId}/reviews`;
    const response = await this.requestWithRetry('reviews.list', () =>
      auth.request<GoogleV4ReviewsResponse>({
        url,
        method: 'GET',
        params: {
          pageSize: 50,
          ...(pageToken ? { pageToken } : {}),
        },
      }),
    );
    const data: unknown = response.data;
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new Error('Invalid Google reviews.list response');
    }

    const page = data as GoogleV4ReviewsResponse;
    if (page.reviews !== undefined && !Array.isArray(page.reviews)) {
      throw new Error('Invalid Google reviews collection');
    }
    if (
      page.nextPageToken !== undefined &&
      (typeof page.nextPageToken !== 'string' || !page.nextPageToken)
    ) {
      throw new Error('Invalid Google reviews pagination token');
    }

    return page;
  }

  async getReview(
    auth: Auth.OAuth2Client,
    accountResourceName: string,
    locationId: string,
    reviewId: string,
  ): Promise<GoogleV4Review> {
    const url = `https://mybusiness.googleapis.com/v4/${accountResourceName}/locations/${locationId}/reviews/${reviewId}`;
    const response = await this.requestWithRetry('reviews.get', () =>
      auth.request<GoogleV4Review>({
        url,
        method: 'GET',
      }),
    );
    return response.data;
  }

  async replyToReview(
    auth: Auth.OAuth2Client,
    accountResourceName: string,
    locationId: string,
    reviewId: string,
    comment: string,
  ): Promise<{ comment?: string; updateTime?: string }> {
    const url = `https://mybusiness.googleapis.com/v4/${accountResourceName}/locations/${locationId}/reviews/${reviewId}/reply`;
    const response = await auth.request<{
      comment?: string;
      updateTime?: string;
    }>({
      url,
      method: 'PUT',
      data: { comment },
    });
    return response.data;
  }

  async listMedia(
    auth: Auth.OAuth2Client,
    accountResourceName: string,
    locationId: string,
  ): Promise<GoogleV4MediaItem[]> {
    const items: GoogleV4MediaItem[] = [];
    let pageToken: string | undefined;
    const seenPageTokens = new Set<string>();

    do {
      if (pageToken) {
        if (seenPageTokens.has(pageToken)) {
          throw new Error('Repeated Google listMedia pagination token');
        }
        seenPageTokens.add(pageToken);
      }
      const url = `https://mybusiness.googleapis.com/v4/${accountResourceName}/locations/${locationId}/media`;
      const response = await this.requestWithRetry('media.list', () =>
        auth.request<{
          mediaItems?: GoogleV4MediaItem[];
          nextPageToken?: string;
        }>({
          url,
          method: 'GET',
          params: {
            pageSize: 50,
            ...(pageToken ? { pageToken } : {}),
          },
        }),
      );
      if (!response.data || typeof response.data !== 'object') {
        throw new Error('Invalid Google listMedia response');
      }

      if (
        response.data.mediaItems !== undefined &&
        !Array.isArray(response.data.mediaItems)
      ) {
        throw new Error('Invalid Google mediaItems collection');
      }

      if (
        response.data.nextPageToken !== undefined &&
        typeof response.data.nextPageToken !== 'string'
      ) {
        throw new Error('Invalid Google pagination token');
      }

      if (response.data.mediaItems) {
        items.push(...response.data.mediaItems);
      }
      pageToken = response.data.nextPageToken ?? undefined;
    } while (pageToken);

    return items;
  }

  async listLocalPosts(
    auth: Auth.OAuth2Client,
    accountResourceName: string,
    locationId: string,
  ): Promise<GoogleV4LocalPost[]> {
    const posts: GoogleV4LocalPost[] = [];
    let pageToken: string | undefined;
    const seenPageTokens = new Set<string>();

    do {
      if (pageToken) {
        if (seenPageTokens.has(pageToken)) {
          throw new Error('Repeated Google listLocalPosts pagination token');
        }
        seenPageTokens.add(pageToken);
      }
      const url = `https://mybusiness.googleapis.com/v4/${accountResourceName}/locations/${locationId}/localPosts`;
      const response = await this.requestWithRetry('localPosts.list', () =>
        auth.request<{
          localPosts?: GoogleV4LocalPost[];
          nextPageToken?: string;
        }>({
          url,
          method: 'GET',
          params: {
            pageSize: 50,
            ...(pageToken ? { pageToken } : {}),
          },
        }),
      );
      if (!response.data || typeof response.data !== 'object') {
        throw new Error('Invalid Google listLocalPosts response');
      }

      if (
        response.data.localPosts !== undefined &&
        !Array.isArray(response.data.localPosts)
      ) {
        throw new Error('Invalid Google localPosts collection');
      }

      if (
        response.data.nextPageToken !== undefined &&
        typeof response.data.nextPageToken !== 'string'
      ) {
        throw new Error('Invalid Google pagination token');
      }

      if (response.data.localPosts) {
        posts.push(...response.data.localPosts);
      }
      pageToken = response.data.nextPageToken ?? undefined;
    } while (pageToken);

    return posts;
  }

  async createLocalPost(
    auth: Auth.OAuth2Client,
    accountResourceName: string,
    locationId: string,
    payload: Record<string, unknown>,
  ): Promise<GoogleV4LocalPost> {
    const url = `https://mybusiness.googleapis.com/v4/${accountResourceName}/locations/${locationId}/localPosts`;
    const response = await auth.request<GoogleV4LocalPost>({
      url,
      method: 'POST',
      data: payload,
    });
    return response.data;
  }

  async getLocalPost(
    auth: Auth.OAuth2Client,
    postResourceName: string,
  ): Promise<GoogleV4LocalPost> {
    const normalized = postResourceName.replace(/^\/+/, '');
    const url = `https://mybusiness.googleapis.com/v4/${normalized}`;
    const response = await this.requestWithRetry('localPosts.get', () =>
      auth.request<GoogleV4LocalPost>({
        url,
        method: 'GET',
      }),
    );
    return response.data;
  }

  async patchLocalPost(
    auth: Auth.OAuth2Client,
    postResourceName: string,
    updateMask: string,
    payload: Record<string, unknown>,
  ): Promise<GoogleV4LocalPost> {
    const normalized = postResourceName.replace(/^\/+/, '');
    const url = `https://mybusiness.googleapis.com/v4/${normalized}`;
    const response = await auth.request<GoogleV4LocalPost>({
      url,
      method: 'PATCH',
      params: { updateMask },
      data: payload,
    });
    return response.data;
  }

  async deleteLocalPost(
    auth: Auth.OAuth2Client,
    postResourceName: string,
  ): Promise<void> {
    const normalized = postResourceName.replace(/^\/+/, '');
    const url = `https://mybusiness.googleapis.com/v4/${normalized}`;
    await auth.request({
      url,
      method: 'DELETE',
    });
  }

  async startMediaUpload(
    auth: Auth.OAuth2Client,
    accountResourceName: string,
    locationId: string,
  ): Promise<{ resourceName?: string }> {
    const url = `https://mybusiness.googleapis.com/v4/${accountResourceName}/locations/${locationId}/media:startUpload`;
    const response = await auth.request<{ resourceName?: string }>({
      url,
      method: 'POST',
      data: {},
    });
    return response.data;
  }

  async uploadMediaBytes(
    auth: Auth.OAuth2Client,
    resourceName: string,
    buffer: Buffer,
    mimeType: string,
  ): Promise<void> {
    const normalized = resourceName.replace(/^\/+/, '');
    const url = `https://mybusiness.googleapis.com/upload/v1/media/${normalized}?upload_type=media`;
    await auth.request({
      url,
      method: 'POST',
      headers: {
        'Content-Type': mimeType,
      },
      data: buffer,
    });
  }

  async createMediaItem(
    auth: Auth.OAuth2Client,
    accountResourceName: string,
    locationId: string,
    payload: Record<string, unknown>,
  ): Promise<GoogleV4MediaItem> {
    const url = `https://mybusiness.googleapis.com/v4/${accountResourceName}/locations/${locationId}/media`;
    const response = await auth.request<GoogleV4MediaItem>({
      url,
      method: 'POST',
      data: payload,
    });
    return response.data;
  }

  async getMediaItem(
    auth: Auth.OAuth2Client,
    mediaResourceName: string,
  ): Promise<GoogleV4MediaItem> {
    const normalized = mediaResourceName.replace(/^\/+/, '');
    const url = `https://mybusiness.googleapis.com/v4/${normalized}`;
    const response = await this.requestWithRetry('media.get', () =>
      auth.request<GoogleV4MediaItem>({
        url,
        method: 'GET',
      }),
    );
    return response.data;
  }

  async deleteMediaItem(
    auth: Auth.OAuth2Client,
    mediaResourceName: string,
  ): Promise<void> {
    const normalized = mediaResourceName.replace(/^\/+/, '');
    const url = `https://mybusiness.googleapis.com/v4/${normalized}`;
    await auth.request({
      url,
      method: 'DELETE',
    });
  }

  async fetchDailyPerformanceMetrics(
    auth: Auth.OAuth2Client,
    locationResourceName: string,
    startDate: Date,
    endDate: Date,
  ) {
    const api = google.businessprofileperformance({ version: 'v1', auth });
    const response = await this.requestWithRetry(
      'performance.fetchMultiDailyMetricsTimeSeries',
      () =>
        api.locations.fetchMultiDailyMetricsTimeSeries({
          location: locationResourceName,
          dailyMetrics: [
            'BUSINESS_IMPRESSIONS_DESKTOP_MAPS',
            'BUSINESS_IMPRESSIONS_DESKTOP_SEARCH',
            'BUSINESS_IMPRESSIONS_MOBILE_MAPS',
            'BUSINESS_IMPRESSIONS_MOBILE_SEARCH',
            'WEBSITE_CLICKS',
            'CALL_CLICKS',
            'BUSINESS_DIRECTION_REQUESTS',
          ],
          'dailyRange.startDate.year': startDate.getUTCFullYear(),
          'dailyRange.startDate.month': startDate.getUTCMonth() + 1,
          'dailyRange.startDate.day': startDate.getUTCDate(),
          'dailyRange.endDate.year': endDate.getUTCFullYear(),
          'dailyRange.endDate.month': endDate.getUTCMonth() + 1,
          'dailyRange.endDate.day': endDate.getUTCDate(),
        }),
    );
    return response.data;
  }

  async fetchOptionalDailyPerformanceMetrics(
    auth: Auth.OAuth2Client,
    locationResourceName: string,
    startDate: Date,
    endDate: Date,
    dailyMetrics: string[] = ['BUSINESS_BOOKINGS'],
  ) {
    const api = google.businessprofileperformance({ version: 'v1', auth });
    const response = await this.requestWithRetry(
      'performance.fetchOptionalDailyMetrics',
      () =>
        api.locations.fetchMultiDailyMetricsTimeSeries({
          location: locationResourceName,
          dailyMetrics,
          'dailyRange.startDate.year': startDate.getUTCFullYear(),
          'dailyRange.startDate.month': startDate.getUTCMonth() + 1,
          'dailyRange.startDate.day': startDate.getUTCDate(),
          'dailyRange.endDate.year': endDate.getUTCFullYear(),
          'dailyRange.endDate.month': endDate.getUTCMonth() + 1,
          'dailyRange.endDate.day': endDate.getUTCDate(),
        }),
    );
    return response.data;
  }

  async fetchMonthlySearchKeywords(
    auth: Auth.OAuth2Client,
    locationResourceName: string,
    startMonth: { year: number; month: number },
    endMonth: { year: number; month: number },
  ): Promise<
    Array<{
      searchKeyword: string;
      impressions: number;
      isThresholded: boolean;
    }>
  > {
    const normalizedParent = locationResourceName.replace(/^\/+/, '');
    const results: Array<{
      searchKeyword: string;
      impressions: number;
      isThresholded: boolean;
    }> = [];
    let pageToken: string | undefined;

    for (let page = 0; page < 10; page++) {
      const qs = new URLSearchParams({
        'monthlyRange.startMonth.year': String(startMonth.year),
        'monthlyRange.startMonth.month': String(startMonth.month),
        'monthlyRange.endMonth.year': String(endMonth.year),
        'monthlyRange.endMonth.month': String(endMonth.month),
        pageSize: '100',
      });
      if (pageToken) qs.set('pageToken', pageToken);

      const url = `https://businessprofileperformance.googleapis.com/v1/${normalizedParent}/searchkeywords/impressions/monthly?${qs.toString()}`;
      const response = await this.requestWithRetry(
        'performance.searchkeywords.impressions.monthly.list',
        () =>
          auth.request<{
            searchKeywordsCounts?: Array<{
              searchKeyword?: string;
              insightsValue?: { value?: string; threshold?: string };
            }>;
            nextPageToken?: string;
          }>({
            url,
            method: 'GET',
          }),
      );

      for (const item of response.data?.searchKeywordsCounts ?? []) {
        const keyword = item.searchKeyword?.trim();
        if (!keyword) continue;
        const val = Number(
          item.insightsValue?.value ?? item.insightsValue?.threshold ?? 0,
        );
        results.push({
          searchKeyword: keyword,
          impressions: Number.isFinite(val) ? Math.max(0, Math.round(val)) : 0,
          isThresholded:
            !item.insightsValue?.value && Boolean(item.insightsValue?.threshold),
        });
      }

      if (!response.data?.nextPageToken) break;
      pageToken = response.data.nextPageToken;
    }

    return results;
  }

  async getNotificationSetting(
    auth: Auth.OAuth2Client,
    accountResourceName: string,
  ) {
    const api = google.mybusinessnotifications({ version: 'v1', auth });
    const response = await api.accounts.getNotificationSetting({
      name: `${accountResourceName}/notificationSetting`,
    });
    return response.data;
  }
}
