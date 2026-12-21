import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CalendarClock,
  CheckCircle2,
  Copy,
  Download,
  Edit3,
  FileSpreadsheet,
  FileText,
  Globe,
  Layers,
  MapPin,
  MousePointerClick,
  PhoneCall,
  Play,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  Star,
  Trash2,
  FileChartColumn,
  AlertTriangle,
} from 'lucide-react';
import { extractApiError } from '../../api/errors';
import {
  reportsApi,
  type ReportsScopeMode,
  type SaveReportPayload,
} from '../../api/reports.api';
import { Alert } from '../../components/ui/Alert';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '../../components/ui/Card';
import { EmptyState } from '../../components/ui/EmptyState';
import { Input, Select } from '../../components/ui/Input';
import { PageSkeleton, SkeletonTable } from '../../components/ui/LoadingState';
import { Modal } from '../../components/ui/Modal';
import { PageHeader } from '../../components/ui/PageHeader';
import { Tabs } from '../../components/ui/Tabs';
import { useToast } from '../../components/ui/toast-context';
import { StatCard, StatGrid } from '../../components/ui/StatCard';
import {
  hasPlatformPermission,
  hasTenantPermission,
  PERMISSION_KEYS,
} from '../../constants/permissions';
import { useAuth } from '../../contexts/auth-context';
import { usePlatformAuth } from '../../contexts/platform-auth-context';
import { useBusinessLocations } from '../../hooks/useBusinessLocations';
import { cn } from '../../lib/cn';
import type {
  ReportDatePreset,
  ReportDefinitionSummary,
  ReportDetailResponse,
  ReportListResponse,
  ReportRunStatus,
  ReportScheduleFrequency,
  ReportSearchKeywordRow,
  ReportType,
} from '../../types/reports';
import {
  MultiSeriesLineChart,
  SingleSeriesChart,
  type MultiSeriesConfig,
} from '../tenant/AnalyticsCharts';

const REPORT_TYPE_LABELS: Record<ReportType, string> = {
  COMBINED_BUSINESS: 'Combined Business',
  GBP_PERFORMANCE: 'GBP Performance',
  REVIEWS: 'Reviews & Reputation',
  WEBSITE_ANALYTICS: 'Website Analytics (GA4)',
  SEARCH_CONSOLE: 'Search Console',
};

const CATEGORY_OPTIONS = [
  { value: 'executive', label: 'Executive Summary' },
  { value: 'gbp', label: 'Google Business Profile' },
  { value: 'reputation', label: 'Reputation & Reviews' },
  { value: 'acquisition', label: 'Website Acquisition' },
  { value: 'search', label: 'Organic Search' },
];

const SCHEDULE_LABELS: Record<ReportScheduleFrequency, string> = {
  NONE: 'Manual Only',
  ONCE: 'One-Time Schedule',
  WEEKLY: 'Weekly',
  MONTHLY: 'Monthly',
};

const TIMEZONE_OPTIONS = [
  'UTC',
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Los_Angeles',
  'Europe/London',
  'Asia/Kolkata',
  'Asia/Singapore',
];

const GBP_TREND_SERIES: MultiSeriesConfig[] = [
  { key: 'searchImpressions', label: 'Search Impressions', color: 'var(--chart-brand)' },
  { key: 'mapsImpressions', label: 'Maps Impressions', color: 'var(--chart-green)' },
  { key: 'websiteClicks', label: 'Website Clicks', color: 'var(--chart-amber)' },
];

function formatNumber(val: number | null | undefined): string {
  if (val === null || val === undefined || Number.isNaN(val)) return '—';
  return new Intl.NumberFormat().format(Math.round(val));
}

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return 'Never';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function statusBadgeTone(
  status: ReportRunStatus | null | undefined,
): 'success' | 'warning' | 'danger' | 'info' | 'neutral' {
  switch (status) {
    case 'COMPLETED':
      return 'success';
    case 'PARTIAL':
      return 'warning';
    case 'FAILED':
      return 'danger';
    case 'RUNNING':
    case 'QUEUED':
      return 'info';
    default:
      return 'neutral';
  }
}

export function ReportsPage() {
  const toast = useToast();
  const { activeOrg } = useAuth();
  const { admin, activeBusinessId, activeBusiness } = usePlatformAuth();

  const mode: ReportsScopeMode = admin ? 'platform' : 'tenant';
  const organizationId = admin
    ? activeBusinessId
    : (activeOrg?.organization.id ?? null);

  const canView = admin
    ? hasPlatformPermission(admin, PERMISSION_KEYS.REPORTS_VIEW)
    : hasTenantPermission(
        activeOrg?.membership?.effectivePermissions,
        PERMISSION_KEYS.REPORTS_VIEW,
      );

  const canGenerate = admin
    ? hasPlatformPermission(admin, PERMISSION_KEYS.REPORTS_GENERATE)
    : hasTenantPermission(
        activeOrg?.membership?.effectivePermissions,
        PERMISSION_KEYS.REPORTS_GENERATE,
      );

  const canExport = admin
    ? hasPlatformPermission(admin, PERMISSION_KEYS.REPORTS_EXPORT)
    : hasTenantPermission(
        activeOrg?.membership?.effectivePermissions,
        PERMISSION_KEYS.REPORTS_EXPORT,
      );

  const { data: locations } = useBusinessLocations(
    organizationId ?? '',
    mode === 'tenant',
  );

  // Scoped selected report ID so switching businesses resets cleanly
  const [selectedState, setSelectedState] = useState<{
    orgId: string | null;
    id: string | null;
  }>({ orgId: null, id: null });
  const selectedReportId =
    selectedState.orgId === organizationId ? selectedState.id : null;
  const setSelectedReportId = (id: string | null) =>
    setSelectedState({ orgId: organizationId, id });

  // Filters
  const [activeTab, setActiveTab] = useState<'reports' | 'keywords'>('reports');
  const [searchTerm, setSearchTerm] = useState('');
  const [filterType, setFilterType] = useState<'' | ReportType>('');
  const [filterCategory, setFilterCategory] = useState('');
  const [filterLocationId, setFilterLocationId] = useState('');
  const [filterStatus, setFilterStatus] = useState<'' | ReportRunStatus>('');
  const [filterSchedule, setFilterSchedule] = useState<
    '' | ReportScheduleFrequency
  >('');

  // List & Detail data
  const [listData, setListData] = useState<ReportListResponse | null>(null);
  const [listLoading, setListLoading] = useState(false);
  const [listError, setListError] = useState<string | null>(null);

  const [detailData, setDetailData] = useState<ReportDetailResponse | null>(
    null,
  );
  const [detailLoading, setDetailLoading] = useState(false);

  // Search Keywords Tab state
  const [keywords, setKeywords] = useState<ReportSearchKeywordRow[]>([]);
  const [keywordsLoading, setKeywordsLoading] = useState(false);
  const [keywordSearch, setKeywordSearch] = useState('');
  const [keywordLocationId, setKeywordLocationId] = useState('');

  // Create / Edit Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editingReport, setEditingReport] =
    useState<ReportDefinitionSummary | null>(null);
  const [formTitle, setFormTitle] = useState('');
  const [formDesc, setFormDesc] = useState('');
  const [formType, setFormType] = useState<ReportType>('COMBINED_BUSINESS');
  const [formCategory, setFormCategory] = useState('executive');
  const [formLocationId, setFormLocationId] = useState('');
  const [formDatePreset, setFormDatePreset] =
    useState<ReportDatePreset>('30d');
  const [formFrom, setFormFrom] = useState('');
  const [formTo, setFormTo] = useState('');
  const [formSchedule, setFormSchedule] =
    useState<ReportScheduleFrequency>('NONE');
  const [formTimezone, setFormTimezone] = useState('UTC');
  const [formDow, setFormDow] = useState<number>(1);
  const [formDom, setFormDom] = useState<number>(1);
  const [formHour, setFormHour] = useState<number>(8);
  const [formRunOnceAt, setFormRunOnceAt] = useState('');
  const [formGenerateNow, setFormGenerateNow] = useState(true);
  const [formBusy, setFormBusy] = useState(false);

  const [busyReportId, setBusyReportId] = useState<string | null>(null);
  const actionLockRef = useRef(false);

  const loadReports = useCallback(async () => {
    if (!organizationId || !canView) return;
    setListLoading(true);
    setListError(null);
    try {
      const res = await reportsApi.listReports(mode, organizationId, {
        ...(filterType ? { reportType: filterType } : {}),
        ...(filterCategory ? { category: filterCategory } : {}),
        ...(filterLocationId ? { locationId: filterLocationId } : {}),
        ...(filterStatus ? { status: filterStatus } : {}),
        ...(filterSchedule ? { scheduleFrequency: filterSchedule } : {}),
        ...(searchTerm.trim() ? { search: searchTerm.trim() } : {}),
      });
      setListData(res);
    } catch (err) {
      setListError(extractApiError(err).message);
    } finally {
      setListLoading(false);
    }
  }, [
    mode,
    organizationId,
    canView,
    filterType,
    filterCategory,
    filterLocationId,
    filterStatus,
    filterSchedule,
    searchTerm,
  ]);

  const loadKeywords = useCallback(async () => {
    if (!organizationId || !canView) return;
    setKeywordsLoading(true);
    try {
      const res = await reportsApi.getSearchKeywords(mode, organizationId, {
        ...(keywordLocationId ? { locationId: keywordLocationId } : {}),
        ...(keywordSearch.trim() ? { search: keywordSearch.trim() } : {}),
      });
      setKeywords(res.keywords);
    } catch {
      setKeywords([]);
    } finally {
      setKeywordsLoading(false);
    }
  }, [mode, organizationId, canView, keywordLocationId, keywordSearch]);

  const activeSelectedId = useMemo(() => {
    const list = listData?.reports ?? [];
    if (list.length === 0) return null;
    if (selectedReportId && list.some((r) => r.id === selectedReportId)) {
      return selectedReportId;
    }
    return list[0].id;
  }, [listData?.reports, selectedReportId]);

  const loadDetail = useCallback(
    async (reportId: string) => {
      if (!organizationId || !canView) return;
      setDetailLoading(true);
      try {
        const res = await reportsApi.getReportDetail(
          mode,
          organizationId,
          reportId,
        );
        setDetailData(res);
      } catch {
        setDetailData(null);
      } finally {
        setDetailLoading(false);
      }
    },
    [mode, organizationId, canView],
  );

  useEffect(() => {
    if (!organizationId || !canView) return;
    let active = true;
    void (async () => {
      await Promise.resolve();
      if (!active) return;
      await loadReports();
    })();
    return () => {
      active = false;
    };
  }, [organizationId, canView, loadReports]);

  useEffect(() => {
    if (!organizationId || !canView || !activeSelectedId) return;
    let active = true;
    void (async () => {
      await Promise.resolve();
      if (!active) return;
      await loadDetail(activeSelectedId);
    })();
    return () => {
      active = false;
    };
  }, [organizationId, canView, activeSelectedId, loadDetail]);

  useEffect(() => {
    if (activeTab !== 'keywords' || !organizationId || !canView) return;
    let active = true;
    void (async () => {
      await Promise.resolve();
      if (!active) return;
      await loadKeywords();
    })();
    return () => {
      active = false;
    };
  }, [activeTab, organizationId, canView, loadKeywords]);

  // Poll automatically while active selected report run is QUEUED or RUNNING
  useEffect(() => {
    const status = detailData?.definition.latestRun?.status;
    if (
      !activeSelectedId ||
      (status !== 'QUEUED' && status !== 'RUNNING')
    ) {
      return;
    }
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      void loadDetail(activeSelectedId);
      void loadReports();
    }, 3000);
    return () => window.clearInterval(timer);
  }, [detailData?.definition.latestRun?.status, activeSelectedId, loadDetail, loadReports]);

  const openCreateModal = () => {
    setEditingReport(null);
    setFormTitle('');
    setFormDesc('');
    setFormType('COMBINED_BUSINESS');
    setFormCategory('executive');
    setFormLocationId('');
    setFormDatePreset('30d');
    setFormFrom('');
    setFormTo('');
    setFormSchedule('NONE');
    setFormTimezone('UTC');
    setFormDow(1);
    setFormDom(1);
    setFormHour(8);
    setFormRunOnceAt('');
    setFormGenerateNow(true);
    setModalOpen(true);
  };

  const openEditModal = (rep: ReportDefinitionSummary) => {
    setEditingReport(rep);
    setFormTitle(rep.title);
    setFormDesc(rep.description ?? '');
    setFormType(rep.reportType);
    setFormCategory(rep.category);
    setFormLocationId(rep.locationId ?? '');
    setFormDatePreset(rep.datePreset);
    setFormFrom(rep.customStartDate ?? '');
    setFormTo(rep.customEndDate ?? '');
    setFormSchedule(rep.scheduleFrequency);
    setFormTimezone(rep.timezone);
    setFormDow(rep.scheduleDayOfWeek ?? 1);
    setFormDom(rep.scheduleDayOfMonth ?? 1);
    setFormHour(rep.scheduleHourUtc ?? 8);
    setFormRunOnceAt(
      rep.runOnceAt ? rep.runOnceAt.slice(0, 16) : '',
    );
    setFormGenerateNow(false);
    setModalOpen(true);
  };

  const handleSaveReport = async () => {
    if (!organizationId || actionLockRef.current) return;
    if (!formTitle.trim()) {
      toast.error('Title Required', 'Enter a descriptive report title.');
      return;
    }
    if (formDatePreset === 'custom' && (!formFrom || !formTo || formFrom > formTo)) {
      toast.error('Invalid Custom Date Range', 'Choose valid From and To dates.');
      return;
    }

    actionLockRef.current = true;
    setFormBusy(true);
    try {
      const payload: SaveReportPayload = {
        title: formTitle.trim(),
        ...(formDesc.trim() ? { description: formDesc.trim() } : {}),
        category: formCategory,
        reportType: formType,
        locationId: formLocationId || null,
        datePreset: formDatePreset,
        ...(formDatePreset === 'custom' ? { from: formFrom, to: formTo } : {}),
        scheduleFrequency: formSchedule,
        timezone: formTimezone,
        ...(formSchedule === 'WEEKLY' ? { scheduleDayOfWeek: formDow } : {}),
        ...(formSchedule === 'MONTHLY' ? { scheduleDayOfMonth: formDom } : {}),
        scheduleHourUtc: formHour,
        scheduleMinuteUtc: 0,
        ...(formSchedule === 'ONCE' && formRunOnceAt
          ? { runOnceAt: new Date(formRunOnceAt).toISOString() }
          : {}),
        ...(!editingReport ? { generateImmediately: formGenerateNow } : {}),
      };

      const res = editingReport
        ? await reportsApi.updateReport(
            mode,
            organizationId,
            editingReport.id,
            payload,
          )
        : await reportsApi.createReport(mode, organizationId, payload);

      toast.success(
        editingReport ? 'Report Updated' : 'Report Created',
        res.definition.title,
      );
      setModalOpen(false);
      setSelectedReportId(res.definition.id);
      setDetailData(res);
      await loadReports();
    } catch (err) {
      toast.error('Unable to Save Report', extractApiError(err).message);
    } finally {
      setFormBusy(false);
      actionLockRef.current = false;
    }
  };

  const handleGenerate = async (reportId: string) => {
    if (!organizationId || actionLockRef.current) return;
    actionLockRef.current = true;
    setBusyReportId(reportId);
    try {
      await reportsApi.generateReport(mode, organizationId, reportId);
      toast.success('Report Generation Queued');
      setSelectedReportId(reportId);
      await Promise.all([loadReports(), loadDetail(reportId)]);
    } catch (err) {
      toast.error('Generation Failed', extractApiError(err).message);
    } finally {
      setBusyReportId(null);
      actionLockRef.current = false;
    }
  };

  const handleDuplicate = async (reportId: string) => {
    if (!organizationId || actionLockRef.current) return;
    actionLockRef.current = true;
    setBusyReportId(reportId);
    try {
      const res = await reportsApi.duplicateReport(mode, organizationId, reportId);
      toast.success('Report Duplicated', res.definition.title);
      setSelectedReportId(res.definition.id);
      setDetailData(res);
      await loadReports();
    } catch (err) {
      toast.error('Failed to Duplicate', extractApiError(err).message);
    } finally {
      setBusyReportId(null);
      actionLockRef.current = false;
    }
  };

  const handleDelete = async (rep: ReportDefinitionSummary) => {
    if (!organizationId || actionLockRef.current) return;
    actionLockRef.current = true;
    setBusyReportId(rep.id);
    try {
      await reportsApi.deleteReport(mode, organizationId, rep.id);
      toast.success('Report Deleted', rep.title);
      if (selectedReportId === rep.id) setSelectedReportId(null);
      await loadReports();
    } catch (err) {
      toast.error('Delete Failed', extractApiError(err).message);
    } finally {
      setBusyReportId(null);
      actionLockRef.current = false;
    }
  };

  const handleExport = async (
    rep: ReportDefinitionSummary,
    format: 'pdf' | 'csv',
  ) => {
    if (!organizationId || actionLockRef.current) return;
    actionLockRef.current = true;
    setBusyReportId(rep.id);
    try {
      const slug = rep.title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '');
      await reportsApi.downloadExport(
        mode,
        organizationId,
        rep.id,
        format,
        slug || 'meridian-report',
      );
      toast.success(`Exported ${format.toUpperCase()}`, rep.title);
    } catch (err) {
      toast.error(
        `Unable to export ${format.toUpperCase()}`,
        extractApiError(err).message,
      );
    } finally {
      setBusyReportId(null);
      actionLockRef.current = false;
    }
  };

  const scopedDetail =
    detailData && detailData.definition.id === activeSelectedId
      ? detailData
      : null;

  if (mode === 'platform' && !organizationId) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Reports & Scheduled Reporting"
        icon={FileChartColumn}
        eyebrow="Insights"
          description="Generate, schedule, preview, and export multi-channel business reports."
        />
        <EmptyState
          icon={FileText}
          title="Select a Business Workspace"
          description="Choose a client business from the workspace selector to view, schedule, or download its performance reports."
        />
      </div>
    );
  }

  if (!canView) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Reports & Scheduled Reporting"
        icon={FileChartColumn}
        eyebrow="Insights"
          description="Scheduled and downloadable business performance reports."
        />
        <EmptyState
          icon={ShieldAlert}
          title="Reports Access Required"
          description="You do not hold the reports.view permission for this workspace."
        />
      </div>
    );
  }

  if (listLoading && !listData) {
    return <PageSkeleton label="Loading Reports workspace..." />;
  }

  const reports = listData?.reports ?? [];
  const summary = listData?.summary ?? {
    totalReports: 0,
    scheduledReports: 0,
    completedRuns: 0,
    failedOrPartialRuns: 0,
  };
  const payload = scopedDetail?.latestPayload ?? null;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Reports & Scheduled Reporting"
        icon={FileChartColumn}
        eyebrow="Insights"
        description={
          mode === 'platform' && activeBusiness
            ? `Scheduled & downloadable reports for ${activeBusiness.name}`
            : 'Build, schedule, preview, and export GBP, Reviews, GA4, Search Console, and GBP search-term reports.'
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {canGenerate && (
              <Button size="sm" variant="primary" onClick={openCreateModal}>
                <Plus className="h-3.5 w-3.5" />
                Create Report
              </Button>
            )}
            <Button
              size="sm"
              variant="secondary"
              isLoading={listLoading}
              onClick={() => void loadReports()}
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </Button>
          </div>
        }
      />

      {listError && (
        <Alert tone="error" title="Unable to Load Reports">
          {listError}
        </Alert>
      )}

      {/* Summary KPI Cards */}
      <StatGrid>
        <StatCard label="Saved Reports" value={summary.totalReports} icon={Layers} />
        <StatCard
          label="Active Schedules"
          value={summary.scheduledReports}
          icon={CalendarClock}
          tone="info"
        />
        <StatCard
          label="Completed Runs"
          value={summary.completedRuns}
          icon={CheckCircle2}
          tone="success"
        />
        <StatCard
          label="Partial / Failed"
          value={summary.failedOrPartialRuns}
          icon={AlertTriangle}
          tone={summary.failedOrPartialRuns > 0 ? 'danger' : 'neutral'}
        />
      </StatGrid>

      <Tabs
        items={[
          { id: 'reports', label: 'Saved & Scheduled Reports', count: reports.length },
          { id: 'keywords', label: 'GBP Search Terms', count: keywords.length },
        ]}
        value={activeTab}
        onChange={setActiveTab}
      />

      {activeTab === 'reports' ? (
        <div className="space-y-6">
          {/* Filters */}
          <Card>
            <CardContent className="grid grid-cols-2 gap-2.5 py-3.5 lg:grid-cols-4 xl:grid-cols-7">
              <div className="relative col-span-2 min-w-0">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
                <input
                  id="reports-search-input"
                  type="search"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Search reports by title or description..."
                  aria-label="Search reports"
                  className="min-h-8 w-full rounded-[8px] border border-border-input bg-surface pl-8 pr-3 py-1 text-xs text-ink placeholder:text-muted-light focus:border-primary focus:outline-none"
                />
              </div>

              <select
                aria-label="Filter by report type"
                value={filterType}
                onChange={(e) => setFilterType(e.target.value as '' | ReportType)}
                className="min-h-8 min-w-0 w-full rounded-[8px] border border-border-input bg-surface px-2.5 py-1 text-xs text-ink"
              >
                <option value="">All Report Types</option>
                {Object.entries(REPORT_TYPE_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>

              <select
                aria-label="Filter by category"
                value={filterCategory}
                onChange={(e) => setFilterCategory(e.target.value)}
                className="min-h-8 min-w-0 w-full rounded-[8px] border border-border-input bg-surface px-2.5 py-1 text-xs text-ink"
              >
                <option value="">All Categories</option>
                {CATEGORY_OPTIONS.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>

              <select
                aria-label="Filter by location"
                value={filterLocationId}
                onChange={(e) => setFilterLocationId(e.target.value)}
                className="min-h-8 min-w-0 w-full rounded-[8px] border border-border-input bg-surface px-2.5 py-1 text-xs text-ink"
              >
                <option value="">All Locations</option>
                {(locations ?? []).map((loc) => (
                  <option key={loc.id} value={loc.id}>
                    {loc.name}
                  </option>
                ))}
              </select>

              <select
                aria-label="Filter by schedule"
                value={filterSchedule}
                onChange={(e) =>
                  setFilterSchedule(
                    e.target.value as '' | ReportScheduleFrequency,
                  )
                }
                className="min-h-8 min-w-0 w-full rounded-[8px] border border-border-input bg-surface px-2.5 py-1 text-xs text-ink"
              >
                <option value="">All Schedules</option>
                <option value="NONE">Manual</option>
                <option value="ONCE">One-Time</option>
                <option value="WEEKLY">Weekly</option>
                <option value="MONTHLY">Monthly</option>
              </select>

              <select
                aria-label="Filter by status"
                value={filterStatus}
                onChange={(e) =>
                  setFilterStatus(e.target.value as '' | ReportRunStatus)
                }
                className="min-h-8 min-w-0 w-full rounded-[8px] border border-border-input bg-surface px-2.5 py-1 text-xs text-ink"
              >
                <option value="">All Statuses</option>
                  <option value="COMPLETED">Completed</option>
                  <option value="PARTIAL">Partial</option>
                  <option value="RUNNING">Running</option>
                  <option value="QUEUED">Queued</option>
                <option value="FAILED">Failed</option>
              </select>
            </CardContent>
            {(searchTerm || filterType || filterCategory || filterLocationId || filterSchedule || filterStatus) && (
              <div className="flex items-center justify-between gap-2 border-t border-border-subtle px-5 py-2 text-xs text-muted">
                <span>
                  {reports.length} matching report{reports.length === 1 ? '' : 's'}
                </span>
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={() => {
                    setSearchTerm('');
                    setFilterType('');
                    setFilterCategory('');
                    setFilterLocationId('');
                    setFilterSchedule('');
                    setFilterStatus('');
                  }}
                >
                  Clear filters
                </Button>
              </div>
            )}
          </Card>

          {/* Report List */}
          {reports.length === 0 ? (
            <EmptyState
              icon={FileSpreadsheet}
              title="No Reports Found"
              description="Create your first scheduled or on-demand report to combine GBP metrics, search terms, reviews, GA4, and Search Console insights."
              action={
                canGenerate ? (
                  <Button variant="primary" onClick={openCreateModal}>
                    <Plus className="h-4 w-4" />
                    Create Report
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <Card>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-border-subtle bg-surface-subtle text-muted">
                      <th className="px-4 py-2.5 font-medium">Report</th>
                      <th className="px-3 py-2.5 font-medium">Scope</th>
                      <th className="px-3 py-2.5 font-medium">Schedule</th>
                      <th className="px-3 py-2.5 font-medium">Last Updated</th>
                      <th className="px-3 py-2.5 font-medium">Next Run</th>
                      <th className="px-4 py-2.5 text-right font-medium">
                        Actions
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border-subtle">
                    {reports.map((rep) => {
                      const selected = rep.id === activeSelectedId;
                      const busy = busyReportId === rep.id;
                      return (
                        <tr
                          key={rep.id}
                          onClick={() => setSelectedReportId(rep.id)}
                          className={cn(
                            'cursor-pointer transition-colors hover:bg-surface-subtle/60',
                            selected && 'bg-primary-tint/40',
                          )}
                        >
                          <td className="px-4 py-3">
                            <div className="space-y-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-semibold text-ink">
                                  {rep.title}
                                </span>
                                <Badge tone="primary">
                                  {REPORT_TYPE_LABELS[rep.reportType]}
                                </Badge>
                                <Badge tone="neutral">{rep.category}</Badge>
                              </div>
                              {rep.description && (
                                <p className="max-w-md truncate text-[11px] text-muted">
                                  {rep.description}
                                </p>
                              )}
                            </div>
                          </td>
                          <td className="px-3 py-3 text-ink-secondary">
                            <div>{rep.locationName ?? 'All Locations'}</div>
                            <div className="text-[11px] text-muted">
                              Range: {rep.datePreset.toUpperCase()}
                            </div>
                          </td>
                          <td className="px-3 py-3">
                            <div className="font-medium text-ink">
                              {SCHEDULE_LABELS[rep.scheduleFrequency]}
                            </div>
                            <div className="text-[11px] text-muted">
                              {rep.timezone}
                            </div>
                          </td>
                          <td className="px-3 py-3">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <Badge tone={statusBadgeTone(rep.lastStatus)}>
                                {rep.lastStatus ?? 'PENDING'}
                              </Badge>
                            </div>
                            <div className="mt-0.5 text-[11px] text-muted">
                              {formatDateTime(rep.lastRunAt)}
                            </div>
                          </td>
                          <td className="px-3 py-3 text-ink-secondary">
                            {rep.nextRunAt
                              ? formatDateTime(rep.nextRunAt)
                              : 'Manual only'}
                          </td>
                          <td
                            className="px-4 py-3 text-right"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <div className="inline-flex flex-wrap items-center justify-end gap-1">
                              {canGenerate && (
                                <Button
                                  size="xs"
                                  variant="soft"
                                  isLoading={busy}
                                  title={
                                    rep.lastStatus === 'FAILED'
                                      ? 'Retry Generation'
                                      : 'Generate Now'
                                  }
                                  onClick={() => void handleGenerate(rep.id)}
                                >
                                  <Play className="h-3 w-3" />
                                  {rep.lastStatus === 'FAILED'
                                    ? 'Retry'
                                    : 'Run'}
                                </Button>
                              )}
                              {canExport &&
                                (rep.lastStatus === 'COMPLETED' ||
                                  rep.lastStatus === 'PARTIAL') && (
                                  <>
                                    <Button
                                      size="xs"
                                      variant="secondary"
                                      isLoading={busy}
                                      onClick={() =>
                                        void handleExport(rep, 'pdf')
                                      }
                                    >
                                      <Download className="h-3 w-3" />
                                      PDF
                                    </Button>
                                    <Button
                                      size="xs"
                                      variant="secondary"
                                      isLoading={busy}
                                      onClick={() =>
                                        void handleExport(rep, 'csv')
                                      }
                                    >
                                      <Download className="h-3 w-3" />
                                      CSV
                                    </Button>
                                  </>
                                )}
                              {canGenerate && (
                                <>
                                  <Button
                                    size="xs"
                                    variant="ghost"
                                    aria-label={`Edit ${rep.title}`}
                                    onClick={() => openEditModal(rep)}
                                  >
                                    <Edit3 className="h-3.5 w-3.5" />
                                  </Button>
                                  <Button
                                    size="xs"
                                    variant="ghost"
                                    aria-label={`Duplicate ${rep.title}`}
                                    onClick={() =>
                                      void handleDuplicate(rep.id)
                                    }
                                  >
                                    <Copy className="h-3.5 w-3.5" />
                                  </Button>
                                  <Button
                                    size="xs"
                                    variant="ghost"
                                    aria-label={`Delete ${rep.title}`}
                                    onClick={() => void handleDelete(rep)}
                                  >
                                    <Trash2 className="h-3.5 w-3.5 text-danger-ink" />
                                  </Button>
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Card>
          )}

          {/* Selected Report Preview Panel */}
          {activeSelectedId && (
            <Card>
              <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <CardTitle>
                      Report Preview · {scopedDetail?.definition.title ?? 'Loading...'}
                    </CardTitle>
                    {scopedDetail?.definition.latestRun && (
                      <Badge
                        tone={statusBadgeTone(
                          scopedDetail.definition.latestRun.status,
                        )}
                      >
                        {scopedDetail.definition.latestRun.status}
                      </Badge>
                    )}
                  </div>
                  <CardDescription>
                    {payload
                      ? `${payload.dateRange.startDate} → ${payload.dateRange.endDate} · Generated ${formatDateTime(payload.generatedAt)}`
                      : 'Interactive preview of generated report metrics and charts'}
                  </CardDescription>
                </div>

                {scopedDetail && canExport && payload && (
                  <div className="flex items-center gap-2">
                    <Button
                      size="xs"
                      variant="secondary"
                      onClick={() =>
                        void handleExport(scopedDetail.definition, 'pdf')
                      }
                    >
                      <Download className="h-3.5 w-3.5" />
                      Download PDF
                    </Button>
                    <Button
                      size="xs"
                      variant="secondary"
                      onClick={() =>
                        void handleExport(scopedDetail.definition, 'csv')
                      }
                    >
                      <Download className="h-3.5 w-3.5" />
                      Download CSV
                    </Button>
                  </div>
                )}
              </CardHeader>

              <CardContent className="space-y-6">
                {detailLoading && !scopedDetail ? (
                  <SkeletonTable rows={4} />
                ) : scopedDetail?.definition.latestRun?.status === 'FAILED' &&
                  !payload ? (
                  <Alert tone="error" title="Report Generation Failed">
                    {scopedDetail.definition.latestRun.errorMessage ||
                      scopedDetail.definition.lastError ||
                      'Generation failed. Click Retry to enqueue again.'}
                  </Alert>
                ) : scopedDetail?.definition.latestRun?.status === 'QUEUED' ||
                  scopedDetail?.definition.latestRun?.status === 'RUNNING' ? (
                  <Alert tone="info" title="Report Generation In Progress">
                    Background BullMQ job is gathering metrics across authorized integrations. Preview refreshes automatically.
                  </Alert>
                ) : payload ? (
                  <>
                    {payload.isPartial && (
                      <Alert
                        tone="warning"
                        title={`Partial Report (${payload.partialSources.join(', ')})`}
                      >
                        <ul className="list-disc pl-4 space-y-0.5">
                          {payload.availabilityNotes.map((n, i) => (
                            <li key={i}>{n}</li>
                          ))}
                        </ul>
                      </Alert>
                    )}

                    {/* GBP Performance Section */}
                    {payload.gbp && (
                      <div className="space-y-4">
                        <h4 className="text-xs font-semibold uppercase tracking-wide text-muted">
                          Google Business Profile Performance
                        </h4>
                        {!payload.gbp.available ? (
                          <Alert tone="info">
                            {payload.gbp.unavailableReason}
                          </Alert>
                        ) : (
                          <>
                            <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
                              <MiniStat
                                label="Total Impressions"
                                value={formatNumber(payload.gbp.totalImpressions)}
                                icon={Globe}
                              />
                              <MiniStat
                                label="Search Discovery"
                                value={`${formatNumber(payload.gbp.discoveryBreakdown.searchImpressions)} (${payload.gbp.discoveryBreakdown.searchSharePercent}%)`}
                                icon={Search}
                              />
                              <MiniStat
                                label="Maps Discovery"
                                value={`${formatNumber(payload.gbp.discoveryBreakdown.mapsImpressions)} (${payload.gbp.discoveryBreakdown.mapsSharePercent}%)`}
                                icon={MapPin}
                              />
                              <MiniStat
                                label="Website Clicks"
                                value={formatNumber(
                                  payload.gbp.actions.websiteClicks,
                                )}
                                icon={MousePointerClick}
                              />
                              <MiniStat
                                label="Call Clicks"
                                value={formatNumber(
                                  payload.gbp.actions.callClicks,
                                )}
                                icon={PhoneCall}
                              />
                              <MiniStat
                                label="Directions & Bookings"
                                value={`${formatNumber(payload.gbp.actions.directionRequests)} / ${formatNumber(payload.gbp.actions.bookings)}`}
                                icon={MapPin}
                              />
                            </div>

                            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                              <div className="rounded-[9px] border border-border-subtle p-4 lg:col-span-2">
                                <p className="mb-2 text-xs font-semibold text-ink">
                                  Search vs Maps Discovery &amp; Clicks Trend
                                </p>
                                <MultiSeriesLineChart
                                  rows={payload.gbp.dailyTrend}
                                  xKey="date"
                                  series={GBP_TREND_SERIES}
                                  kind="area"
                                  height={230}
                                />
                              </div>

                              <div className="rounded-[9px] border border-border-subtle p-4 space-y-3">
                                <p className="text-xs font-semibold text-ink">
                                  Desktop vs Mobile Impressions
                                </p>
                                <SingleSeriesChart
                                  rows={[
                                    {
                                      name: 'Mobile',
                                      value:
                                        payload.gbp.deviceBreakdown
                                          .mobileImpressions,
                                    },
                                    {
                                      name: 'Desktop',
                                      value:
                                        payload.gbp.deviceBreakdown
                                          .desktopImpressions,
                                    },
                                  ]}
                                  kind="bar"
                                  height={175}
                                  barColor="var(--chart-brand)"
                                  seriesLabel="Impressions"
                                />
                                <p className="text-[11px] text-muted">
                                  Desktop:{' '}
                                  {
                                    payload.gbp.deviceBreakdown
                                      .desktopSharePercent
                                  }
                                  % · Mobile:{' '}
                                  {
                                    payload.gbp.deviceBreakdown
                                      .mobileSharePercent
                                  }
                                  %
                                </p>
                              </div>
                            </div>
                          </>
                        )}
                      </div>
                    )}

                    {/* Reviews Section */}
                    {payload.reviews && (
                      <div className="space-y-3 border-t border-border-subtle pt-4">
                        <h4 className="text-xs font-semibold uppercase tracking-wide text-muted">
                          Reviews &amp; Reputation
                        </h4>
                        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                          <MiniStat
                            label="Reviews in Period"
                            value={formatNumber(payload.reviews.totalReviews)}
                            icon={Star}
                          />
                          <MiniStat
                            label="Average Rating"
                            value={
                              payload.reviews.averageRating !== null
                                ? `${payload.reviews.averageRating}★`
                                : 'Unavailable'
                            }
                            icon={Star}
                          />
                          <MiniStat
                            label="Reply Coverage"
                            value={`${payload.reviews.repliedCount} (${payload.reviews.replyRatePercent}%)`}
                            icon={CheckCircle2}
                          />
                          <MiniStat
                            label="Pending Approval"
                            value={formatNumber(
                              payload.reviews.pendingApprovalCount,
                            )}
                            icon={CalendarClock}
                          />
                        </div>
                      </div>
                    )}

                    {/* GA4 & Search Console Summary Sections */}
                    {(payload.websiteAnalytics || payload.searchConsole) && (
                      <div className="grid grid-cols-1 gap-4 border-t border-border-subtle pt-4 lg:grid-cols-2">
                        {payload.websiteAnalytics && (
                          <div className="rounded-[9px] border border-border-subtle p-4 space-y-2">
                            <p className="text-xs font-semibold text-ink">
                              Website Analytics (GA4)
                            </p>
                            {!payload.websiteAnalytics.available ? (
                              <p className="text-xs text-muted">
                                {payload.websiteAnalytics.unavailableReason}
                              </p>
                            ) : (
                              <div className="grid grid-cols-2 gap-2 text-xs">
                                <div>
                                  Users:{' '}
                                  <span className="font-semibold text-ink">
                                    {formatNumber(
                                      payload.websiteAnalytics.totalUsers,
                                    )}
                                  </span>
                                </div>
                                <div>
                                  Sessions:{' '}
                                  <span className="font-semibold text-ink">
                                    {formatNumber(
                                      payload.websiteAnalytics.sessions,
                                    )}
                                  </span>
                                </div>
                                <div>
                                  Eng. Rate:{' '}
                                  <span className="font-semibold text-ink">
                                    {(
                                      (payload.websiteAnalytics.engagementRate ??
                                        0) * 100
                                    ).toFixed(1)}
                                    %
                                  </span>
                                </div>
                                <div>
                                  Revenue:{' '}
                                  <span className="font-semibold text-ink">
                                    {payload.websiteAnalytics.currencyCode ??
                                      'USD'}{' '}
                                    {payload.websiteAnalytics.totalRevenue ?? 0}
                                  </span>
                                </div>
                              </div>
                            )}
                          </div>
                        )}

                        {payload.searchConsole && (
                          <div className="rounded-[9px] border border-border-subtle p-4 space-y-2">
                            <p className="text-xs font-semibold text-ink">
                              Google Search Console
                            </p>
                            {!payload.searchConsole.available ? (
                              <p className="text-xs text-muted">
                                {payload.searchConsole.unavailableReason}
                              </p>
                            ) : (
                              <div className="grid grid-cols-2 gap-2 text-xs">
                                <div>
                                  Clicks:{' '}
                                  <span className="font-semibold text-ink">
                                    {formatNumber(payload.searchConsole.clicks)}
                                  </span>
                                </div>
                                <div>
                                  Impressions:{' '}
                                  <span className="font-semibold text-ink">
                                    {formatNumber(
                                      payload.searchConsole.impressions,
                                    )}
                                  </span>
                                </div>
                                <div>
                                  CTR:{' '}
                                  <span className="font-semibold text-ink">
                                    {(
                                      (payload.searchConsole.ctr ?? 0) * 100
                                    ).toFixed(2)}
                                    %
                                  </span>
                                </div>
                                <div>
                                  Avg Position:{' '}
                                  <span className="font-semibold text-ink">
                                    {payload.searchConsole.position !== null
                                      ? `#${payload.searchConsole.position.toFixed(1)}`
                                      : 'Unavailable'}
                                  </span>
                                </div>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </>
                ) : (
                  <p className="py-6 text-center text-xs text-muted">
                    This report has not been generated yet. Click Run to generate a snapshot.
                  </p>
                )}
              </CardContent>
            </Card>
          )}
        </div>
      ) : (
        /* GBP Monthly Search Keywords Breakdown Tab */
        <Card>
          <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <CardTitle>GBP Search Term Impressions Breakdown</CardTitle>
              <CardDescription>
                Monthly search keywords synced from Google Business Profile Performance API
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative w-56">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
                <input
                  id="reports-keyword-search"
                  type="search"
                  value={keywordSearch}
                  onChange={(e) => setKeywordSearch(e.target.value)}
                  placeholder="Filter search keywords..."
                  className="min-h-8 w-full rounded-[8px] border border-border-input bg-surface pl-8 pr-3 py-1 text-xs text-ink placeholder:text-muted-light"
                />
              </div>
              <select
                aria-label="Filter keywords by location"
                value={keywordLocationId}
                onChange={(e) => setKeywordLocationId(e.target.value)}
                className="min-h-8 rounded-[8px] border border-border-input bg-surface px-2.5 py-1 text-xs text-ink"
              >
                <option value="">All Locations</option>
                {(locations ?? []).map((loc) => (
                  <option key={loc.id} value={loc.id}>
                    {loc.name}
                  </option>
                ))}
              </select>
            </div>
          </CardHeader>
          <CardContent className="p-0">
            {keywordsLoading ? (
              <div className="p-4">
                <SkeletonTable rows={5} />
              </div>
            ) : keywords.length === 0 ? (
              <p className="px-5 py-10 text-center text-xs text-muted">
                No GBP search keyword impressions synced for the current selection. Low-volume keywords below Google privacy thresholds are omitted by the API.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-border-subtle bg-surface-subtle text-muted">
                      <th className="px-4 py-2.5 font-medium">Search Keyword</th>
                      <th className="px-3 py-2.5 font-medium">Location</th>
                      <th className="px-3 py-2.5 font-medium">Month</th>
                      <th className="px-4 py-2.5 text-right font-medium">
                        Impressions
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border-subtle">
                    {keywords.map((kw, idx) => (
                      <tr
                        key={`${kw.locationId}-${kw.monthYear}-${kw.searchKeyword}-${idx}`}
                        className="hover:bg-surface-subtle/60"
                      >
                        <td className="px-4 py-2.5 font-medium text-ink">
                          {kw.searchKeyword}
                          {kw.isThresholded && (
                            <Badge tone="neutral" className="ml-2">
                              Thresholded
                            </Badge>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-ink-secondary">
                          {kw.locationName}
                        </td>
                        <td className="px-3 py-2.5 text-muted">{kw.monthYear}</td>
                        <td className="px-4 py-2.5 text-right tabular-nums font-medium text-ink">
                          {kw.isThresholded
                            ? `<${formatNumber(kw.impressions)}`
                            : formatNumber(kw.impressions)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Create / Edit Report Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingReport ? 'Edit Report Configuration' : 'Create Report'}
        description="Configure report modules, date range, location scope, and automated delivery schedule."
        size="lg"
      >
        <div className="space-y-4">
          <Input
            id="report-title-input"
            label="Report Title"
            value={formTitle}
            onChange={(e) => setFormTitle(e.target.value)}
            placeholder="e.g. Monthly Executive Performance"
          />

          <Input
            id="report-desc-input"
            label="Description (optional)"
            value={formDesc}
            onChange={(e) => setFormDesc(e.target.value)}
            placeholder="Notes for stakeholders"
          />

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Select
              id="report-type-select"
              label="Report Type"
              value={formType}
              onChange={(e) => setFormType(e.target.value as ReportType)}
            >
              {Object.entries(REPORT_TYPE_LABELS).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </Select>

            <Select
              id="report-category-select"
              label="Category"
              value={formCategory}
              onChange={(e) => setFormCategory(e.target.value)}
            >
              {CATEGORY_OPTIONS.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </Select>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Select
              id="report-location-select"
              label="Location Scope"
              value={formLocationId}
              onChange={(e) => setFormLocationId(e.target.value)}
            >
              <option value="">All Authorized Locations</option>
              {(locations ?? []).map((loc) => (
                <option key={loc.id} value={loc.id}>
                  {loc.name}
                </option>
              ))}
            </Select>

            <Select
              id="report-preset-select"
              label="Reporting Period"
              value={formDatePreset}
              onChange={(e) =>
                setFormDatePreset(e.target.value as ReportDatePreset)
              }
            >
              <option value="7d">Last 7 Days</option>
              <option value="28d">Last 28 Days</option>
              <option value="30d">Last 30 Days</option>
              <option value="90d">Last 90 Days</option>
              <option value="custom">Custom Date Range</option>
            </Select>
          </div>

          {formDatePreset === 'custom' && (
            <div className="grid grid-cols-2 gap-3">
              <Input
                id="report-from-date"
                label="From"
                type="date"
                value={formFrom}
                onChange={(e) => setFormFrom(e.target.value)}
              />
              <Input
                id="report-to-date"
                label="To"
                type="date"
                value={formTo}
                onChange={(e) => setFormTo(e.target.value)}
              />
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Select
              id="report-schedule-select"
              label="Schedule Frequency"
              value={formSchedule}
              onChange={(e) =>
                setFormSchedule(e.target.value as ReportScheduleFrequency)
              }
            >
              <option value="NONE">Manual Only</option>
              <option value="ONCE">One-Time Scheduled Run</option>
              <option value="WEEKLY">Weekly</option>
              <option value="MONTHLY">Monthly</option>
            </Select>

            <Select
              id="report-timezone-select"
              label="Schedule Timezone"
              value={formTimezone}
              onChange={(e) => setFormTimezone(e.target.value)}
            >
              {TIMEZONE_OPTIONS.map((tz) => (
                <option key={tz} value={tz}>
                  {tz}
                </option>
              ))}
            </Select>
          </div>

          {formSchedule === 'ONCE' && (
            <Input
              id="report-once-at"
              label="Run At (Local Date/Time)"
              type="datetime-local"
              value={formRunOnceAt}
              onChange={(e) => setFormRunOnceAt(e.target.value)}
            />
          )}

          {(formSchedule === 'WEEKLY' || formSchedule === 'MONTHLY') && (
            <div className="grid grid-cols-2 gap-3">
              {formSchedule === 'WEEKLY' ? (
                <Select
                  id="report-dow-select"
                  label="Day of Week"
                  value={String(formDow)}
                  onChange={(e) => setFormDow(Number(e.target.value))}
                >
                  <option value="0">Sunday</option>
                  <option value="1">Monday</option>
                  <option value="2">Tuesday</option>
                  <option value="3">Wednesday</option>
                  <option value="4">Thursday</option>
                  <option value="5">Friday</option>
                  <option value="6">Saturday</option>
                </Select>
              ) : (
                <Select
                  id="report-dom-select"
                  label="Day of Month"
                  value={String(formDom)}
                  onChange={(e) => setFormDom(Number(e.target.value))}
                >
                  {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => (
                    <option key={d} value={String(d)}>
                      Day {d}
                    </option>
                  ))}
                </Select>
              )}

              <Select
                id="report-hour-select"
                label="Run Hour"
                value={String(formHour)}
                onChange={(e) => setFormHour(Number(e.target.value))}
              >
                {Array.from({ length: 24 }, (_, h) => (
                  <option key={h} value={String(h)}>
                    {String(h).padStart(2, '0')}:00
                  </option>
                ))}
              </Select>
            </div>
          )}

          {!editingReport && (
            <label className="inline-flex items-center gap-2 text-xs text-ink cursor-pointer">
              <input
                type="checkbox"
                checked={formGenerateNow}
                onChange={(e) => setFormGenerateNow(e.target.checked)}
              />
              Generate initial report snapshot immediately
            </label>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setModalOpen(false)}
            >
              Cancel
            </Button>
            <Button
              variant="primary"
              size="sm"
              isLoading={formBusy}
              onClick={() => void handleSaveReport()}
            >
              {editingReport ? 'Save Changes' : 'Create Report'}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

function MiniStat({
  label,
  value,
  icon: Icon,
}: {
  label: string;
  value: string;
  icon: typeof Globe;
}) {
  return (
    <div className="rounded-[9px] border border-border-subtle bg-surface-subtle p-3">
      <div className="flex items-center justify-between gap-1 text-[11px] text-muted">
        <span className="truncate">{label}</span>
        <Icon className="h-3.5 w-3.5 shrink-0 text-primary-ink" />
      </div>
      <p className="mt-1 text-sm font-semibold text-ink tabular-nums">{value}</p>
    </div>
  );
}
