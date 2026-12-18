export type SearchConsoleDatePreset = '7d' | '28d' | '90d' | 'custom';
export type SearchConsoleSearchType =
  | 'web'
  | 'image'
  | 'video'
  | 'news'
  | 'discover'
  | 'googleNews';
export type SearchConsoleDimension =
  | 'query'
  | 'page'
  | 'country'
  | 'device'
  | 'date';
export type SearchConsoleSortField =
  | 'clicks'
  | 'impressions'
  | 'ctr'
  | 'position'
  | 'key';

export interface SearchConsolePropertySummary {
  id: string;
  organizationId: string;
  locationId: string | null;
  locationName: string | null;
  googleConnectionId: string;
  connectionEmail: string | null;
  connectionStatus: string;
  hasSearchConsoleScope: boolean;
  siteUrl: string;
  propertyType: 'DOMAIN' | 'URL_PREFIX' | string;
  permissionLevel: string | null;
  displayName: string;
  isDefault: boolean;
  isActive: boolean;
  lastSyncedAt: string | null;
  lastError: string | null;
}

export interface SearchConsoleDiscoveredSite {
  siteUrl: string;
  displayName: string;
  propertyType: 'DOMAIN' | 'URL_PREFIX';
  permissionLevel: string;
  verified: boolean;
  alreadyMapped: boolean;
  mappedId: string | null;
  mappedLocationId: string | null;
}

export interface SearchConsoleStatusResponse {
  oauthConfigured: boolean;
  searchConsoleScope: string;
  hasActiveConnection: boolean;
  hasSearchConsoleScope: boolean;
  connections: Array<{
    id: string;
    googleEmail: string | null;
    status: string;
    hasSearchConsoleScope: boolean;
    scopes: string[];
  }>;
  mappedPropertiesCount: number;
  properties: SearchConsolePropertySummary[];
}

export interface SearchConsoleComparisonDelta {
  current: number | null;
  previous: number | null;
  delta: number | null;
  deltaPercent: number | null;
}

export interface SearchConsoleDimensionRow {
  key: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number | null;
  clickSharePercent: number;
  impressionSharePercent: number;
}

export interface SearchConsoleOverviewResponse {
  property: {
    id: string;
    siteUrl: string;
    displayName: string;
    propertyType: string;
    permissionLevel: string | null;
    locationId: string | null;
    locationName: string | null;
  };
  dateRange: {
    preset: SearchConsoleDatePreset;
    startDate: string;
    endDate: string;
    previousStartDate: string;
    previousEndDate: string;
  };
  searchType: SearchConsoleSearchType;
  dataState: 'all' | 'final';
  kpis: {
    clicks: number;
    impressions: number;
    ctr: number;
    position: number | null;
  };
  previousKpis: {
    clicks: number;
    impressions: number;
    ctr: number;
    position: number | null;
    hasData: boolean;
  };
  comparisons: {
    clicks: SearchConsoleComparisonDelta;
    impressions: SearchConsoleComparisonDelta;
    ctr: SearchConsoleComparisonDelta;
    position: SearchConsoleComparisonDelta;
  };
  dailySeries: Array<{
    date: string;
    clicks: number;
    impressions: number;
    ctr: number;
    position: number | null;
  }>;
  topPreview: {
    queries: SearchConsoleDimensionRow[];
    pages: SearchConsoleDimensionRow[];
    countries: SearchConsoleDimensionRow[];
    devices: SearchConsoleDimensionRow[];
  };
  metadata: {
    responseAggregationType: string | null;
    freshDataIncluded: boolean;
    typicalDelayHours: number;
    freshnessNote: string;
    queryDimensionSupported: boolean;
    fetchedAt: string;
    cached: boolean;
  };
}

export interface SearchConsoleDimensionResponse {
  property: {
    id: string;
    siteUrl: string;
    displayName: string;
  };
  dimension: SearchConsoleDimension;
  dateRange: {
    preset: SearchConsoleDatePreset;
    startDate: string;
    endDate: string;
  };
  searchType: SearchConsoleSearchType;
  dataState: 'all' | 'final';
  supported: boolean;
  unsupportedReason: string | null;
  totals: {
    clicks: number;
    impressions: number;
    ctr: number;
    totalMatchingRows: number;
    apiTruncated: boolean;
  };
  pagination: {
    page: number;
    limit: number;
    totalItems: number;
    totalPages: number;
  };
  rows: SearchConsoleDimensionRow[];
  fetchedAt: string;
  cached: boolean;
}
