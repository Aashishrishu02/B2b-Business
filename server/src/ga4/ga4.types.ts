import type { Ga4DatePreset } from './dto/ga4.dto.js';

export interface Ga4DiscoveredProperty {
  propertyResource: string;
  propertyId: string;
  displayName: string;
  propertyType: string | null;
  accountResource: string;
  accountDisplayName: string;
  alreadyMapped: boolean;
  mappedId: string | null;
  mappedLocationId: string | null;
}

export interface Ga4PropertySummary {
  id: string;
  organizationId: string;
  locationId: string | null;
  locationName: string | null;
  googleConnectionId: string;
  connectionEmail: string | null;
  connectionStatus: string;
  hasAnalyticsScope: boolean;
  propertyResource: string;
  propertyId: string;
  displayName: string;
  accountResource: string | null;
  accountDisplayName: string | null;
  timeZone: string | null;
  currencyCode: string | null;
  industryCategory: string | null;
  propertyType: string | null;
  isDefault: boolean;
  isActive: boolean;
  lastSyncedAt: string | null;
  lastError: string | null;
}

export interface Ga4StatusResponse {
  oauthConfigured: boolean;
  analyticsScope: string;
  hasActiveConnection: boolean;
  hasAnalyticsScope: boolean;
  connections: Array<{
    id: string;
    googleEmail: string | null;
    status: string;
    hasAnalyticsScope: boolean;
    scopes: string[];
  }>;
  mappedPropertiesCount: number;
  properties: Ga4PropertySummary[];
}

export interface Ga4ReportResponse {
  property: {
    id: string;
    propertyId: string;
    displayName: string;
    accountDisplayName: string | null;
    timeZone: string | null;
    currencyCode: string | null;
    locationId: string | null;
    locationName: string | null;
  };
  dateRange: {
    preset: Ga4DatePreset;
    startDate: string;
    endDate: string;
  };
  kpis: {
    totalUsers: number;
    newUsers: number;
    returningUsers: number | null;
    activeUsers: number;
    sessions: number;
    engagementRate: number;
    averageSessionDurationSeconds: number;
    userEngagementDurationSeconds: number;
    avgEngagementTimePerUserSeconds: number;
    totalRevenue: number;
    screenPageViews: number;
  };
  trend: Array<{
    date: string;
    totalUsers: number;
    newUsers: number;
    sessions: number;
    engagementRate: number;
    totalRevenue: number;
  }>;
  devices: Array<{
    deviceCategory: string;
    totalUsers: number;
    newUsers: number;
    sessions: number;
    engagementRate: number;
    sharePercent: number;
  }>;
  countries: Array<{
    country: string;
    totalUsers: number;
    newUsers: number;
    sessions: number;
    engagementRate: number;
    totalRevenue: number;
  }>;
  cities: Array<{
    city: string;
    country: string;
    totalUsers: number;
    newUsers: number;
    sessions: number;
    engagementRate: number;
  }>;
  demographics: {
    available: boolean;
    thresholded: boolean;
    reason: string | null;
    ageGroups: Array<{
      ageBracket: string;
      totalUsers: number;
      sessions: number;
      sharePercent: number;
    }>;
  };
  channels: Array<{
    channel: string;
    totalUsers: number;
    newUsers: number;
    sessions: number;
    engagementRate: number;
    averageSessionDurationSeconds: number;
    totalRevenue: number;
  }>;
  metadata: {
    hasData?: boolean;
    currencyCode: string | null;
    dataLossFromOtherRow: boolean;
    subjectToThresholding: boolean;
    fetchedAt: string;
    cached: boolean;
  };
}

export interface Ga4RealtimeResponse {
  property: {
    id: string;
    propertyId: string;
    displayName: string;
    locationId: string | null;
    locationName: string | null;
  };
  activeUsers: number;
  screenPageViews: number;
  last5MinutesActiveUsers: number;
  last5MinutesScreenPageViews: number;
  minuteSeries: Array<{
    minutesAgo: number;
    label: string;
    activeUsers: number;
    screenPageViews: number;
  }>;
  leadingCountries: Array<{
    country: string;
    activeUsers: number;
    sharePercent: number;
  }>;
  currentlyViewedPages: Array<{
    screenName: string;
    activeUsers: number;
    screenPageViews: number;
  }>;
  devices: Array<{
    deviceCategory: string;
    activeUsers: number;
  }>;
  fetchedAt: string;
  cached: boolean;
}
