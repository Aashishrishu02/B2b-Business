import { useMemo, useState } from 'react';
import {
  Activity,
  ArrowUpRight,
  BarChart3,
  Bell,
  BotMessageSquare,
  Building2,
  CalendarCheck,
  Check,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Command,
  FileText,
  Globe,
  Image as ImageIcon,
  LayoutDashboard,
  Link2,
  Lock,
  MapPin,
  Maximize2,
  Menu,
  MessageSquareText,
  Minimize2,
  Navigation,
  PhoneCall,
  RefreshCw,
  Search,
  Send,
  Settings,
  Shield,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Star,
  Users,
  X,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { Badge } from '../ui/Badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../ui/Card';
import { cn } from '../../lib/cn';
import {
  PREVIEW_BUSINESSES,
  PREVIEW_LOCATIONS,
  PREVIEW_NOTIFICATIONS,
  PREVIEW_POSTS,
  PREVIEW_RATING_DIST,
  PREVIEW_REVIEWS,
  PREVIEW_USERS,
  PREVIEW_WEEKLY_SERIES,
  type PreviewBusinessTabId,
  type PreviewNavId,
} from './previewFixtures';

interface NavGroup {
  title: string;
  items: Array<{
    id: PreviewNavId;
    label: string;
    path: string;
    icon: typeof LayoutDashboard;
  }>;
}

const PREVIEW_NAV_GROUPS: NavGroup[] = [
  {
    title: 'Workspace',
    items: [
      { id: 'dashboard', label: 'Dashboard', path: '/dashboard', icon: LayoutDashboard },
      { id: 'businesses', label: 'Businesses', path: '/businesses', icon: Building2 },
      { id: 'google-accounts', label: 'Google Accounts', path: '/google-accounts', icon: Link2 },
      { id: 'locations', label: 'Locations', path: '/locations', icon: MapPin },
    ],
  },
  {
    title: 'Reputation',
    items: [
      { id: 'reviews', label: 'Reviews', path: '/reviews', icon: MessageSquareText },
      { id: 'ai-assistant', label: 'AI Assistant', path: '/ai-assistant', icon: BotMessageSquare },
      { id: 'approval-queue', label: 'Approval Queue', path: '/approval-queue', icon: CheckSquare },
      { id: 'publishing-history', label: 'Publishing History', path: '/publishing-history', icon: Send },
      { id: 'automation-overview', label: 'Automation Overview', path: '/automation-overview', icon: Activity },
      { id: 'automation', label: 'Automation', path: '/automation', icon: SlidersHorizontal },
    ],
  },
  {
    title: 'Marketing',
    items: [
      { id: 'posts', label: 'Posts', path: '/posts', icon: FileText },
      { id: 'media', label: 'Media', path: '/media', icon: ImageIcon },
    ],
  },
  {
    title: 'Insights',
    items: [
      { id: 'analytics', label: 'Analytics', path: '/analytics', icon: BarChart3 },
    ],
  },
  {
    title: 'Management',
    items: [
      { id: 'users', label: 'User Management', path: '/users', icon: Users },
      { id: 'activity', label: 'Activity Logs', path: '/activity', icon: Activity },
      { id: 'settings', label: 'Settings', path: '/settings', icon: Settings },
    ],
  },
];

const BUSINESS_TABS: Array<{ id: PreviewBusinessTabId; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'locations', label: 'Locations' },
  { id: 'reviews', label: 'Reviews' },
  { id: 'posts', label: 'Posts' },
  { id: 'media', label: 'Media' },
  { id: 'analytics', label: 'Analytics' },
  { id: 'team', label: 'Team Access' },
  { id: 'subscription', label: 'Subscription' },
  { id: 'activity', label: 'Activity' },
  { id: 'settings', label: 'Settings' },
];

const ROLE_MATRIX = [
  { module: 'Businesses & Locations', superAdmin: 'Full', platformMgr: 'Assigned Scope', staff: 'Read Assigned' },
  { module: 'Reviews & AI Assistant', superAdmin: 'Full', platformMgr: 'Draft & Approve', staff: 'Draft Only' },
  { module: 'Google Posts & Media', superAdmin: 'Full', platformMgr: 'Create & Schedule', staff: 'Create Drafts' },
  { module: 'Analytics & Reports', superAdmin: 'Full + Export', platformMgr: 'Assigned + Export', staff: 'View Metrics' },
  { module: 'Users & Permissions', superAdmin: 'Full RBAC', platformMgr: 'View Team', staff: 'Restricted' },
];

export interface DashboardInteractivePreviewProps {
  compact?: boolean;
  onRequestGoogleLogin?: () => void;
}

export default function DashboardInteractivePreview({
  compact = false,
  onRequestGoogleLogin,
}: DashboardInteractivePreviewProps) {
  const [activeNav, setActiveNav] = useState<PreviewNavId>('dashboard');
  const [selectedBizId, setSelectedBizId] = useState<string | null>(null);
  const [selectedLocId, setSelectedLocId] = useState<string | null>(null);
  const [workspaceBizId, setWorkspaceBizId] = useState<string>(PREVIEW_BUSINESSES[0].id);
  const [businessTab, setBusinessTab] = useState<PreviewBusinessTabId>('overview');
  const [userMgmtTab, setUserMgmtTab] = useState<'users' | 'roles'>('users');
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [switcherQuery, setSwitcherQuery] = useState('');
  const [bellOpen, setBellOpen] = useState(false);
  const [notifications, setNotifications] = useState(PREVIEW_NOTIFICATIONS);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [signInPromptAction, setSignInPromptAction] = useState<string | null>(null);
  const [selectedTone, setSelectedTone] = useState('Professional');

  const activeBusiness = useMemo(
    () => PREVIEW_BUSINESSES.find((b) => b.id === selectedBizId) ?? null,
    [selectedBizId],
  );
  const businessLocations = useMemo(
    () =>
      selectedBizId
        ? PREVIEW_LOCATIONS.filter((l) => l.businessId === selectedBizId)
        : PREVIEW_LOCATIONS,
    [selectedBizId],
  );
  const activeLocation = useMemo(
    () => businessLocations.find((l) => l.id === selectedLocId) ?? null,
    [businessLocations, selectedLocId],
  );

  const visibleReviews = useMemo(
    () =>
      PREVIEW_REVIEWS.filter(
        (r) =>
          (!selectedBizId || r.businessId === selectedBizId) &&
          (!selectedLocId || r.locationId === selectedLocId),
      ),
    [selectedBizId, selectedLocId],
  );

  const visiblePosts = useMemo(
    () =>
      PREVIEW_POSTS.filter((p) => !selectedBizId || p.businessId === selectedBizId),
    [selectedBizId],
  );

  const scopedBusinesses = useMemo(
    () =>
      selectedBizId
        ? PREVIEW_BUSINESSES.filter((b) => b.id === selectedBizId)
        : PREVIEW_BUSINESSES,
    [selectedBizId],
  );

  const totals = useMemo(() => {
    const bizCount = scopedBusinesses.length;
    const locCount = activeLocation
      ? 1
      : scopedBusinesses.reduce((sum, b) => sum + b.locationsCount, 0);
    const verifiedCount = activeLocation
      ? activeLocation.verification === 'VERIFIED'
        ? 1
        : 0
      : scopedBusinesses.reduce((sum, b) => sum + b.verifiedCount, 0);
    const reviewsCount = activeLocation
      ? activeLocation.reviewsCount
      : scopedBusinesses.reduce((sum, b) => sum + b.reviewsCount, 0);
    const avgRating = activeLocation
      ? activeLocation.rating
      : scopedBusinesses.reduce((sum, b) => sum + b.avgRating, 0) / Math.max(1, bizCount);
    const pendingReplies = scopedBusinesses.reduce((sum, b) => sum + b.pendingReplies, 0);
    const clicks = scopedBusinesses.reduce((sum, b) => sum + b.websiteClicks, 0);
    const calls = scopedBusinesses.reduce((sum, b) => sum + b.phoneCalls, 0);
    const directions = scopedBusinesses.reduce((sum, b) => sum + b.directions, 0);
    const bookings = scopedBusinesses.reduce((sum, b) => sum + b.bookings, 0);
    return {
      bizCount,
      locCount,
      verifiedCount,
      reviewsCount,
      avgRating,
      pendingReplies,
      clicks,
      calls,
      directions,
      bookings,
    };
  }, [scopedBusinesses, activeLocation]);

  const unreadCount = notifications.filter((n) => n.unread).length;

  const currentNavMeta = useMemo(() => {
    if (activeNav === 'business-workspace') {
      const targetBiz = PREVIEW_BUSINESSES.find((b) => b.id === workspaceBizId);
      return {
        label: targetBiz?.name ?? 'Business Workspace',
        path: `/businesses/${workspaceBizId}?tab=${businessTab}`,
      };
    }
    for (const grp of PREVIEW_NAV_GROUPS) {
      const hit = grp.items.find((i) => i.id === activeNav);
      if (hit) return hit;
    }
    return { label: 'Dashboard', path: '/dashboard' };
  }, [activeNav, workspaceBizId, businessTab]);

  const handleSelectNav = (id: PreviewNavId) => {
    setActiveNav(id);
    setMobileNavOpen(false);
    setBellOpen(false);
    setSwitcherOpen(false);
  };

  const openBusinessWorkspace = (bizId: string, tab: PreviewBusinessTabId = 'overview') => {
    setWorkspaceBizId(bizId);
    setSelectedBizId(bizId);
    setBusinessTab(tab);
    setActiveNav('business-workspace');
    setMobileNavOpen(false);
  };

  const renderSidebarContent = () => (
    <div className="flex h-full flex-col border-r border-[#E5E7EB] bg-[#F5F6F8] text-[#17181C]">
      <div className="flex h-12 shrink-0 items-center justify-between border-b border-[#E5E7EB] px-3">
        <div className="flex items-center gap-2 overflow-hidden">
          <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] bg-[#5E6AD2] text-white">
            <ShieldCheck className="h-3.5 w-3.5" />
          </div>
          <div className="min-w-0 leading-tight">
            <p className="truncate text-[12px] font-semibold text-[#17181C]">Meridian GBP</p>
            <p className="truncate text-[9.5px] text-[#6B7280]">Internal Operations</p>
          </div>
        </div>
        {mobileNavOpen && (
          <button
            type="button"
            onClick={() => setMobileNavOpen(false)}
            className="rounded p-1 text-[#6B7280] hover:bg-[#ECEEF2] lg:hidden"
            aria-label="Close preview menu"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      <nav aria-label="Interactive dashboard preview navigation" className="flex-1 space-y-3 overflow-y-auto px-2 py-2.5">
        {PREVIEW_NAV_GROUPS.map((group) => (
          <div key={group.title} className="space-y-0.5">
            <p className="px-2 pb-0.5 text-[9.5px] font-semibold uppercase tracking-wider text-[#9CA3AF]">
              {group.title}
            </p>
            {group.items.map((item) => {
              const Icon = item.icon;
              const isActive =
                activeNav === item.id ||
                (activeNav === 'business-workspace' && item.id === 'businesses');
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleSelectNav(item.id)}
                  className={cn(
                    'flex w-full items-center gap-2 rounded-[6px] px-2 py-1.5 text-left text-[12px] font-medium transition-colors cursor-pointer',
                    isActive
                      ? 'bg-[#EEF0FF] text-[#3E48A8]'
                      : 'text-[#4B5563] hover:bg-[#ECEEF2] hover:text-[#17181C]',
                  )}
                >
                  <Icon
                    className={cn(
                      'h-3.5 w-3.5 shrink-0',
                      isActive ? 'text-[#5E6AD2]' : 'text-[#6B7280]',
                    )}
                  />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </div>
        ))}
      </nav>
    </div>
  );

  const renderDashboardView = () => (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-base font-semibold tracking-tight text-[#17181C] sm:text-lg">
            Multi-Business Command Center
          </h3>
          <p className="text-[11px] text-[#6B7280]">
            Centralized visibility across managed businesses, Google accounts, GBP locations, review activity, and team access.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setSignInPromptAction('Trigger live Google Business Profile synchronization')}
            className="inline-flex h-7 items-center gap-1.5 rounded-[7px] border border-[#E5E7EB] bg-white px-2.5 text-[11px] font-medium text-[#17181C] hover:bg-[#F5F6F8] cursor-pointer"
          >
            <RefreshCw className="h-3 w-3 text-[#6B7280]" />
            Sync Now
          </button>
          <button
            type="button"
            onClick={() => handleSelectNav('businesses')}
            className="inline-flex h-7 items-center gap-1.5 rounded-[7px] bg-[#5E6AD2] px-2.5 text-[11px] font-medium text-white hover:bg-[#505BC0] cursor-pointer"
          >
            <Building2 className="h-3 w-3" />
            Manage Businesses
          </button>
        </div>
      </div>

      {/* Section A: Current Portfolio State */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-[#17181C]">Current Portfolio State</span>
            <Badge tone="neutral">Sample Snapshots</Badge>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <button
            type="button"
            onClick={() => handleSelectNav('businesses')}
            className="text-left transition-transform hover:-translate-y-0.5 cursor-pointer"
          >
            <Card className="h-full hover:border-[#5E6AD2]/50">
              <CardContent className="p-3.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-[#6B7280]">Authorized Businesses</span>
                  <Building2 className="h-3.5 w-3.5 text-[#5E6AD2]" />
                </div>
                <p className="mt-1.5 text-xl font-semibold text-[#17181C]">{totals.bizCount}</p>
                <p className="mt-0.5 text-[10px] text-[#6B7280]">{totals.bizCount} active · 0 inactive</p>
              </CardContent>
            </Card>
          </button>

          <button
            type="button"
            onClick={() => handleSelectNav('locations')}
            className="text-left transition-transform hover:-translate-y-0.5 cursor-pointer"
          >
            <Card className="h-full hover:border-[#5E6AD2]/50">
              <CardContent className="p-3.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-[#6B7280]">Connected Locations</span>
                  <MapPin className="h-3.5 w-3.5 text-[#5E6AD2]" />
                </div>
                <p className="mt-1.5 text-xl font-semibold text-[#17181C]">{totals.locCount}</p>
                <p className="mt-0.5 text-[10px] text-[#6B7280]">
                  {totals.verifiedCount} verified · {Math.max(0, totals.locCount - totals.verifiedCount)} unverified
                </p>
              </CardContent>
            </Card>
          </button>

          <button
            type="button"
            onClick={() => handleSelectNav('google-accounts')}
            className="text-left transition-transform hover:-translate-y-0.5 cursor-pointer"
          >
            <Card className="h-full hover:border-[#5E6AD2]/50">
              <CardContent className="p-3.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-[#6B7280]">Google OAuth & Sync</span>
                  <Link2 className="h-3.5 w-3.5 text-[#5E6AD2]" />
                </div>
                <p className="mt-1.5 text-xl font-semibold text-[#17181C]">
                  {totals.bizCount}
                  <span className="text-xs font-normal text-[#6B7280]"> / {totals.bizCount} active</span>
                </p>
                <p className="mt-0.5 text-[10px] text-[#047857]">All sample OAuth tokens valid</p>
              </CardContent>
            </Card>
          </button>

          <button
            type="button"
            onClick={() => handleSelectNav('reviews')}
            className="text-left transition-transform hover:-translate-y-0.5 cursor-pointer"
          >
            <Card className="h-full hover:border-[#5E6AD2]/50">
              <CardContent className="p-3.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-[#6B7280]">All-Time Reviews & Rating</span>
                  <Star className="h-3.5 w-3.5 text-[#D97706]" />
                </div>
                <div className="mt-1.5 flex items-baseline gap-1.5">
                  <span className="text-xl font-semibold text-[#17181C]">{totals.avgRating.toFixed(1)}</span>
                  <span className="text-[11px] text-[#6B7280]">({totals.reviewsCount} total)</span>
                </div>
                <p className="mt-0.5 text-[10px] text-[#6B7280]">
                  {totals.pendingReplies} pending replies
                </p>
              </CardContent>
            </Card>
          </button>
        </div>
      </div>

      {/* Section B: GBP Performance Row */}
      {!compact && (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {[
            { label: 'Website Clicks (30d)', value: totals.clicks.toLocaleString(), icon: Globe, target: 'analytics' as PreviewNavId },
            { label: 'Phone Calls (30d)', value: totals.calls.toLocaleString(), icon: PhoneCall, target: 'analytics' as PreviewNavId },
            { label: 'Direction Requests', value: totals.directions.toLocaleString(), icon: Navigation, target: 'analytics' as PreviewNavId },
            { label: 'Bookings', value: totals.bookings.toLocaleString(), icon: CalendarCheck, target: 'analytics' as PreviewNavId },
          ].map((metric) => {
            const Icon = metric.icon;
            return (
              <button
                key={metric.label}
                type="button"
                onClick={() => handleSelectNav(metric.target)}
                className="text-left transition-transform hover:-translate-y-0.5 cursor-pointer"
              >
                <Card className="h-full hover:border-[#5E6AD2]/50">
                  <CardContent className="p-3">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] text-[#6B7280]">{metric.label}</span>
                      <Icon className="h-3.5 w-3.5 text-[#5E6AD2]" />
                    </div>
                    <p className="mt-1 text-base font-semibold text-[#17181C]">{metric.value}</p>
                  </CardContent>
                </Card>
              </button>
            );
          })}
        </div>
      )}

      {/* Charts + Business Portfolio */}
      {!compact && (
        <div className="grid gap-3 lg:grid-cols-12">
          <Card className="lg:col-span-7">
            <CardHeader className="p-3.5 pb-2">
              <CardTitle className="text-xs">Weekly Review & Reply Velocity</CardTitle>
              <CardDescription className="text-[11px]">
                Synthetic sample trend comparing incoming customer feedback vs approved replies.
              </CardDescription>
            </CardHeader>
            <CardContent className="p-3.5 pt-2">
              <div className="flex h-28 items-end gap-2">
                {PREVIEW_WEEKLY_SERIES.map((day) => (
                  <div key={day.label} className="flex flex-1 flex-col items-center gap-1">
                    <div className="flex w-full items-end justify-center gap-1 h-20">
                      <div
                        className="w-2.5 rounded-t bg-[#5E6AD2]"
                        style={{ height: `${Math.round((day.reviews / 36) * 100)}%` }}
                        title={`${day.reviews} reviews`}
                      />
                      <div
                        className="w-2.5 rounded-t bg-[#A5B4FC]"
                        style={{ height: `${Math.round((day.replies / 36) * 100)}%` }}
                        title={`${day.replies} replies`}
                      />
                    </div>
                    <span className="text-[10px] text-[#6B7280]">{day.label}</span>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>

          <Card className="lg:col-span-5">
            <CardHeader className="p-3.5 pb-2">
              <CardTitle className="text-xs">Rating Distribution</CardTitle>
              <CardDescription className="text-[11px]">Sample breakdown by star tier</CardDescription>
            </CardHeader>
            <CardContent className="space-y-1.5 p-3.5 pt-2">
              {PREVIEW_RATING_DIST.map((row) => (
                <div key={row.star} className="flex items-center gap-2 text-[11px]">
                  <span className="w-6 font-medium text-[#374151]">{row.star}</span>
                  <div className="h-2 flex-1 overflow-hidden rounded-full bg-[#F0F1F4]">
                    <div
                      className="h-full rounded-full bg-[#5E6AD2]"
                      style={{ width: `${row.pct}%` }}
                    />
                  </div>
                  <span className="w-8 text-right text-[#6B7280]">{row.count}</span>
                </div>
              ))}
            </CardContent>
          </Card>
        </div>
      )}

      {/* Business Portfolio Preview Cards */}
      <div className="grid gap-3 md:grid-cols-3">
        {scopedBusinesses.slice(0, compact ? 2 : 3).map((biz) => (
          <div
            key={biz.id}
            className="flex flex-col justify-between rounded-xl border border-[#E5E7EB] bg-white p-3.5"
          >
            <div>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <h4 className="truncate text-xs font-semibold text-[#17181C]">{biz.name}</h4>
                  <p className="truncate text-[10.5px] text-[#6B7280]">
                    {biz.category} · {biz.city}
                  </p>
                </div>
                <Badge tone="success">{biz.status}</Badge>
              </div>
              <div className="mt-2.5 grid grid-cols-2 gap-2 text-[11px]">
                <div className="rounded-lg border border-[#ECEEF1] bg-[#FAFBFC] p-2">
                  <span className="text-[10px] text-[#6B7280]">Locations</span>
                  <p className="font-semibold text-[#17181C]">{biz.locationsCount} ({biz.verifiedCount} verified)</p>
                </div>
                <div className="rounded-lg border border-[#ECEEF1] bg-[#FAFBFC] p-2">
                  <span className="text-[10px] text-[#6B7280]">Rating</span>
                  <p className="font-semibold text-[#17181C]">{biz.avgRating.toFixed(1)}★ · {biz.reviewsCount}</p>
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => openBusinessWorkspace(biz.id, 'overview')}
              className="mt-3 flex w-full items-center justify-between rounded-lg border border-[#E5E7EB] bg-[#FAFBFC] px-2.5 py-1.5 text-[11px] font-medium text-[#17181C] hover:border-[#5E6AD2]/50 hover:bg-[#EEF0FF] hover:text-[#3E48A8] cursor-pointer"
            >
              <span>Open Business Dashboard</span>
              <ArrowUpRight className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
      </div>
    </div>
  );

  const renderSectionContent = () => {
    switch (activeNav) {
      case 'dashboard':
        return renderDashboardView();

      case 'businesses':
        return (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-semibold text-[#17181C]">Managed Businesses</h3>
                <p className="text-xs text-[#6B7280]">Select a business to open its dedicated multi-tab operations workspace.</p>
              </div>
              <button
                type="button"
                onClick={() => setSignInPromptAction('Create a new business workspace')}
                className="rounded-lg bg-[#5E6AD2] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#505BC0] cursor-pointer"
              >
                + Add Business
              </button>
            </div>
            <div className="grid gap-3 md:grid-cols-3">
              {PREVIEW_BUSINESSES.map((biz) => (
                <Card key={biz.id} className="p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h4 className="text-xs font-semibold text-[#17181C]">{biz.name}</h4>
                      <p className="text-[11px] text-[#6B7280]">{biz.category}</p>
                    </div>
                    <Badge tone={biz.googleStatus === 'SYNCED' ? 'success' : 'warning'}>
                      {biz.googleStatus === 'SYNCED' ? 'Synced' : 'Partial Sync'}
                    </Badge>
                  </div>
                  <p className="mt-2 text-[11px] text-[#4B5563]">
                    {biz.locationsCount} locations · {biz.reviewsCount} reviews ({biz.avgRating}★)
                  </p>
                  <button
                    type="button"
                    onClick={() => openBusinessWorkspace(biz.id, 'overview')}
                    className="mt-3 w-full rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] px-3 py-1.5 text-xs font-medium text-[#3E48A8] hover:bg-[#EEF0FF] cursor-pointer"
                  >
                    Open Business Workspace
                  </button>
                </Card>
              ))}
            </div>
          </div>
        );

      case 'business-workspace': {
        const biz = PREVIEW_BUSINESSES.find((b) => b.id === workspaceBizId) ?? PREVIEW_BUSINESSES[0];
        return (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="text-base font-semibold text-[#17181C]">{biz.name}</h3>
                  <Badge tone="success">ACTIVE</Badge>
                </div>
                <p className="text-xs text-[#6B7280]">{biz.category} · {biz.city}</p>
              </div>
              <button
                type="button"
                onClick={() => handleSelectNav('businesses')}
                className="rounded-lg border border-[#E5E7EB] bg-white px-2.5 py-1 text-xs font-medium text-[#4B5563] hover:bg-[#F5F6F8] cursor-pointer"
              >
                All Businesses
              </button>
            </div>

            <div className="flex flex-wrap gap-1 border-b border-[#E5E7EB] pb-2">
              {BUSINESS_TABS.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setBusinessTab(t.id)}
                  className={cn(
                    'rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer',
                    businessTab === t.id
                      ? 'bg-[#EEF0FF] text-[#3E48A8]'
                      : 'text-[#6B7280] hover:bg-[#F5F6F8] hover:text-[#17181C]',
                  )}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <Card className="p-4">
              <p className="text-xs font-semibold text-[#17181C] capitalize">
                {businessTab} Workspace View — {biz.name}
              </p>
              <p className="mt-1 text-xs text-[#6B7280]">
                {businessTab === 'overview' && `${biz.locationsCount} connected locations, ${biz.reviewsCount} synced reviews (${biz.avgRating}★), and ${biz.pendingReplies} replies queued.`}
                {businessTab === 'locations' && `${biz.locationsCount} storefront profiles linked to ${biz.googleEmail}.`}
                {businessTab === 'reviews' && `${biz.pendingReplies} reviews awaiting manager review or AI reply approval.`}
                {businessTab === 'posts' && 'Manage drafts, approval submissions, calendar scheduling, and imported Google updates.'}
                {businessTab === 'media' && 'Scoped image library, brand templates, and Google photo metadata cache.'}
                {businessTab === 'analytics' && `${biz.websiteClicks} website clicks, ${biz.phoneCalls} phone calls, and ${biz.directions} direction requests (30d sample).`}
                {businessTab === 'team' && 'Business-level role assignments and per-location manager restrictions.'}
                {businessTab === 'subscription' && 'Workspace plan allocation, AI token usage quotas, and billing status.'}
                {businessTab === 'activity' && 'Immutable audit trail covering sync runs, reply approvals, and access updates.'}
                {businessTab === 'settings' && 'Timezone, auto-reply policy thresholds, and notification routing for this business.'}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                {(['reviews', 'posts', 'media', 'analytics'] as const).map((jump) => (
                  <button
                    key={jump}
                    type="button"
                    onClick={() => handleSelectNav(jump)}
                    className="rounded-lg border border-[#E5E7EB] bg-[#FAFBFC] px-2.5 py-1 text-[11px] font-medium text-[#3E48A8] hover:bg-[#EEF0FF] cursor-pointer"
                  >
                    Open Full {jump} View →
                  </button>
                ))}
              </div>
            </Card>
          </div>
        );
      }

      case 'google-accounts':
        return (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-semibold text-[#17181C]">Google Accounts & GBP Sync</h3>
                <p className="text-xs text-[#6B7280]">Scope-aware synchronization status with preserved historical sync logs.</p>
              </div>
              <button
                type="button"
                onClick={() => setSignInPromptAction('Connect another Google Business Profile account')}
                className="rounded-lg bg-[#5E6AD2] px-3 py-1.5 text-xs font-medium text-white cursor-pointer"
              >
                Continue with Google
              </button>
            </div>
            <div className="overflow-x-auto rounded-xl border border-[#E5E7EB] bg-white">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#ECEEF1] bg-[#FAFBFC] text-[10px] uppercase text-[#6B7280]">
                  <tr>
                    <th className="px-3 py-2.5">Google Account</th>
                    <th className="px-3 py-2.5">Business</th>
                    <th className="px-3 py-2.5">Health</th>
                    <th className="px-3 py-2.5">Last Sync</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#ECEEF1]">
                  {PREVIEW_BUSINESSES.map((b) => (
                    <tr key={b.id}>
                      <td className="px-3 py-2.5 font-medium text-[#17181C]">{b.googleEmail}</td>
                      <td className="px-3 py-2.5 text-[#4B5563]">{b.name}</td>
                      <td className="px-3 py-2.5">
                        <Badge tone={b.googleStatus === 'SYNCED' ? 'success' : 'warning'}>
                          {b.googleStatus === 'SYNCED'
                            ? 'Connected / Synced Successfully'
                            : 'Connected / Partially Synced'}
                        </Badge>
                      </td>
                      <td className="px-3 py-2.5 text-[#6B7280]">{b.lastSynced}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        );

      case 'locations':
        return (
          <div className="space-y-3">
            <h3 className="text-base font-semibold text-[#17181C]">Store Locations ({businessLocations.length})</h3>
            <div className="grid gap-3 md:grid-cols-2">
              {businessLocations.map((loc) => (
                <Card key={loc.id} className="p-3.5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h4 className="text-xs font-semibold text-[#17181C]">{loc.name}</h4>
                      <p className="text-[11px] text-[#6B7280]">{loc.address}</p>
                    </div>
                    <Badge tone="success">{loc.verification}</Badge>
                  </div>
                  <div className="mt-2.5 flex flex-wrap gap-2 text-[11px]">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedBizId(loc.businessId);
                        setSelectedLocId(loc.id);
                        handleSelectNav('reviews');
                      }}
                      className="rounded border border-[#E5E7EB] px-2 py-1 text-[#3E48A8] hover:bg-[#EEF0FF] cursor-pointer"
                    >
                      {loc.reviewsCount} Reviews
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedBizId(loc.businessId);
                        setSelectedLocId(loc.id);
                        handleSelectNav('posts');
                      }}
                      className="rounded border border-[#E5E7EB] px-2 py-1 text-[#3E48A8] hover:bg-[#EEF0FF] cursor-pointer"
                    >
                      {loc.postsCount} Posts
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedBizId(loc.businessId);
                        setSelectedLocId(loc.id);
                        handleSelectNav('media');
                      }}
                      className="rounded border border-[#E5E7EB] px-2 py-1 text-[#3E48A8] hover:bg-[#EEF0FF] cursor-pointer"
                    >
                      {loc.mediaCount} Media
                    </button>
                  </div>
                </Card>
              ))}
            </div>
          </div>
        );

      case 'reviews':
      case 'ai-assistant':
      case 'approval-queue':
        return (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-semibold text-[#17181C]">
                  {activeNav === 'ai-assistant'
                    ? 'AI Reply Assistant'
                    : activeNav === 'approval-queue'
                      ? 'Reply Approval Queue'
                      : 'Customer Reviews'}
                </h3>
                <p className="text-xs text-[#6B7280]">
                  Synthetic sample reviews showing sentiment triage, AI draft generation, and manager sign-off.
                </p>
              </div>
              <select
                aria-label="Preview AI tone"
                value={selectedTone}
                onChange={(e) => setSelectedTone(e.target.value)}
                className="h-7 rounded-lg border border-[#D1D5DB] bg-white px-2 text-xs text-[#17181C]"
              >
                <option>Professional</option>
                <option>Warm &amp; Friendly</option>
                <option>Concise</option>
              </select>
            </div>
            <div className="space-y-2.5">
              {visibleReviews.map((rev) => (
                <Card key={rev.id} className="p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-[#17181C]">{rev.author}</span>
                      <Badge tone="neutral">{rev.rating}★</Badge>
                      <span className="text-[11px] text-[#6B7280]">{rev.locationName}</span>
                    </div>
                    <Badge tone={rev.status === 'PENDING_APPROVAL' ? 'warning' : 'primary'}>
                      {rev.status.replace('_', ' ')}
                    </Badge>
                  </div>
                  <p className="mt-1.5 text-xs text-[#374151]">{rev.comment}</p>
                  <div className="mt-2 rounded-lg border border-[#D4D8FA] bg-[#F5F6FF] p-2.5 text-[11px] text-[#3E48A8]">
                    <span className="font-semibold">Gemini Draft ({selectedTone}): </span>
                    {rev.draft}
                  </div>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => setSignInPromptAction('Approve and queue reply draft')}
                      className="rounded-md bg-[#5E6AD2] px-2.5 py-1 text-[11px] font-medium text-white cursor-pointer"
                    >
                      Approve Draft
                    </button>
                    <button
                      type="button"
                      onClick={() => setSignInPromptAction('Regenerate AI response with live Gemini')}
                      className="rounded-md border border-[#E5E7EB] bg-white px-2.5 py-1 text-[11px] font-medium text-[#17181C] cursor-pointer"
                    >
                      Regenerate AI
                    </button>
                  </div>
                </Card>
              ))}
            </div>
          </div>
        );

      case 'posts':
      case 'media':
        return (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-base font-semibold text-[#17181C]">
                {activeNav === 'posts' ? 'Google Posts & Content Studio' : 'Media & Brand Visual Studio'}
              </h3>
              <button
                type="button"
                onClick={() =>
                  setSignInPromptAction(
                    activeNav === 'posts' ? 'Create or schedule a Google Post' : 'Upload image assets',
                  )
                }
                className="rounded-lg bg-[#5E6AD2] px-3 py-1.5 text-xs font-medium text-white cursor-pointer"
              >
                {activeNav === 'posts' ? '+ Create Post' : '+ Upload Photos'}
              </button>
            </div>
            <div className="grid gap-3 md:grid-cols-3">
              {visiblePosts.map((post) => (
                <Card key={post.id} className="p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-semibold uppercase text-[#6B7280]">
                      {post.type} · {post.source}
                    </span>
                    <Badge tone={post.status === 'LIVE' ? 'success' : 'primary'}>{post.status}</Badge>
                  </div>
                  <h4 className="mt-1.5 text-xs font-semibold text-[#17181C]">{post.title}</h4>
                  <p className="mt-1 text-[11px] text-[#4B5563]">{post.summary}</p>
                  <p className="mt-2 text-[10px] text-[#6B7280]">{post.scheduleLabel}</p>
                </Card>
              ))}
            </div>
          </div>
        );

      case 'users':
        return (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-semibold text-[#17181C]">Unified User Management</h3>
                <p className="text-xs text-[#6B7280]">Manage team accounts, business/location scope, roles, and granular permissions.</p>
              </div>
              <button
                type="button"
                onClick={() => setSignInPromptAction('Create a team user account')}
                className="rounded-lg bg-[#5E6AD2] px-3 py-1.5 text-xs font-medium text-white cursor-pointer"
              >
                + Create User
              </button>
            </div>

            <div className="flex gap-1 border-b border-[#E5E7EB]">
              <button
                type="button"
                onClick={() => setUserMgmtTab('users')}
                className={cn(
                  'px-3 py-1.5 text-xs font-medium border-b-2 cursor-pointer',
                  userMgmtTab === 'users'
                    ? 'border-[#5E6AD2] text-[#3E48A8]'
                    : 'border-transparent text-[#6B7280]',
                )}
              >
                Users
              </button>
              <button
                type="button"
                onClick={() => setUserMgmtTab('roles')}
                className={cn(
                  'px-3 py-1.5 text-xs font-medium border-b-2 cursor-pointer',
                  userMgmtTab === 'roles'
                    ? 'border-[#5E6AD2] text-[#3E48A8]'
                    : 'border-transparent text-[#6B7280]',
                )}
              >
                Roles &amp; Permissions
              </button>
            </div>

            {userMgmtTab === 'users' ? (
              <div className="overflow-x-auto rounded-xl border border-[#E5E7EB] bg-white">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#ECEEF1] bg-[#FAFBFC] text-[10px] uppercase text-[#6B7280]">
                    <tr>
                      <th className="px-3 py-2">Member</th>
                      <th className="px-3 py-2">Role</th>
                      <th className="px-3 py-2">Assigned Scope</th>
                      <th className="px-3 py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#ECEEF1]">
                    {PREVIEW_USERS.map((u) => (
                      <tr key={u.id}>
                        <td className="px-3 py-2">
                          <p className="font-medium text-[#17181C]">{u.name}</p>
                          <p className="text-[10px] text-[#6B7280]">{u.email}</p>
                        </td>
                        <td className="px-3 py-2"><Badge tone="primary">{u.role}</Badge></td>
                        <td className="px-3 py-2 text-[#4B5563]">{u.scope}</td>
                        <td className="px-3 py-2"><Badge tone="success">{u.status}</Badge></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-[#E5E7EB] bg-white">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#ECEEF1] bg-[#FAFBFC] text-[10px] uppercase text-[#6B7280]">
                    <tr>
                      <th className="px-3 py-2">Module</th>
                      <th className="px-3 py-2">SUPER_ADMIN</th>
                      <th className="px-3 py-2">PLATFORM_MANAGER</th>
                      <th className="px-3 py-2">BUSINESS_STAFF</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#ECEEF1]">
                    {ROLE_MATRIX.map((row) => (
                      <tr key={row.module}>
                        <td className="px-3 py-2 font-medium text-[#17181C]">{row.module}</td>
                        <td className="px-3 py-2 text-[#047857]">{row.superAdmin}</td>
                        <td className="px-3 py-2 text-[#3E48A8]">{row.platformMgr}</td>
                        <td className="px-3 py-2 text-[#6B7280]">{row.staff}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        );

      case 'analytics':
      case 'automation-overview':
      case 'automation':
      case 'publishing-history':
      case 'activity':
      case 'settings':
      default:
        return (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-semibold text-[#17181C]">{currentNavMeta.label}</h3>
                <p className="text-xs text-[#6B7280]">
                  Representative {currentNavMeta.label.toLowerCase()} interface using synthetic workspace fixtures.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSignInPromptAction(`Modify ${currentNavMeta.label} settings or export data`)}
                className="rounded-lg border border-[#E5E7EB] bg-white px-3 py-1.5 text-xs font-medium text-[#17181C] hover:bg-[#F5F6F8] cursor-pointer"
              >
                {activeNav === 'analytics' ? 'Export CSV / PDF' : 'Manage Policy'}
              </button>
            </div>
            <div className="grid gap-3 md:grid-cols-3">
              <Card className="p-3.5">
                <p className="text-[11px] text-[#6B7280]">Sample Scope Status</p>
                <p className="mt-1 text-sm font-semibold text-[#17181C]">
                  {activeBusiness ? activeBusiness.name : 'All Sample Businesses'}
                </p>
                <p className="mt-1 text-[11px] text-[#047857]">RBAC + Tenant Isolation Enforced</p>
              </Card>
              <Card className="p-3.5">
                <p className="text-[11px] text-[#6B7280]">Automation Safeguard</p>
                <p className="mt-1 text-sm font-semibold text-[#17181C]">Approval Queue Mode</p>
                <p className="mt-1 text-[11px] text-[#6B7280]">Emergency stop &amp; explicit consent active</p>
              </Card>
              <Card className="p-3.5">
                <p className="text-[11px] text-[#6B7280]">Audit Retention</p>
                <p className="mt-1 text-sm font-semibold text-[#17181C]">100% Persisted Trail</p>
                <p className="mt-1 text-[11px] text-[#6B7280]">Every sync, approval &amp; RBAC change logged</p>
              </Card>
            </div>
          </div>
        );
    }
  };

  const frameClass = fullscreen
    ? 'fixed inset-3 z-50 flex flex-col overflow-hidden rounded-2xl border border-[#DFDCD4] bg-white shadow-2xl'
    : 'relative flex flex-col overflow-hidden rounded-2xl border border-[#DFDCD4] bg-white shadow-xl shadow-[#17181C]/6';

  return (
    <>
      {fullscreen && (
        <div
          className="fixed inset-0 z-40 bg-[#17181C]/50 backdrop-blur-xs"
          onClick={() => setFullscreen(false)}
        />
      )}
      <div className={frameClass} role="region" aria-label="Interactive Meridian GBP dashboard preview">
        {/* Browser Chrome */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5E7EB] bg-[#FAFBFC] px-3.5 py-2">
          <div className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 rounded-full bg-[#D6D3CB]" />
            <span className="h-2.5 w-2.5 rounded-full bg-[#D6D3CB]" />
            <span className="h-2.5 w-2.5 rounded-full bg-[#5E6AD2]" />
            <span className="ml-1.5 rounded-md border border-[#E5E7EB] bg-white px-2 py-0.5 font-mono text-[10.5px] text-[#6B7280]">
              meridian.app{currentNavMeta.path}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1 rounded-full bg-[#EEF0FF] px-2.5 py-0.5 text-[10px] font-semibold text-[#3E48A8] ring-1 ring-[#D4D8FA]">
              <Sparkles className="h-3 w-3 text-[#5E6AD2]" />
              Interactive Preview · Sample Data
            </span>
            {!compact && (
              <button
                type="button"
                onClick={() => setFullscreen((v) => !v)}
                aria-label={fullscreen ? 'Exit fullscreen preview' : 'Expand fullscreen preview'}
                className="inline-flex items-center gap-1 rounded-md border border-[#E5E7EB] bg-white px-2 py-0.5 text-[10.5px] font-medium text-[#4B5563] hover:bg-[#F0F1F4] hover:text-[#17181C] cursor-pointer"
              >
                {fullscreen ? <Minimize2 className="h-3 w-3" /> : <Maximize2 className="h-3 w-3" />}
                <span className="hidden sm:inline">{fullscreen ? 'Exit Fullscreen' : 'Fullscreen'}</span>
              </button>
            )}
          </div>
        </div>

        {/* Actual Shell Architecture */}
        <div className={cn('relative flex flex-1 overflow-hidden bg-[#F7F8FA]', compact ? 'min-h-[380px]' : fullscreen ? 'h-full' : 'min-h-[560px]')}>
          <aside className={cn('hidden shrink-0 lg:block', compact ? 'w-44' : 'w-52')}>
            {renderSidebarContent()}
          </aside>

          {mobileNavOpen && (
            <div className="absolute inset-0 z-30 flex lg:hidden">
              <div className="fixed inset-0 bg-[#17181C]/30" onClick={() => setMobileNavOpen(false)} />
              <div className="relative z-10 h-full w-56 max-w-[80vw] bg-[#F5F6F8] shadow-xl">
                {renderSidebarContent()}
              </div>
            </div>
          )}

          <div className="flex min-w-0 flex-1 flex-col">
            {/* Shell Header matching UnifiedShell.tsx */}
            <header className="relative z-20 flex min-h-12 flex-wrap items-center justify-between gap-2 border-b border-[#E5E7EB] bg-white px-3.5 py-1.5">
              <div className="flex min-w-0 items-center gap-2">
                <button
                  type="button"
                  onClick={() => setMobileNavOpen(true)}
                  aria-label="Open preview navigation"
                  className="rounded-md border border-[#E5E7EB] bg-white p-1 text-[#4B5563] hover:bg-[#F0F1F4] lg:hidden"
                >
                  <Menu className="h-3.5 w-3.5" />
                </button>

                <div className="hidden items-center gap-1 text-[11px] xl:flex">
                  <span className="font-medium text-[#6B7280]">Meridian</span>
                  <ChevronRight className="h-3 w-3 text-[#9CA3AF]" />
                  <span className="max-w-[140px] truncate font-medium text-[#17181C]">
                    {currentNavMeta.label}
                  </span>
                </div>

                {/* Preview Business & Location Switcher */}
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => {
                      setSwitcherOpen((v) => !v);
                      setBellOpen(false);
                    }}
                    aria-label="Preview business and location switcher"
                    className={cn(
                      'inline-flex h-7 items-center gap-1.5 rounded-[7px] border px-2 text-[11px] font-medium cursor-pointer',
                      activeBusiness
                        ? 'border-[#D4D8FA] bg-[#EEF0FF] text-[#3E48A8]'
                        : 'border-[#E5E7EB] bg-white text-[#17181C] hover:bg-[#F5F6F8]',
                    )}
                  >
                    <Building2 className="h-3 w-3 shrink-0 text-[#5E6AD2]" />
                    <span className="max-w-[115px] truncate">
                      {activeBusiness ? activeBusiness.name : 'All Businesses'}
                    </span>
                    {activeLocation && (
                      <span className="hidden rounded bg-white/90 px-1 text-[9.5px] font-semibold text-[#3E48A8] sm:inline">
                        {activeLocation.name}
                      </span>
                    )}
                    <ChevronDown className="h-3 w-3 opacity-60" />
                  </button>

                  {switcherOpen && (
                    <div className="absolute left-0 z-30 mt-1.5 w-72 max-w-[85vw] rounded-xl border border-[#E5E7EB] bg-white p-2 shadow-xl">
                      <div className="relative mb-1.5">
                        <Search className="pointer-events-none absolute left-2 top-2 h-3 w-3 text-[#9CA3AF]" />
                        <input
                          type="text"
                          value={switcherQuery}
                          onChange={(e) => setSwitcherQuery(e.target.value)}
                          placeholder="Filter sample businesses..."
                          className="h-7 w-full rounded-md border border-[#E5E7EB] bg-[#F7F8FA] pl-7 pr-2 text-[11px] text-[#17181C] focus:border-[#5E6AD2] focus:outline-none"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedBizId(null);
                          setSelectedLocId(null);
                          setSwitcherOpen(false);
                        }}
                        className={cn(
                          'flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-[11px] cursor-pointer',
                          !selectedBizId ? 'bg-[#EEF0FF] font-semibold text-[#3E48A8]' : 'hover:bg-[#F5F6F8]',
                        )}
                      >
                        <span>All Sample Businesses</span>
                        {!selectedBizId && <Check className="h-3 w-3 text-[#5E6AD2]" />}
                      </button>
                      {PREVIEW_BUSINESSES.filter((b) =>
                        b.name.toLowerCase().includes(switcherQuery.toLowerCase()),
                      ).map((b) => (
                        <button
                          key={b.id}
                          type="button"
                          onClick={() => {
                            setSelectedBizId(b.id);
                            setSelectedLocId(null);
                            setSwitcherOpen(false);
                          }}
                          className={cn(
                            'mt-0.5 flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-[11px] cursor-pointer',
                            selectedBizId === b.id ? 'bg-[#EEF0FF] text-[#3E48A8]' : 'hover:bg-[#F5F6F8]',
                          )}
                        >
                          <span className="truncate font-medium">{b.name}</span>
                          {selectedBizId === b.id && <Check className="h-3 w-3 text-[#5E6AD2]" />}
                        </button>
                      ))}

                      {activeBusiness && (
                        <div className="mt-1.5 border-t border-[#ECEEF1] pt-1.5">
                          <p className="px-1 text-[9.5px] font-semibold uppercase text-[#6B7280]">
                            Locations
                          </p>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedLocId(null);
                              setSwitcherOpen(false);
                            }}
                            className="mt-0.5 flex w-full items-center justify-between rounded-md px-2 py-1 text-left text-[11px] hover:bg-[#F5F6F8] cursor-pointer"
                          >
                            <span>All Locations</span>
                            {!selectedLocId && <Check className="h-3 w-3 text-[#5E6AD2]" />}
                          </button>
                          {businessLocations.map((loc) => (
                            <button
                              key={loc.id}
                              type="button"
                              onClick={() => {
                                setSelectedLocId(loc.id);
                                setSwitcherOpen(false);
                              }}
                              className="mt-0.5 flex w-full items-center justify-between rounded-md px-2 py-1 text-left text-[11px] hover:bg-[#F5F6F8] cursor-pointer"
                            >
                              <span className="truncate">{loc.name}</span>
                              {selectedLocId === loc.id && <Check className="h-3 w-3 text-[#5E6AD2]" />}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                {/* Notification Bell Preview */}
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => {
                      setBellOpen((v) => !v);
                      setSwitcherOpen(false);
                    }}
                    aria-label="Preview notifications"
                    className="relative rounded-md border border-[#E5E7EB] bg-white p-1.5 text-[#4B5563] hover:bg-[#F5F6F8] cursor-pointer"
                  >
                    <Bell className="h-3.5 w-3.5" />
                    {unreadCount > 0 && (
                      <span className="absolute -right-1 -top-1 rounded-full bg-[#5E6AD2] px-1 text-[9px] font-semibold text-white">
                        {unreadCount}
                      </span>
                    )}
                  </button>
                  {bellOpen && (
                    <div className="absolute right-0 z-30 mt-1.5 w-64 rounded-xl border border-[#E5E7EB] bg-white shadow-xl">
                      <div className="flex items-center justify-between border-b px-3 py-2 text-xs font-semibold">
                        <span>Sample Notifications</span>
                        <button
                          type="button"
                          onClick={() =>
                            setNotifications((prev) => prev.map((n) => ({ ...n, unread: false })))
                          }
                          className="text-[10px] font-medium text-[#5E6AD2] cursor-pointer"
                        >
                          Mark read
                        </button>
                      </div>
                      {notifications.map((n) => (
                        <button
                          key={n.id}
                          type="button"
                          onClick={() => handleSelectNav(n.target)}
                          className="block w-full border-b px-3 py-2 text-left text-[11px] hover:bg-[#F7F8FA] cursor-pointer"
                        >
                          <span className={n.unread ? 'font-semibold text-[#17181C]' : 'text-[#4B5563]'}>
                            {n.unread ? '• ' : ''}
                            {n.title}
                          </span>
                          <span className="block text-[10px] text-[#6B7280]">{n.category} · {n.time}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <span className="hidden items-center gap-1 rounded-md border border-[#E5E7EB] bg-[#F7F8FA] px-2 py-1 text-[10px] text-[#6B7280] sm:inline-flex">
                  <Command className="h-3 w-3" />
                  ⌘K
                </span>
                <Badge tone="primary">SUPER_ADMIN</Badge>
              </div>
            </header>

            <div className={cn('flex-1 overflow-y-auto p-3.5 sm:p-5', fullscreen && 'max-h-[calc(100vh-115px)]')}>
              {signInPromptAction && (
                <div
                  role="dialog"
                  aria-label="Sign in required"
                  className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#D4D8FA] bg-[#EEF0FF] px-3.5 py-2.5 text-xs text-[#17181C]"
                >
                  <div className="flex items-center gap-2">
                    <Lock className="h-4 w-4 shrink-0 text-[#5E6AD2]" />
                    <span>
                      <strong>Read-only preview:</strong> Sign in with an authorized account to{' '}
                      {signInPromptAction.toLowerCase()}.
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {onRequestGoogleLogin ? (
                      <button
                        type="button"
                        onClick={onRequestGoogleLogin}
                        className="rounded-md bg-[#5E6AD2] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[#505BC0] cursor-pointer"
                      >
                        Continue with Google
                      </button>
                    ) : (
                      <Link
                        to="/login"
                        className="rounded-md bg-[#5E6AD2] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[#505BC0]"
                      >
                        Sign In
                      </Link>
                    )}
                    <Link
                      to="/team-login"
                      className="rounded-md border border-[#D1D5DB] bg-white px-2.5 py-1 text-[11px] font-medium text-[#17181C]"
                    >
                      Team Login
                    </Link>
                    <button
                      type="button"
                      onClick={() => setSignInPromptAction(null)}
                      className="text-[11px] text-[#6B7280] hover:text-[#17181C] cursor-pointer"
                    >
                      Dismiss
                    </button>
                  </div>
                </div>
              )}

              {renderSectionContent()}
            </div>
          </div>
        </div>

        {/* Footer Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E5E7EB] bg-[#FAFBFC] px-3.5 py-2 text-[11px] text-[#6B7280]">
          <span className="inline-flex items-center gap-1.5">
            <Shield className="h-3.5 w-3.5 text-[#5E6AD2]" />
            Matches the live Meridian GBP workspace shell · Zero real customer data exposed
          </span>
          <div className="flex items-center gap-2">
            {compact && (
              <a
                href="#preview"
                className="inline-flex items-center gap-1 font-medium text-[#5E6AD2] hover:underline"
              >
                <CheckCircle2 className="h-3 w-3" />
                Open Full Preview
              </a>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
