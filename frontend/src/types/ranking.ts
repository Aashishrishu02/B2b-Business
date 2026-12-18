export type RankingDeviceType = 'DESKTOP' | 'MOBILE';
export type RankingCheckFrequency = 'MANUAL' | 'DAILY' | 'WEEKLY' | 'MONTHLY';
export type RankingTaskStatus =
  | 'QUEUED'
  | 'RUNNING'
  | 'COMPLETED'
  | 'PARTIAL'
  | 'FAILED'
  | 'PROVIDER_UNCONFIGURED';
export type RankingProviderType =
  | 'NONE'
  | 'DATAFORSEO'
  | 'BRIGHTLOCAL'
  | 'SERPAPI'
  | 'MOCK';

export interface RankingSupportedProviderInfo {
  provider: RankingProviderType;
  label: string;
  configured: boolean;
  docsReference: string;
}

export interface RankingProviderStatus {
  configured: boolean;
  provider: RankingProviderType;
  mode: 'LIVE' | 'PAUSED' | 'MOCK_TEST' | 'UNCONFIGURED';
  reason: string;
  supportedProviders: RankingSupportedProviderInfo[];
}

export interface RankingKeywordSummary {
  id: string;
  projectId: string;
  keyword: string;
  isActive: boolean;
  currentPosition: number | null;
  previousPosition: number | null;
  positionChange: number | null;
  bestPosition: number | null;
  localPackPosition: number | null;
  matchedUrl: string | null;
  providerName: RankingProviderType | null;
  lastCheckedAt: string | null;
  createdAt: string;
}

export interface RankingTaskSummary {
  id: string;
  projectId: string;
  triggerSource: string;
  providerName: RankingProviderType;
  status: RankingTaskStatus;
  keywordsTotal: number;
  keywordsChecked: number;
  keywordsFailed: number;
  errorMessage: string | null;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
}

export interface RankingProjectSummary {
  id: string;
  organizationId: string;
  locationId: string | null;
  locationName: string | null;
  projectName: string;
  businessType: string;
  websiteDomain: string;
  googleRegion: string;
  languageCode: string;
  countryCode: string;
  deviceType: RankingDeviceType;
  searchLocation: string;
  latitude: number | null;
  longitude: number | null;
  checkFrequency: RankingCheckFrequency;
  timezone: string;
  nextCheckAt: string | null;
  lastCheckedAt: string | null;
  lastTaskStatus: RankingTaskStatus | null;
  lastError: string | null;
  isActive: boolean;
  keywordCount: number;
  averagePosition: number | null;
  top3Count: number;
  top10Count: number;
  createdAt: string;
  updatedAt: string;
}

export interface RankingProjectListResponse {
  providerStatus: RankingProviderStatus;
  limits: {
    maxProjectsPerOrg: number;
    maxKeywordsPerProject: number;
  };
  pagination: {
    page: number;
    limit: number;
    totalItems: number;
    totalPages: number;
  };
  projects: RankingProjectSummary[];
}

export interface RankingTrendPoint {
  date: string;
  averagePosition: number | null;
  top10Count: number;
  checkedKeywords: number;
}

export interface RankingProjectDetailResponse {
  providerStatus: RankingProviderStatus;
  project: RankingProjectSummary;
  keywords: RankingKeywordSummary[];
  trendSeries: RankingTrendPoint[];
  recentTasks: RankingTaskSummary[];
}
