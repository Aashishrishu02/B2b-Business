import { platformApi, tenantApi } from './client';
import type { ApiSuccessResponse } from '../types/api';
import type {
  ReportDatePreset,
  ReportDetailResponse,
  ReportListResponse,
  ReportRunStatus,
  ReportRunSummary,
  ReportScheduleFrequency,
  ReportSearchKeywordRow,
  ReportType,
} from '../types/reports';

export type ReportsScopeMode = 'tenant' | 'platform';

function baseUrl(mode: ReportsScopeMode, organizationId: string): string {
  return mode === 'platform' ? `/platform/reports/${organizationId}` : '/reports';
}

function clientOf(mode: ReportsScopeMode) {
  return mode === 'platform' ? platformApi : tenantApi;
}

function headersOf(mode: ReportsScopeMode, organizationId: string) {
  return mode === 'platform'
    ? {}
    : { headers: { 'x-organization-id': organizationId } };
}

export interface SaveReportPayload {
  title: string;
  description?: string;
  category?: string;
  reportType: ReportType;
  locationId?: string | null;
  datePreset?: ReportDatePreset;
  from?: string;
  to?: string;
  scheduleFrequency?: ReportScheduleFrequency;
  timezone?: string;
  scheduleDayOfWeek?: number;
  scheduleDayOfMonth?: number;
  scheduleHourUtc?: number;
  scheduleMinuteUtc?: number;
  runOnceAt?: string;
  generateImmediately?: boolean;
}

export const reportsApi = {
  async listReports(
    mode: ReportsScopeMode,
    organizationId: string,
    params?: {
      reportType?: ReportType;
      category?: string;
      locationId?: string;
      status?: ReportRunStatus;
      scheduleFrequency?: ReportScheduleFrequency;
      search?: string;
    },
  ): Promise<ReportListResponse> {
    const res = await clientOf(mode).get<ApiSuccessResponse<ReportListResponse>>(
      baseUrl(mode, organizationId),
      {
        ...headersOf(mode, organizationId),
        params: {
          ...(params?.reportType ? { reportType: params.reportType } : {}),
          ...(params?.category ? { category: params.category } : {}),
          ...(params?.locationId ? { locationId: params.locationId } : {}),
          ...(params?.status ? { status: params.status } : {}),
          ...(params?.scheduleFrequency
            ? { scheduleFrequency: params.scheduleFrequency }
            : {}),
          ...(params?.search?.trim() ? { search: params.search.trim() } : {}),
        },
      },
    );
    return res.data.data;
  },

  async getSearchKeywords(
    mode: ReportsScopeMode,
    organizationId: string,
    params?: {
      locationId?: string;
      monthYear?: string;
      search?: string;
      limit?: number;
    },
  ): Promise<{
    monthYear: string | null;
    totalKeywords: number;
    keywords: ReportSearchKeywordRow[];
  }> {
    const res = await clientOf(mode).get<
      ApiSuccessResponse<{
        monthYear: string | null;
        totalKeywords: number;
        keywords: ReportSearchKeywordRow[];
      }>
    >(`${baseUrl(mode, organizationId)}/keywords`, {
      ...headersOf(mode, organizationId),
      params,
    });
    return res.data.data;
  },

  async createReport(
    mode: ReportsScopeMode,
    organizationId: string,
    payload: SaveReportPayload,
  ): Promise<ReportDetailResponse> {
    const res = await clientOf(mode).post<
      ApiSuccessResponse<ReportDetailResponse>
    >(baseUrl(mode, organizationId), payload, headersOf(mode, organizationId));
    return res.data.data;
  },

  async getReportDetail(
    mode: ReportsScopeMode,
    organizationId: string,
    reportId: string,
  ): Promise<ReportDetailResponse> {
    const res = await clientOf(mode).get<
      ApiSuccessResponse<ReportDetailResponse>
    >(`${baseUrl(mode, organizationId)}/${reportId}`, headersOf(mode, organizationId));
    return res.data.data;
  },

  async updateReport(
    mode: ReportsScopeMode,
    organizationId: string,
    reportId: string,
    payload: Partial<SaveReportPayload> & { isActive?: boolean },
  ): Promise<ReportDetailResponse> {
    const res = await clientOf(mode).patch<
      ApiSuccessResponse<ReportDetailResponse>
    >(
      `${baseUrl(mode, organizationId)}/${reportId}`,
      payload,
      headersOf(mode, organizationId),
    );
    return res.data.data;
  },

  async duplicateReport(
    mode: ReportsScopeMode,
    organizationId: string,
    reportId: string,
  ): Promise<ReportDetailResponse> {
    const res = await clientOf(mode).post<
      ApiSuccessResponse<ReportDetailResponse>
    >(
      `${baseUrl(mode, organizationId)}/${reportId}/duplicate`,
      {},
      headersOf(mode, organizationId),
    );
    return res.data.data;
  },

  async deleteReport(
    mode: ReportsScopeMode,
    organizationId: string,
    reportId: string,
  ): Promise<{ deleted: boolean }> {
    const res = await clientOf(mode).delete<
      ApiSuccessResponse<{ deleted: boolean }>
    >(
      `${baseUrl(mode, organizationId)}/${reportId}`,
      headersOf(mode, organizationId),
    );
    return res.data.data;
  },

  async generateReport(
    mode: ReportsScopeMode,
    organizationId: string,
    reportId: string,
  ): Promise<ReportRunSummary> {
    const res = await clientOf(mode).post<ApiSuccessResponse<ReportRunSummary>>(
      `${baseUrl(mode, organizationId)}/${reportId}/generate`,
      {},
      headersOf(mode, organizationId),
    );
    return res.data.data;
  },

  async downloadExport(
    mode: ReportsScopeMode,
    organizationId: string,
    reportId: string,
    format: 'pdf' | 'csv',
    filenameFallback: string,
    runId?: string,
  ): Promise<void> {
    const res = await clientOf(mode).get<Blob>(
      `${baseUrl(mode, organizationId)}/${reportId}/export`,
      {
        ...headersOf(mode, organizationId),
        params: {
          format,
          ...(runId ? { runId } : {}),
        },
        responseType: 'blob',
      },
    );
    const blob =
      res.data instanceof Blob
        ? res.data
        : new Blob([res.data], {
            type: format === 'csv' ? 'text/csv;charset=utf-8' : 'application/pdf',
          });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${filenameFallback}.${format}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },
};
