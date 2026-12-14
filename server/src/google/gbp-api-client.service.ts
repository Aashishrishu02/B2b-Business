import { Injectable } from '@nestjs/common';
import {
  google,
  type Auth,
  type mybusinessaccountmanagement_v1,
  type mybusinessbusinessinformation_v1,
} from 'googleapis';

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
  async listAccounts(auth: Auth.OAuth2Client) {
    const api = google.mybusinessaccountmanagement({ version: 'v1', auth });
    const accounts: mybusinessaccountmanagement_v1.Schema$Account[] = [];

    let pageToken: string | undefined;
    do {
      const response = await api.accounts.list({
        pageSize: 20,
        pageToken,
      });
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
    do {
      const response = await api.accounts.locations.list({
        parent: accountResourceName,
        readMask: LOCATION_READ_MASK,
        pageSize: 100,
        pageToken,
      });
      if (response.data.locations) {
        locations.push(...response.data.locations);
      }
      pageToken = response.data.nextPageToken ?? undefined;
    } while (pageToken);

    return locations;
  }

  async getLocation(auth: Auth.OAuth2Client, locationResourceName: string) {
    const api = google.mybusinessbusinessinformation({ version: 'v1', auth });
    const response = await api.locations.get({
      name: locationResourceName,
      readMask: LOCATION_READ_MASK,
    });
    return response.data;
  }

  async getLocationAttributes(
    auth: Auth.OAuth2Client,
    locationResourceName: string,
  ) {
    const api = google.mybusinessbusinessinformation({ version: 'v1', auth });
    const response = await api.locations.getAttributes({
      name: `${locationResourceName}/attributes`,
    });
    return response.data;
  }

  async listReviews(
    auth: Auth.OAuth2Client,
    accountResourceName: string,
    locationId: string,
    pageToken?: string,
  ): Promise<GoogleV4ReviewsResponse> {
    const url = `https://mybusiness.googleapis.com/v4/${accountResourceName}/locations/${locationId}/reviews`;
    const response = await auth.request<GoogleV4ReviewsResponse>({
      url,
      method: 'GET',
      params: {
        pageSize: 50,
        ...(pageToken ? { pageToken } : {}),
      },
    });
    return response.data;
  }

  async getReview(
    auth: Auth.OAuth2Client,
    accountResourceName: string,
    locationId: string,
    reviewId: string,
  ): Promise<GoogleV4Review> {
    const url = `https://mybusiness.googleapis.com/v4/${accountResourceName}/locations/${locationId}/reviews/${reviewId}`;
    const response = await auth.request<GoogleV4Review>({
      url,
      method: 'GET',
    });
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

    do {
      const url = `https://mybusiness.googleapis.com/v4/${accountResourceName}/locations/${locationId}/media`;
      const response = await auth.request<{
        mediaItems?: GoogleV4MediaItem[];
        nextPageToken?: string;
      }>({
        url,
        method: 'GET',
        params: {
          pageSize: 50,
          ...(pageToken ? { pageToken } : {}),
        },
      });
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

    do {
      const url = `https://mybusiness.googleapis.com/v4/${accountResourceName}/locations/${locationId}/localPosts`;
      const response = await auth.request<{
        localPosts?: GoogleV4LocalPost[];
        nextPageToken?: string;
      }>({
        url,
        method: 'GET',
        params: {
          pageSize: 50,
          ...(pageToken ? { pageToken } : {}),
        },
      });
      if (response.data.localPosts) {
        posts.push(...response.data.localPosts);
      }
      pageToken = response.data.nextPageToken ?? undefined;
    } while (pageToken);

    return posts;
  }

  async fetchDailyPerformanceMetrics(
    auth: Auth.OAuth2Client,
    locationResourceName: string,
    startDate: Date,
    endDate: Date,
  ) {
    const api = google.businessprofileperformance({ version: 'v1', auth });
    const response =
      await api.locations.fetchMultiDailyMetricsTimeSeries({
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
      });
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
    const response =
      await api.locations.fetchMultiDailyMetricsTimeSeries({
        location: locationResourceName,
        dailyMetrics,
        'dailyRange.startDate.year': startDate.getUTCFullYear(),
        'dailyRange.startDate.month': startDate.getUTCMonth() + 1,
        'dailyRange.startDate.day': startDate.getUTCDate(),
        'dailyRange.endDate.year': endDate.getUTCFullYear(),
        'dailyRange.endDate.month': endDate.getUTCMonth() + 1,
        'dailyRange.endDate.day': endDate.getUTCDate(),
      });
    return response.data;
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
