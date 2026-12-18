import type {
  RankingCheckFrequency,
  RankingDeviceType,
  RankingProviderType,
  RankingTaskStatus,
} from '../generated/prisma/enums.js';
import type { RankingProviderStatus } from './providers/ranking-provider.interface.js';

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

export interface RankingProjectDetailResponse {
  providerStatus: RankingProviderStatus;
  project: RankingProjectSummary;
  keywords: RankingKeywordSummary[];
  trendSeries: Array<{
    date: string;
    averagePosition: number | null;
    top10Count: number;
    checkedKeywords: number;
  }>;
  recentTasks: RankingTaskSummary[];
}
