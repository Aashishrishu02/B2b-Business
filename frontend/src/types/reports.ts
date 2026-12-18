export type ReportType =
  | 'GBP_PERFORMANCE'
  | 'REVIEWS'
  | 'WEBSITE_ANALYTICS'
  | 'SEARCH_CONSOLE'
  | 'COMBINED_BUSINESS';

export type ReportScheduleFrequency = 'NONE' | 'ONCE' | 'WEEKLY' | 'MONTHLY';

export type ReportRunStatus =
  | 'QUEUED'
  | 'RUNNING'
  | 'COMPLETED'
  | 'PARTIAL'
  | 'FAILED';

export type ReportDatePreset = '7d' | '28d' | '30d' | '90d' | 'custom';

export interface ReportSearchKeywordRow {
  monthYear: string;
  searchKeyword: string;
  impressions: number;
  isThresholded: boolean;
  locationId: string;
  locationName: string;
}

export interface ReportSnapshotPayload {
  reportType: ReportType;
  businessName: string;
  locationName: string | null;
  dateRange: {
    preset: string;
    startDate: string;
    endDate: string;
  };
  generatedAt: string;
  isPartial: boolean;
  partialSources: string[];
  availabilityNotes: string[];
  gbp?: {
    available: boolean;
    unavailableReason: string | null;
    totalImpressions: number;
    discoveryBreakdown: {
      searchImpressions: number;
      mapsImpressions: number;
      searchSharePercent: number;
      mapsSharePercent: number;
    };
    deviceBreakdown: {
      desktopImpressions: number;
      mobileImpressions: number;
      desktopSharePercent: number;
      mobileSharePercent: number;
    };
    actions: {
      websiteClicks: number;
      callClicks: number;
      directionRequests: number;
      bookings: number;
      totalActions: number;
    };
    dailyTrend: Array<{
      date: string;
      searchImpressions: number;
      mapsImpressions: number;
      websiteClicks: number;
      callClicks: number;
      directionRequests: number;
    }>;
    searchKeywords: ReportSearchKeywordRow[];
  };
  reviews?: {
    available: boolean;
    unavailableReason: string | null;
    totalReviews: number;
    averageRating: number | null;
    repliedCount: number;
    replyRatePercent: number;
    pendingApprovalCount: number;
    ratingDistribution: Array<{ rating: number; count: number }>;
  };
  websiteAnalytics?: {
    available: boolean;
    unavailableReason: string | null;
    propertyName: string | null;
    totalUsers: number | null;
    newUsers: number | null;
    sessions: number | null;
    engagementRate: number | null;
    totalRevenue: number | null;
    currencyCode: string | null;
    topChannels: Array<{
      channel: string;
      users: number;
      sessions: number;
    }>;
  };
  searchConsole?: {
    available: boolean;
    unavailableReason: string | null;
    siteUrl: string | null;
    clicks: number | null;
    impressions: number | null;
    ctr: number | null;
    position: number | null;
    topQueries: Array<{
      query: string;
      clicks: number;
      impressions: number;
      position: number | null;
    }>;
  };
}

export interface ReportRunSummary {
  id: string;
  reportDefinitionId: string;
  triggerSource: string;
  status: ReportRunStatus;
  startDate: string;
  endDate: string;
  partialSources: string[];
  summaryText: string | null;
  errorMessage: string | null;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
}

export interface ReportDefinitionSummary {
  id: string;
  organizationId: string;
  locationId: string | null;
  locationName: string | null;
  creatorActorType: string;
  title: string;
  description: string | null;
  category: string;
  reportType: ReportType;
  datePreset: ReportDatePreset;
  customStartDate: string | null;
  customEndDate: string | null;
  scheduleFrequency: ReportScheduleFrequency;
  timezone: string;
  scheduleDayOfWeek: number | null;
  scheduleDayOfMonth: number | null;
  scheduleHourUtc: number;
  scheduleMinuteUtc: number;
  runOnceAt: string | null;
  nextRunAt: string | null;
  lastRunAt: string | null;
  lastStatus: ReportRunStatus | null;
  lastError: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  latestRun: ReportRunSummary | null;
}

export interface ReportListResponse {
  summary: {
    totalReports: number;
    scheduledReports: number;
    completedRuns: number;
    failedOrPartialRuns: number;
  };
  reports: ReportDefinitionSummary[];
}

export interface ReportDetailResponse {
  definition: ReportDefinitionSummary;
  latestPayload: ReportSnapshotPayload | null;
  runs: ReportRunSummary[];
}
