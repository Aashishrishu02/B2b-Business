import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  CalendarClock,
  CheckCircle2,
  Download,
  Edit3,
  Globe,
  Laptop,
  MapPin,
  Minus,
  Play,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  Smartphone,
  Target,
  Trash2,
  TrendingUp,
} from 'lucide-react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { extractApiError } from '../../api/errors';
import {
  rankingApi,
  type RankingScopeMode,
  type SaveRankingProjectPayload,
} from '../../api/ranking.api';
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
import { Pagination } from '../../components/ui/Pagination';
import { useToast } from '../../components/ui/toast-context';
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
  RankingCheckFrequency,
  RankingDeviceType,
  RankingProjectDetailResponse,
  RankingProjectListResponse,
  RankingProjectSummary,
  RankingTaskStatus,
} from '../../types/ranking';

const GOOGLE_REGIONS = [
  'google.com',
  'google.co.uk',
  'google.ca',
  'google.com.au',
  'google.co.in',
  'google.de',
  'google.fr',
];

const LANGUAGE_OPTIONS = [
  { value: 'en', label: 'English (en)' },
  { value: 'es', label: 'Spanish (es)' },
  { value: 'fr', label: 'French (fr)' },
  { value: 'de', label: 'German (de)' },
  { value: 'pt', label: 'Portuguese (pt)' },
];

const COUNTRY_OPTIONS = [
  { value: 'us', label: 'United States (us)' },
  { value: 'gb', label: 'United Kingdom (gb)' },
  { value: 'ca', label: 'Canada (ca)' },
  { value: 'au', label: 'Australia (au)' },
  { value: 'in', label: 'India (in)' },
  { value: 'de', label: 'Germany (de)' },
  { value: 'fr', label: 'France (fr)' },
];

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

const FREQUENCY_LABELS: Record<RankingCheckFrequency, string> = {
  MANUAL: 'Manual Only',
  DAILY: 'Daily',
  WEEKLY: 'Weekly',
  MONTHLY: 'Monthly',
};

function taskStatusTone(
  status: RankingTaskStatus | null | undefined,
): 'success' | 'warning' | 'danger' | 'info' | 'neutral' {
  switch (status) {
    case 'COMPLETED':
      return 'success';
    case 'PARTIAL':
    case 'PROVIDER_UNCONFIGURED':
      return 'warning';
    case 'FAILED':
      return 'danger';
    case 'QUEUED':
    case 'RUNNING':
      return 'info';
    default:
      return 'neutral';
  }
}

function taskStatusLabel(status: RankingTaskStatus | null | undefined): string {
  switch (status) {
    case 'COMPLETED':
      return 'Completed';
    case 'PARTIAL':
      return 'Partial';
    case 'FAILED':
      return 'Failed';
    case 'QUEUED':
      return 'Queued';
    case 'RUNNING':
      return 'Running';
    case 'PROVIDER_UNCONFIGURED':
      return 'Provider Required';
    default:
      return 'Not Checked';
  }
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

function parseKeywordsInput(raw: string): string[] {
  const tokens = raw
    .split(/[\n,]+/)
    .map((item) => item.trim())
    .filter(Boolean);
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const t of tokens) {
    const k = t.toLowerCase();
    if (!seen.has(k)) {
      seen.add(k);
      unique.push(t);
    }
  }
  return unique;
}

export function RankingPage() {
  const toast = useToast();
  const { activeOrg } = useAuth();
  const { admin, activeBusinessId, activeBusiness } = usePlatformAuth();

  const mode: RankingScopeMode = admin ? 'platform' : 'tenant';
  const organizationId = admin
    ? activeBusinessId
    : (activeOrg?.organization.id ?? null);

  const canView = admin
    ? hasPlatformPermission(admin, PERMISSION_KEYS.RANKING_VIEW)
    : hasTenantPermission(
        activeOrg?.membership?.effectivePermissions,
        PERMISSION_KEYS.RANKING_VIEW,
      );

  const canManage = admin
    ? hasPlatformPermission(admin, PERMISSION_KEYS.RANKING_MANAGE_KEYWORDS)
    : hasTenantPermission(
        activeOrg?.membership?.effectivePermissions,
        PERMISSION_KEYS.RANKING_MANAGE_KEYWORDS,
      );

  const canExport = admin
    ? hasPlatformPermission(admin, PERMISSION_KEYS.RANKING_EXPORT)
    : hasTenantPermission(
        activeOrg?.membership?.effectivePermissions,
        PERMISSION_KEYS.RANKING_EXPORT,
      );

  const { data: locations } = useBusinessLocations(
    organizationId ?? '',
    mode === 'tenant',
  );

  // Scoped selection so business switching resets safely without synchronous effect setState
  const [selectedState, setSelectedState] = useState<{
    orgId: string | null;
    id: string | null;
  }>({ orgId: null, id: null });
  const selectedProjectId =
    selectedState.orgId === organizationId ? selectedState.id : null;
  const setSelectedProjectId = (id: string | null) =>
    setSelectedState({ orgId: organizationId, id });

  // Filters & Pagination
  const [searchTerm, setSearchTerm] = useState('');
  const [filterLocationId, setFilterLocationId] = useState('');
  const [filterDevice, setFilterDevice] = useState<'' | RankingDeviceType>('');
  const [filterFrequency, setFilterFrequency] = useState<
    '' | RankingCheckFrequency
  >('');
  const [filterStatus, setFilterStatus] = useState<'' | RankingTaskStatus>('');
  const [page, setPage] = useState(1);
  const pageSize = 8;

  // Data state
  const [listData, setListData] = useState<RankingProjectListResponse | null>(
    null,
  );
  const [listLoading, setListLoading] = useState(false);
  const [listError, setListError] = useState<string | null>(null);

  const [detailDays, setDetailDays] = useState<'7d' | '30d' | '90d'>('30d');
  const [trendMetric, setTrendMetric] = useState<'avgPosition' | 'top10Count'>(
    'avgPosition',
  );
  const [detailData, setDetailData] =
    useState<RankingProjectDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [checkNotice, setCheckNotice] = useState<string | null>(null);

  // Create/Edit Project Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editingProject, setEditingProject] =
    useState<RankingProjectSummary | null>(null);
  const [formProjectName, setFormProjectName] = useState('');
  const [formBusinessType, setFormBusinessType] = useState('Local Business');
  const [formDomain, setFormDomain] = useState('');
  const [formLocationId, setFormLocationId] = useState('');
  const [formSearchLocation, setFormSearchLocation] = useState('');
  const [formGoogleRegion, setFormGoogleRegion] = useState('google.com');
  const [formLanguageCode, setFormLanguageCode] = useState('en');
  const [formCountryCode, setFormCountryCode] = useState('us');
  const [formDeviceType, setFormDeviceType] =
    useState<RankingDeviceType>('MOBILE');
  const [formFrequency, setFormFrequency] =
    useState<RankingCheckFrequency>('WEEKLY');
  const [formTimezone, setFormTimezone] = useState('UTC');
  const [formInitialKeywords, setFormInitialKeywords] = useState('');
  const [formBusy, setFormBusy] = useState(false);

  // Delete confirmation modal
  const [deleteTarget, setDeleteTarget] =
    useState<RankingProjectSummary | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  // Add keywords & actions
  const [newKeywordsInput, setNewKeywordsInput] = useState('');
  const [keywordsBusy, setKeywordsBusy] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const lockRef = useRef(false);

  const loadProjects = useCallback(async () => {
    if (!organizationId || !canView) return;
    setListLoading(true);
    setListError(null);
    try {
      const res = await rankingApi.listProjects(mode, organizationId, {
        ...(filterLocationId ? { locationId: filterLocationId } : {}),
        ...(filterDevice ? { deviceType: filterDevice } : {}),
        ...(filterFrequency ? { checkFrequency: filterFrequency } : {}),
        ...(filterStatus ? { status: filterStatus } : {}),
        ...(searchTerm.trim() ? { search: searchTerm.trim() } : {}),
        page,
        limit: pageSize,
      });
      setListData(res);
    } catch (err) {
      setListError(extractApiError(err).message);
    } finally {
      setListLoading(false);
    }
  }, [
    canView,
    filterDevice,
    filterFrequency,
    filterLocationId,
    filterStatus,
    mode,
    organizationId,
    page,
    searchTerm,
  ]);

  const effectiveSelectedId = useMemo(() => {
    if (selectedProjectId) return selectedProjectId;
    return listData?.projects[0]?.id ?? null;
  }, [listData, selectedProjectId]);

  const loadProjectDetail = useCallback(
    async (projectId: string) => {
      if (!organizationId || !canView || !projectId) return;
      setDetailLoading(true);
      try {
        const res = await rankingApi.getProjectDetail(
          mode,
          organizationId,
          projectId,
          detailDays,
        );
        setDetailData(res);
      } catch (err) {
        toast.error(extractApiError(err).message);
        setDetailData(null);
      } finally {
        setDetailLoading(false);
      }
    },
    [canView, detailDays, mode, organizationId, toast],
  );

  useEffect(() => {
    const timer = Promise.resolve().then(() => loadProjects());
    void timer;
  }, [loadProjects]);

  useEffect(() => {
    if (!effectiveSelectedId || !canView) return;
    const timer = Promise.resolve().then(() =>
      loadProjectDetail(effectiveSelectedId),
    );
    void timer;
  }, [canView, effectiveSelectedId, loadProjectDetail]);

  const openCreateModal = () => {
    setEditingProject(null);
    setFormProjectName('');
    setFormBusinessType('Local Business');
    setFormDomain('');
    setFormLocationId(locations?.[0]?.id ?? '');
    setFormSearchLocation('');
    setFormGoogleRegion('google.com');
    setFormLanguageCode('en');
    setFormCountryCode('us');
    setFormDeviceType('MOBILE');
    setFormFrequency('WEEKLY');
    setFormTimezone('UTC');
    setFormInitialKeywords('');
    setModalOpen(true);
  };

  const openEditModal = (project: RankingProjectSummary) => {
    setEditingProject(project);
    setFormProjectName(project.projectName);
    setFormBusinessType(project.businessType);
    setFormDomain(project.websiteDomain);
    setFormLocationId(project.locationId ?? '');
    setFormSearchLocation(project.searchLocation);
    setFormGoogleRegion(project.googleRegion);
    setFormLanguageCode(project.languageCode);
    setFormCountryCode(project.countryCode);
    setFormDeviceType(project.deviceType);
    setFormFrequency(project.checkFrequency);
    setFormTimezone(project.timezone);
    setFormInitialKeywords('');
    setModalOpen(true);
  };

  const handleSaveProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organizationId || lockRef.current) return;
    if (
      !formProjectName.trim() ||
      !formBusinessType.trim() ||
      !formDomain.trim() ||
      !formSearchLocation.trim()
    ) {
      toast.error('Please fill in project name, business type, domain, and search location.');
      return;
    }

    lockRef.current = true;
    setFormBusy(true);
    try {
      const basePayload: SaveRankingProjectPayload = {
        projectName: formProjectName.trim(),
        businessType: formBusinessType.trim(),
        websiteDomain: formDomain.trim(),
        locationId: formLocationId || null,
        searchLocation: formSearchLocation.trim(),
        googleRegion: formGoogleRegion,
        languageCode: formLanguageCode,
        countryCode: formCountryCode,
        deviceType: formDeviceType,
        checkFrequency: formFrequency,
        timezone: formTimezone,
      };

      if (editingProject) {
        const updated = await rankingApi.updateProject(
          mode,
          organizationId,
          editingProject.id,
          basePayload,
        );
        toast.success('Ranking project updated.');
        setDetailData(updated);
        setSelectedProjectId(updated.project.id);
      } else {
        const initialKeywords = parseKeywordsInput(formInitialKeywords);
        const created = await rankingApi.createProject(mode, organizationId, {
          ...basePayload,
          ...(initialKeywords.length > 0 ? { keywords: initialKeywords } : {}),
        });
        toast.success('Ranking project created.');
        setDetailData(created);
        setSelectedProjectId(created.project.id);
      }

      setModalOpen(false);
      await loadProjects();
    } catch (err) {
      toast.error(extractApiError(err).message);
    } finally {
      lockRef.current = false;
      setFormBusy(false);
    }
  };

  const handleDeleteProject = async () => {
    if (!organizationId || !deleteTarget || lockRef.current) return;
    lockRef.current = true;
    setDeleteBusy(true);
    try {
      await rankingApi.deleteProject(mode, organizationId, deleteTarget.id);
      toast.success(`Deleted "${deleteTarget.projectName}".`);
      if (effectiveSelectedId === deleteTarget.id) {
        setSelectedProjectId(null);
        setDetailData(null);
      }
      setDeleteTarget(null);
      await loadProjects();
    } catch (err) {
      toast.error(extractApiError(err).message);
    } finally {
      lockRef.current = false;
      setDeleteBusy(false);
    }
  };

  const handleAddKeywords = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organizationId || !effectiveSelectedId || lockRef.current) return;
    const parsed = parseKeywordsInput(newKeywordsInput);
    if (parsed.length === 0) {
      toast.error('Enter one or more keywords separated by commas or new lines.');
      return;
    }

    lockRef.current = true;
    setKeywordsBusy(true);
    try {
      await rankingApi.addKeywords(
        mode,
        organizationId,
        effectiveSelectedId,
        parsed,
      );
      setNewKeywordsInput('');
      toast.success(`Added ${parsed.length} keyword${parsed.length > 1 ? 's' : ''}.`);
      await Promise.all([
        loadProjectDetail(effectiveSelectedId),
        loadProjects(),
      ]);
    } catch (err) {
      toast.error(extractApiError(err).message);
    } finally {
      lockRef.current = false;
      setKeywordsBusy(false);
    }
  };

  const handleRemoveKeyword = async (keywordId: string, label: string) => {
    if (!organizationId || !effectiveSelectedId || lockRef.current) return;
    lockRef.current = true;
    setActionBusy(true);
    try {
      await rankingApi.removeKeyword(
        mode,
        organizationId,
        effectiveSelectedId,
        keywordId,
      );
      toast.success(`Removed "${label}".`);
      await Promise.all([
        loadProjectDetail(effectiveSelectedId),
        loadProjects(),
      ]);
    } catch (err) {
      toast.error(extractApiError(err).message);
    } finally {
      lockRef.current = false;
      setActionBusy(false);
    }
  };

  const handleTriggerCheck = async () => {
    if (!organizationId || !effectiveSelectedId || lockRef.current) return;
    lockRef.current = true;
    setActionBusy(true);
    setCheckNotice(null);
    try {
      await rankingApi.triggerCheck(mode, organizationId, effectiveSelectedId);
      toast.success('Rank check queued.');
      await Promise.all([
        loadProjectDetail(effectiveSelectedId),
        loadProjects(),
      ]);
    } catch (err) {
      const apiErr = extractApiError(err);
      setCheckNotice(apiErr.message);
      toast.error(apiErr.message);
    } finally {
      lockRef.current = false;
      setActionBusy(false);
    }
  };

  const handleExportCsv = async () => {
    if (!organizationId || !detailData || lockRef.current) return;
    lockRef.current = true;
    setActionBusy(true);
    try {
      const slug = detailData.project.projectName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '');
      await rankingApi.downloadExportCsv(
        mode,
        organizationId,
        detailData.project.id,
        `${slug || 'ranking-project'}-keywords`,
      );
      toast.success('Keyword ranking CSV downloaded.');
    } catch (err) {
      toast.error(extractApiError(err).message);
    } finally {
      lockRef.current = false;
      setActionBusy(false);
    }
  };

  const summaryStats = useMemo(() => {
    const projects = listData?.projects ?? [];
    const totalProjects = listData?.pagination.totalItems ?? projects.length;
    const totalKeywords = projects.reduce((sum, p) => sum + p.keywordCount, 0);
    const totalTop10 = projects.reduce((sum, p) => sum + p.top10Count, 0);
    const avgs = projects
      .map((p) => p.averagePosition)
      .filter((v): v is number => typeof v === 'number');
    const overallAvg =
      avgs.length > 0
        ? Math.round((avgs.reduce((a, b) => a + b, 0) / avgs.length) * 10) / 10
        : null;
    return {
      totalProjects,
      totalKeywords,
      totalTop10,
      overallAvg,
    };
  }, [listData]);

  const axisColor = 'var(--chart-tick)';
  const gridColor = 'var(--chart-grid)';
  const tooltipBg = 'var(--chart-tooltip-bg)';
  const tooltipBorder = 'var(--chart-tooltip-border)';

  if (!organizationId) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Local Search Ranking"
          description="Select a business workspace to track Google Search & local keyword positions."
        />
        <Alert tone="info" title="No business selected">
          Choose an active business from the workspace switcher to manage ranking projects.
        </Alert>
      </div>
    );
  }

  if (!canView) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Local Search Ranking"
          description="Monitor organic Google SERP and local pack keyword positions across locations."
        />
        <Alert tone="error" title="Permission required">
          You do not have permission (ranking.view) to access Local Search Ranking for this business.
        </Alert>
      </div>
    );
  }

  const providerStatus =
    detailData?.providerStatus ?? listData?.providerStatus ?? null;
  const maxProjects = listData?.limits.maxProjectsPerOrg ?? 25;
  const maxKeywords = listData?.limits.maxKeywordsPerProject ?? 50;
  const selectedSummary = detailData?.project ?? null;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Local Search Ranking"
        description={
          mode === 'platform' && activeBusiness
            ? `Keyword ranking projects for ${activeBusiness.name}`
            : 'Track Google organic & local pack positions by region, language, device, and location.'
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                void loadProjects();
                if (effectiveSelectedId) {
                  void loadProjectDetail(effectiveSelectedId);
                }
              }}
              disabled={listLoading || detailLoading}
            >
              <RefreshCw
                className={cn(
                  'h-3.5 w-3.5',
                  (listLoading || detailLoading) && 'animate-spin',
                )}
              />
              Refresh
            </Button>
            {canManage ? (
              <Button
                variant="primary"
                size="sm"
                onClick={openCreateModal}
              >
                <Plus className="h-3.5 w-3.5" />
                New Project
              </Button>
            ) : null}
          </div>
        }
      />

      {/* Provider Status Banner */}
      {providerStatus ? (
        providerStatus.mode === 'PAUSED' ? (
          <Alert tone="warning" title="Rank checks paused">{providerStatus.reason}</Alert>
        ) : providerStatus.mode === 'UNCONFIGURED' ? (
          <Alert
            tone="warning"
            title="Rank-Tracking Provider Not Configured"
          >
            {`${providerStatus.reason} You can organize projects, target domains, geo settings, and keywords now — automated live SERP checks will run once provider credentials are enabled.`}
          </Alert>
        ) : (
          <Alert
            tone={providerStatus.mode === 'LIVE' ? 'success' : 'info'}
            title={`Provider configured: ${providerStatus.provider}`}
          >
            {providerStatus.reason}
          </Alert>
        )
      ) : null}

      {/* Summary KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardContent className="flex items-center justify-between pt-5">
            <div>
              <p className="text-xs font-medium text-muted">Ranking Projects</p>
              <p className="mt-1 text-2xl font-semibold text-ink tabular-nums">
                {summaryStats.totalProjects}
                <span className="ml-1 text-xs font-normal text-muted">
                  / {maxProjects}
                </span>
              </p>
            </div>
            <div className="flex h-10 w-10 items-center justify-center rounded-[10px] bg-primary/10 text-primary-ink">
              <Target className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="flex items-center justify-between pt-5">
            <div>
              <p className="text-xs font-medium text-muted">Tracked Keywords</p>
              <p className="mt-1 text-2xl font-semibold text-ink tabular-nums">
                {summaryStats.totalKeywords}
              </p>
            </div>
            <div className="flex h-10 w-10 items-center justify-center rounded-[10px] bg-success/10 text-success-ink">
              <Search className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="flex items-center justify-between pt-5">
            <div>
              <p className="text-xs font-medium text-muted">Average Position</p>
              <p className="mt-1 text-2xl font-semibold text-ink tabular-nums">
                {summaryStats.overallAvg !== null
                  ? `#${summaryStats.overallAvg}`
                  : '—'}
              </p>
            </div>
            <div className="flex h-10 w-10 items-center justify-center rounded-[10px] bg-warning/10 text-warning-ink">
              <TrendingUp className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="flex items-center justify-between pt-5">
            <div>
              <p className="text-xs font-medium text-muted">Top 10 Keywords</p>
              <p className="mt-1 text-2xl font-semibold text-ink tabular-nums">
                {summaryStats.totalTop10}
              </p>
            </div>
            <div className="flex h-10 w-10 items-center justify-center rounded-[10px] bg-primary/10 text-primary-ink">
              <CheckCircle2 className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Filters Bar */}
      <Card>
        <CardContent className="grid grid-cols-1 gap-3 py-3.5 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-6">
          <div className="relative min-w-0 sm:col-span-2 lg:col-span-2">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
            <input
              id="ranking-search-input"
              type="search"
              value={searchTerm}
              onChange={(e) => {
                setSearchTerm(e.target.value);
                setPage(1);
              }}
              placeholder="Search projects, domains, or cities..."
              aria-label="Search ranking projects"
              className="min-h-8 w-full rounded-[8px] border border-border-input bg-surface pl-8 pr-3 py-1 text-xs text-ink placeholder:text-muted-light focus:border-primary focus:outline-none"
            />
          </div>

          <select
            aria-label="Filter by location"
            value={filterLocationId}
            onChange={(e) => {
              setFilterLocationId(e.target.value);
              setPage(1);
            }}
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
            aria-label="Filter by device"
            value={filterDevice}
            onChange={(e) => {
              setFilterDevice(e.target.value as '' | RankingDeviceType);
              setPage(1);
            }}
            className="min-h-8 min-w-0 w-full rounded-[8px] border border-border-input bg-surface px-2.5 py-1 text-xs text-ink"
          >
            <option value="">All Devices</option>
            <option value="MOBILE">Mobile</option>
            <option value="DESKTOP">Desktop</option>
          </select>

          <select
            aria-label="Filter by check schedule"
            value={filterFrequency}
            onChange={(e) => {
              setFilterFrequency(e.target.value as '' | RankingCheckFrequency);
              setPage(1);
            }}
            className="min-h-8 min-w-0 w-full rounded-[8px] border border-border-input bg-surface px-2.5 py-1 text-xs text-ink"
          >
            <option value="">All Schedules</option>
            <option value="MANUAL">Manual</option>
            <option value="DAILY">Daily</option>
            <option value="WEEKLY">Weekly</option>
            <option value="MONTHLY">Monthly</option>
          </select>

          <select
            aria-label="Filter by check status"
            value={filterStatus}
            onChange={(e) => {
              setFilterStatus(e.target.value as '' | RankingTaskStatus);
              setPage(1);
            }}
            className="min-h-8 min-w-0 w-full rounded-[8px] border border-border-input bg-surface px-2.5 py-1 text-xs text-ink"
          >
            <option value="">All Statuses</option>
            <option value="COMPLETED">Completed</option>
            <option value="PARTIAL">Partial</option>
            <option value="PROVIDER_UNCONFIGURED">Provider Required</option>
            <option value="QUEUED">Queued</option>
            <option value="RUNNING">Running</option>
            <option value="FAILED">Failed</option>
          </select>
        </CardContent>
      </Card>

      {listError ? (
        <Alert tone="error" title="Error loading projects">
          {listError}
        </Alert>
      ) : null}

      {/* Main Split Workspace: Directory + Selected Project Details */}
      {listLoading && !listData ? (
        <PageSkeleton />
      ) : (listData?.projects.length ?? 0) === 0 ? (
        <EmptyState
          icon={Target}
          title="No ranking projects found"
          description={
            searchTerm || filterLocationId || filterDevice || filterFrequency || filterStatus
              ? 'Try clearing your active search or filters to view all projects.'
              : 'Create your first local search ranking project to track organic Google SERP and local pack positions.'
          }
          action={
            canManage ? (
              <Button variant="primary" size="sm" onClick={openCreateModal}>
                <Plus className="h-3.5 w-3.5" />
                Create Ranking Project
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left Column: Project Directory */}
          <Card className="lg:col-span-4">
            <CardHeader>
              <CardTitle>Projects Directory</CardTitle>
              <CardDescription>
                Select a project to inspect tracked keywords and historical rank trends.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-2.5 p-4 pt-0">
              {listData?.projects.map((proj) => {
                const isSelected = proj.id === effectiveSelectedId;
                return (
                  <button
                    key={proj.id}
                    type="button"
                    onClick={() => {
                      setSelectedProjectId(proj.id);
                      setCheckNotice(null);
                    }}
                    className={cn(
                      'w-full rounded-[10px] border p-3.5 text-left transition-colors',
                      isSelected
                        ? 'border-primary bg-primary/5 ring-1 ring-primary/30'
                        : 'border-border-subtle bg-surface hover:border-border-input hover:bg-surface-muted',
                    )}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-ink">
                          {proj.projectName}
                        </p>
                        <p className="mt-0.5 truncate text-xs text-muted">
                          {proj.websiteDomain} · {proj.businessType}
                        </p>
                      </div>
                      <Badge tone={taskStatusTone(proj.lastTaskStatus)}>
                        {taskStatusLabel(proj.lastTaskStatus)}
                      </Badge>
                    </div>

                    <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted">
                      <span className="inline-flex items-center gap-1">
                        {proj.deviceType === 'MOBILE' ? (
                          <Smartphone className="h-3 w-3" />
                        ) : (
                          <Laptop className="h-3 w-3" />
                        )}
                        {proj.deviceType}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="h-3 w-3" />
                        {proj.searchLocation}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <CalendarClock className="h-3 w-3" />
                        {FREQUENCY_LABELS[proj.checkFrequency]}
                      </span>
                    </div>

                    <div className="mt-2.5 flex items-center justify-between border-t border-border-subtle pt-2 text-xs">
                      <span className="text-muted tabular-nums">
                        {proj.keywordCount} keywords
                      </span>
                      <span className="font-medium text-ink tabular-nums">
                        Avg:{' '}
                        {proj.averagePosition !== null
                          ? `#${proj.averagePosition}`
                          : '—'}
                      </span>
                    </div>
                  </button>
                );
              })}

              {listData ? (
                <Pagination
                  page={listData.pagination.page}
                  totalPages={listData.pagination.totalPages}
                  totalItems={listData.pagination.totalItems}
                  pageSize={listData.pagination.limit}
                  onPageChange={(next) => setPage(next)}
                />
              ) : null}
            </CardContent>
          </Card>

          {/* Right Column: Selected Project Detail, Trend Chart & Keyword Table */}
          <div className="space-y-6 lg:col-span-8">
            {detailLoading && !detailData ? (
              <Card>
                <CardContent className="p-6">
                  <SkeletonTable rows={5} />
                </CardContent>
              </Card>
            ) : selectedSummary && detailData ? (
              <>
                {/* Project Header Card */}
                <Card>
                  <CardHeader>
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <CardTitle>{selectedSummary.projectName}</CardTitle>
                          <Badge tone="neutral">
                            {selectedSummary.businessType}
                          </Badge>
                          <Badge tone={taskStatusTone(selectedSummary.lastTaskStatus)}>
                            {taskStatusLabel(selectedSummary.lastTaskStatus)}
                          </Badge>
                        </div>
                        <CardDescription className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                          <span className="inline-flex items-center gap-1">
                            <Globe className="h-3.5 w-3.5" />
                            {selectedSummary.websiteDomain} ({selectedSummary.googleRegion} ·{' '}
                            {selectedSummary.languageCode.toUpperCase()}/
                            {selectedSummary.countryCode.toUpperCase()})
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <MapPin className="h-3.5 w-3.5" />
                            {selectedSummary.searchLocation}
                          </span>
                          {selectedSummary.locationName ? (
                            <span>Location: {selectedSummary.locationName}</span>
                          ) : null}
                        </CardDescription>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {canManage ? (
                          <Button
                            variant="primary"
                            size="sm"
                            disabled={actionBusy}
                            onClick={handleTriggerCheck}
                          >
                            <Play className="h-3.5 w-3.5" />
                            Run Rank Check
                          </Button>
                        ) : null}
                        {canExport ? (
                          <Button
                            variant="secondary"
                            size="sm"
                            disabled={actionBusy}
                            onClick={handleExportCsv}
                          >
                            <Download className="h-3.5 w-3.5" />
                            Export CSV
                          </Button>
                        ) : null}
                        {canManage ? (
                          <>
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={() => openEditModal(selectedSummary)}
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                              Edit
                            </Button>
                            <Button
                              variant="danger"
                              size="sm"
                              onClick={() => setDeleteTarget(selectedSummary)}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              Delete
                            </Button>
                          </>
                        ) : null}
                      </div>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    {checkNotice ? (
                      <Alert tone="warning" title="Rank Check Unavailable">
                        {checkNotice}
                      </Alert>
                    ) : null}

                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                      <div className="rounded-[8px] border border-border-subtle bg-surface-muted/50 p-3">
                        <p className="text-[11px] text-muted">Keywords</p>
                        <p className="mt-1 text-lg font-semibold text-ink tabular-nums">
                          {selectedSummary.keywordCount} / {maxKeywords}
                        </p>
                      </div>
                      <div className="rounded-[8px] border border-border-subtle bg-surface-muted/50 p-3">
                        <p className="text-[11px] text-muted">Avg Position</p>
                        <p className="mt-1 text-lg font-semibold text-ink tabular-nums">
                          {selectedSummary.averagePosition !== null
                            ? `#${selectedSummary.averagePosition}`
                            : '—'}
                        </p>
                      </div>
                      <div className="rounded-[8px] border border-border-subtle bg-surface-muted/50 p-3">
                        <p className="text-[11px] text-muted">Top 3 / Top 10</p>
                        <p className="mt-1 text-lg font-semibold text-ink tabular-nums">
                          {selectedSummary.top3Count} / {selectedSummary.top10Count}
                        </p>
                      </div>
                      <div className="rounded-[8px] border border-border-subtle bg-surface-muted/50 p-3">
                        <p className="text-[11px] text-muted">Schedule</p>
                        <p className="mt-1 text-xs font-medium text-ink">
                          {FREQUENCY_LABELS[selectedSummary.checkFrequency]}
                        </p>
                        <p className="mt-0.5 text-[11px] text-muted">
                          Last: {formatDateTime(selectedSummary.lastCheckedAt)}
                        </p>
                      </div>
                    </div>
                  </CardContent>
                </Card>

                {/* Historical Ranking Trend Chart */}
                <Card>
                  <CardHeader>
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                      <div>
                        <CardTitle>Historical Ranking Trend</CardTitle>
                        <CardDescription>
                          {trendMetric === 'avgPosition'
                            ? 'Daily average Google position (lower rank number is better).'
                            : 'Number of tracked keywords ranking inside the Top 10.'}
                        </CardDescription>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <div className="inline-flex rounded-[8px] border border-border-input bg-surface p-0.5">
                          {(['7d', '30d', '90d'] as const).map((preset) => (
                            <button
                              key={preset}
                              type="button"
                              onClick={() => setDetailDays(preset)}
                              className={cn(
                                'rounded-[6px] px-2.5 py-1 text-xs font-medium uppercase transition-colors',
                                detailDays === preset
                                  ? 'bg-primary text-white'
                                  : 'text-muted hover:text-ink',
                              )}
                            >
                              {preset}
                            </button>
                          ))}
                        </div>
                        <div className="inline-flex rounded-[8px] border border-border-input bg-surface p-0.5">
                          <button
                            type="button"
                            onClick={() => setTrendMetric('avgPosition')}
                            className={cn(
                              'rounded-[6px] px-2.5 py-1 text-xs font-medium transition-colors',
                              trendMetric === 'avgPosition'
                                ? 'bg-surface-muted text-ink'
                                : 'text-muted hover:text-ink',
                            )}
                          >
                            Avg Position
                          </button>
                          <button
                            type="button"
                            onClick={() => setTrendMetric('top10Count')}
                            className={cn(
                              'rounded-[6px] px-2.5 py-1 text-xs font-medium transition-colors',
                              trendMetric === 'top10Count'
                                ? 'bg-surface-muted text-ink'
                                : 'text-muted hover:text-ink',
                            )}
                          >
                            Top 10 Count
                          </button>
                        </div>
                      </div>
                    </div>
                  </CardHeader>
                  <CardContent>
                    {detailData.trendSeries.length === 0 ? (
                      <div className="flex h-56 flex-col items-center justify-center rounded-[10px] border border-dashed border-border-subtle bg-surface-muted/30 p-6 text-center">
                        <Activity className="h-6 w-6 text-muted" />
                        <p className="mt-2 text-sm font-medium text-ink">
                          No ranking history recorded yet
                        </p>
                        <p className="mt-1 max-w-md text-xs text-muted">
                          Historical ranking snapshots will appear here after rank checks are completed with a configured provider.
                        </p>
                      </div>
                    ) : (
                      <div className="h-64 w-full min-w-0">
                        <ResponsiveContainer width="100%" height={240} minWidth={0}>
                          <LineChart data={detailData.trendSeries}>
                            <CartesianGrid
                              strokeDasharray="3 3"
                              stroke={gridColor}
                              vertical={false}
                            />
                            <XAxis
                              dataKey="date"
                              tick={{ fontSize: 11, fill: axisColor }}
                              axisLine={{ stroke: gridColor }}
                              tickLine={false}
                            />
                            <YAxis
                              reversed={trendMetric === 'avgPosition'}
                              allowDecimals={trendMetric === 'avgPosition'}
                              tick={{ fontSize: 11, fill: axisColor }}
                              axisLine={false}
                              tickLine={false}
                            />
                            <Tooltip
                              contentStyle={{
                                backgroundColor: tooltipBg,
                                borderColor: tooltipBorder,
                                borderRadius: '8px',
                                fontSize: '12px',
                              }}
                            />
                            <Line
                              type="monotone"
                              dataKey={
                                trendMetric === 'avgPosition'
                                  ? 'averagePosition'
                                  : 'top10Count'
                              }
                              name={
                                trendMetric === 'avgPosition'
                                  ? 'Average Position'
                                  : 'Top 10 Keywords'
                              }
                              stroke={
                                trendMetric === 'avgPosition'
                                  ? 'var(--chart-brand)'
                                  : 'var(--chart-green)'
                              }
                              strokeWidth={2.5}
                              dot={{ r: 3 }}
                              connectNulls
                            />
                          </LineChart>
                        </ResponsiveContainer>
                      </div>
                    )}
                  </CardContent>
                </Card>

                {/* Keyword Management & Ranking Table */}
                <Card>
                  <CardHeader>
                    <CardTitle>Tracked Keywords</CardTitle>
                    <CardDescription>
                      Manage target search terms and compare current vs previous Google rankings.
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    {canManage ? (
                      <form
                        onSubmit={handleAddKeywords}
                        className="flex flex-col gap-2 sm:flex-row"
                      >
                        <input
                          type="text"
                          value={newKeywordsInput}
                          onChange={(e) => setNewKeywordsInput(e.target.value)}
                          placeholder="Add keywords (comma-separated, e.g. brunch austin, patio restaurant)..."
                          aria-label="Add target keywords"
                          className="min-h-9 flex-1 rounded-[8px] border border-border-input bg-surface px-3 py-1.5 text-xs text-ink placeholder:text-muted-light focus:border-primary focus:outline-none"
                        />
                        <Button
                          type="submit"
                          variant="primary"
                          size="sm"
                          disabled={keywordsBusy}
                        >
                          <Plus className="h-3.5 w-3.5" />
                          {keywordsBusy ? 'Adding...' : 'Add Keywords'}
                        </Button>
                      </form>
                    ) : null}

                    {detailData.keywords.length === 0 ? (
                      <EmptyState
                        icon={Search}
                        title="No keywords tracked yet"
                        description="Add target local search keywords above to start tracking positions for this business domain."
                      />
                    ) : (
                      <div className="overflow-x-auto rounded-[10px] border border-border-subtle">
                        <table className="min-w-full divide-y divide-border-subtle text-left text-xs">
                          <thead className="bg-surface-muted/70 text-[11px] font-semibold uppercase tracking-wide text-muted">
                            <tr>
                              <th className="px-3.5 py-2.5">Keyword</th>
                              <th className="px-3.5 py-2.5 text-right">Current</th>
                              <th className="px-3.5 py-2.5 text-right">Previous</th>
                              <th className="px-3.5 py-2.5 text-right">Change</th>
                              <th className="px-3.5 py-2.5 text-right">Best</th>
                              <th className="px-3.5 py-2.5 text-right">Local Pack</th>
                              <th className="px-3.5 py-2.5">Matched URL</th>
                              {canManage ? (
                                <th className="px-3.5 py-2.5 text-right">Actions</th>
                              ) : null}
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-border-subtle bg-surface">
                            {detailData.keywords.map((kw) => {
                              const change = kw.positionChange;
                              return (
                                <tr key={kw.id} className="hover:bg-surface-muted/40">
                                  <td className="px-3.5 py-2.5 font-medium text-ink">
                                    <div>{kw.keyword}</div>
                                    <div className="text-[11px] font-normal text-muted">
                                      Checked: {formatDateTime(kw.lastCheckedAt)}
                                    </div>
                                  </td>
                                  <td className="px-3.5 py-2.5 text-right font-semibold text-ink tabular-nums">
                                    {kw.currentPosition !== null
                                      ? `#${kw.currentPosition}`
                                      : 'Unranked'}
                                  </td>
                                  <td className="px-3.5 py-2.5 text-right text-muted tabular-nums">
                                    {kw.previousPosition !== null
                                      ? `#${kw.previousPosition}`
                                      : '—'}
                                  </td>
                                  <td className="px-3.5 py-2.5 text-right tabular-nums">
                                    {change === null ? (
                                      <span className="text-muted">—</span>
                                    ) : change > 0 ? (
                                      <span className="inline-flex items-center gap-0.5 font-medium text-success-ink">
                                        <ArrowUpRight className="h-3.5 w-3.5" />+
                                        {change}
                                      </span>
                                    ) : change < 0 ? (
                                      <span className="inline-flex items-center gap-0.5 font-medium text-danger-ink">
                                        <ArrowDownRight className="h-3.5 w-3.5" />
                                        {change}
                                      </span>
                                    ) : (
                                      <span className="inline-flex items-center gap-0.5 text-muted">
                                        <Minus className="h-3 w-3" />0
                                      </span>
                                    )}
                                  </td>
                                  <td className="px-3.5 py-2.5 text-right text-muted tabular-nums">
                                    {kw.bestPosition !== null
                                      ? `#${kw.bestPosition}`
                                      : '—'}
                                  </td>
                                  <td className="px-3.5 py-2.5 text-right text-muted tabular-nums">
                                    {kw.localPackPosition !== null
                                      ? `#${kw.localPackPosition}`
                                      : '—'}
                                  </td>
                                  <td className="max-w-[180px] truncate px-3.5 py-2.5 text-muted">
                                    {kw.matchedUrl ?? '—'}
                                  </td>
                                  {canManage ? (
                                    <td className="px-3.5 py-2.5 text-right">
                                      <Button
                                        variant="ghost"
                                        size="xs"
                                        disabled={actionBusy}
                                        aria-label={`Remove ${kw.keyword}`}
                                        onClick={() =>
                                          handleRemoveKeyword(kw.id, kw.keyword)
                                        }
                                      >
                                        <Trash2 className="h-3.5 w-3.5 text-danger-ink" />
                                      </Button>
                                    </td>
                                  ) : null}
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </CardContent>
                </Card>

                {/* Recent Tasks & Provider Readiness */}
                <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
                  <Card>
                    <CardHeader>
                      <CardTitle>Recent Check Tasks</CardTitle>
                      <CardDescription>
                        Background execution history and retry diagnostics.
                      </CardDescription>
                    </CardHeader>
                    <CardContent>
                      {detailData.recentTasks.length === 0 ? (
                        <p className="text-xs text-muted">
                          No rank check tasks have been queued for this project yet.
                        </p>
                      ) : (
                        <div className="space-y-2.5">
                          {detailData.recentTasks.slice(0, 6).map((task) => (
                            <div
                              key={task.id}
                              className="flex items-start justify-between gap-3 rounded-[8px] border border-border-subtle p-2.5 text-xs"
                            >
                              <div className="min-w-0">
                                <div className="flex items-center gap-2">
                                  <Badge tone={taskStatusTone(task.status)}>
                                    {taskStatusLabel(task.status)}
                                  </Badge>
                                  <span className="font-medium text-ink">
                                    {task.triggerSource} · {task.providerName}
                                  </span>
                                </div>
                                {task.errorMessage ? (
                                  <p className="mt-1 text-[11px] text-warning-ink">
                                    {task.errorMessage}
                                  </p>
                                ) : null}
                              </div>
                              <div className="shrink-0 text-right text-[11px] text-muted tabular-nums">
                                <div>
                                  {task.keywordsChecked}/{task.keywordsTotal} ok
                                </div>
                                <div>{formatDateTime(task.createdAt)}</div>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </CardContent>
                  </Card>

                  <Card>
                    <CardHeader>
                      <CardTitle>Provider Integrations</CardTitle>
                      <CardDescription>
                        Supported official SERP APIs (direct scraping disabled).
                      </CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-2.5">
                      {(providerStatus?.supportedProviders ?? []).map((p) => (
                        <div
                          key={p.provider}
                          className="flex items-center justify-between rounded-[8px] border border-border-subtle p-3 text-xs"
                        >
                          <div>
                            <p className="font-medium text-ink">{p.label}</p>
                            <p className="mt-0.5 text-[11px] text-muted">
                              {p.docsReference}
                            </p>
                          </div>
                          <Badge tone={p.configured ? 'success' : 'neutral'}>
                            {p.configured ? 'Configured' : 'Not Configured'}
                          </Badge>
                        </div>
                      ))}
                    </CardContent>
                  </Card>
                </div>
              </>
            ) : null}
          </div>
        </div>
      )}

      {/* Create / Edit Project Modal */}
      <Modal
        open={modalOpen}
        onClose={() => !formBusy && setModalOpen(false)}
        title={
          editingProject
            ? `Edit ${editingProject.projectName}`
            : 'Create Ranking Project'
        }
        size="lg"
      >
        <form onSubmit={handleSaveProject} className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input
              id="ranking-project-name"
              label="Project Name"
              required
              value={formProjectName}
              onChange={(e) => setFormProjectName(e.target.value)}
              placeholder="e.g. Austin Flagship Local SEO"
            />
            <Input
              id="ranking-business-type"
              label="Business Type / Category"
              required
              value={formBusinessType}
              onChange={(e) => setFormBusinessType(e.target.value)}
              placeholder="e.g. Restaurant, Dental Clinic"
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input
              id="ranking-website-domain"
              label="Target Website Domain"
              required
              value={formDomain}
              onChange={(e) => setFormDomain(e.target.value)}
              placeholder="e.g. alphabistro.com"
            />
            <Select
              id="ranking-location-id"
              label="Linked Business Location (Optional)"
              value={formLocationId}
              onChange={(e) => setFormLocationId(e.target.value)}
            >
              <option value="">All Business Locations</option>
              {(locations ?? []).map((loc) => (
                <option key={loc.id} value={loc.id}>
                  {loc.name}
                </option>
              ))}
            </Select>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input
              id="ranking-search-location"
              label="Geographic Search Location"
              required
              value={formSearchLocation}
              onChange={(e) => setFormSearchLocation(e.target.value)}
              placeholder="e.g. Austin, Texas, United States"
            />
            <Select
              id="ranking-device-type"
              label="Device Type"
              value={formDeviceType}
              onChange={(e) =>
                setFormDeviceType(e.target.value as RankingDeviceType)
              }
            >
              <option value="MOBILE">Mobile</option>
              <option value="DESKTOP">Desktop</option>
            </Select>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Select
              id="ranking-google-region"
              label="Google Region"
              value={formGoogleRegion}
              onChange={(e) => setFormGoogleRegion(e.target.value)}
            >
              {GOOGLE_REGIONS.map((region) => (
                <option key={region} value={region}>
                  {region}
                </option>
              ))}
            </Select>
            <Select
              id="ranking-language-code"
              label="Language"
              value={formLanguageCode}
              onChange={(e) => setFormLanguageCode(e.target.value)}
            >
              {LANGUAGE_OPTIONS.map((lang) => (
                <option key={lang.value} value={lang.value}>
                  {lang.label}
                </option>
              ))}
            </Select>
            <Select
              id="ranking-country-code"
              label="Country"
              value={formCountryCode}
              onChange={(e) => setFormCountryCode(e.target.value)}
            >
              {COUNTRY_OPTIONS.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </Select>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Select
              id="ranking-check-frequency"
              label="Scheduled Check Frequency"
              value={formFrequency}
              onChange={(e) =>
                setFormFrequency(e.target.value as RankingCheckFrequency)
              }
            >
              <option value="MANUAL">Manual Only</option>
              <option value="DAILY">Daily</option>
              <option value="WEEKLY">Weekly</option>
              <option value="MONTHLY">Monthly</option>
            </Select>
            <Select
              id="ranking-timezone"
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

          {!editingProject ? (
            <div>
              <label
                htmlFor="ranking-initial-keywords"
                className="mb-1.5 block text-xs font-medium text-ink"
              >
                Initial Keywords (Optional, comma or line separated)
              </label>
              <textarea
                id="ranking-initial-keywords"
                rows={3}
                value={formInitialKeywords}
                onChange={(e) => setFormInitialKeywords(e.target.value)}
                placeholder={'best brunch austin\npatio dining downtown austin'}
                className="w-full rounded-[8px] border border-border-input bg-surface px-3 py-2 text-xs text-ink placeholder:text-muted-light focus:border-primary focus:outline-none"
              />
            </div>
          ) : null}

          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="secondary"
              disabled={formBusy}
              onClick={() => setModalOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={formBusy}>
              {formBusy
                ? 'Saving...'
                : editingProject
                  ? 'Save Changes'
                  : 'Create Project'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Delete Project Confirmation Modal */}
      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => !deleteBusy && setDeleteTarget(null)}
        title="Delete Ranking Project"
        size="md"
      >
        <div className="space-y-4">
          <div className="flex items-start gap-3 text-xs text-muted">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-danger-ink" />
            <p>
              Are you sure you want to delete{' '}
              <span className="font-semibold text-ink">
                {deleteTarget?.projectName}
              </span>
              ? This permanently removes all tracked keywords and historical rank snapshots for this project.
            </p>
          </div>
          <div className="flex justify-end gap-2">
            <Button
              variant="secondary"
              size="sm"
              disabled={deleteBusy}
              onClick={() => setDeleteTarget(null)}
            >
              Cancel
            </Button>
            <Button
              variant="danger"
              size="sm"
              disabled={deleteBusy}
              onClick={handleDeleteProject}
            >
              {deleteBusy ? 'Deleting...' : 'Delete Project'}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
