import {NotificationBell} from '../notifications/NotificationBell';
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BarChart3,
  BotMessageSquare,
  Building2,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Command,
  FileText,
  Image,
  LayoutDashboard,
  Link2,
  LogOut,
  MapPin,
  Menu,
  MessageSquareText,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Send,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Users,
  X,
} from 'lucide-react';
import {
  Link,
  NavLink,
  Outlet,
  useLocation,
  useNavigate,
  useSearchParams,
} from 'react-router-dom';
import {
  PERMISSION_KEYS,
  hasPlatformPermission,
  hasTenantPermission,
} from '../../constants/permissions';
import { useAuth } from '../../contexts/auth-context';
import { usePlatformAuth } from '../../contexts/platform-auth-context';
import { cn } from '../../lib/cn';
import { OrganizationStatus } from '../../types/api';
import { Badge } from '../ui/Badge';
import { Tooltip } from '../ui/Tooltip';
import { CommandPalette, type CommandItem } from './CommandPalette';

interface UnifiedNavItem {
  to: string;
  label: string;
  icon: typeof LayoutDashboard;
  permission: string | string[];
  platformOnly?: boolean;
  end?: boolean;
}

const workspaceNav: UnifiedNavItem[] = [
  {
    to: '/dashboard',
    label: 'Dashboard',
    icon: LayoutDashboard,
    permission: PERMISSION_KEYS.DASHBOARD_VIEW,
    end: true,
  },
  {
    to: '/businesses',
    label: 'Businesses',
    icon: Building2,
    permission: PERMISSION_KEYS.BUSINESSES_VIEW,
    platformOnly: true,
  },
  {
    to: '/google-accounts',
    label: 'Google Accounts',
    icon: Link2,
    permission: PERMISSION_KEYS.LOCATIONS_MANAGE_CONNECTIONS,
    platformOnly: true,
  },
  {
    to: '/locations',
    label: 'Locations',
    icon: MapPin,
    permission: PERMISSION_KEYS.LOCATIONS_VIEW,
  },
];

const reputationNav: UnifiedNavItem[] = [
  {
    to: '/reviews',
    label: 'Reviews',
    icon: MessageSquareText,
    permission: PERMISSION_KEYS.REVIEWS_VIEW,
  },
  {
    to: '/ai-assistant',
    label: 'AI Assistant',
    icon: BotMessageSquare,
    permission: PERMISSION_KEYS.AI_VIEW,
  },
  {
    to: '/approval-queue',
    label: 'Approval Queue',
    icon: CheckSquare,
    permission: PERMISSION_KEYS.REVIEWS_VIEW,
  },
  {
    to: '/publishing-history',
    label: 'Publishing History',
    icon: Send,
    permission: PERMISSION_KEYS.AUTOMATION_VIEW_LOGS,
  },
  {
    to: '/automation-overview',
    label: 'Automation Overview',
    icon: Activity,
    permission: PERMISSION_KEYS.AUTOMATION_VIEW,
  },
  {
    to: '/automation',
    label: 'Automation',
    icon: SlidersHorizontal,
    permission: PERMISSION_KEYS.AUTOMATION_VIEW,
  },
];

const marketingNav: UnifiedNavItem[] = [
  {
    to: '/posts',
    label: 'Posts',
    icon: FileText,
    permission: PERMISSION_KEYS.POSTS_VIEW,
  },
  {
    to: '/media',
    label: 'Media',
    icon: Image,
    permission: PERMISSION_KEYS.MEDIA_VIEW,
  },
];

const insightsNav: UnifiedNavItem[] = [
  {
    to: '/analytics',
    label: 'Analytics',
    icon: BarChart3,
    permission: PERMISSION_KEYS.ANALYTICS_VIEW,
  },
];

const managementNav: UnifiedNavItem[] = [
  {
    to: '/users',
    label: 'User Management',
    icon: Users,
    permission: PERMISSION_KEYS.TEAM_VIEW,
    platformOnly: true,
  },
  {
    to: '/activity',
    label: 'Activity Logs',
    icon: Activity,
    permission: PERMISSION_KEYS.DASHBOARD_VIEW,
    platformOnly: true,
  },
  {
    to: '/settings',
    label: 'Settings',
    icon: Settings,
    permission: PERMISSION_KEYS.SETTINGS_VIEW,
  },
];

const statusTone: Record<
  OrganizationStatus,
  'success' | 'warning' | 'neutral'
> = {
  ACTIVE: 'success',
  SUSPENDED: 'warning',
  ARCHIVED: 'neutral',
};

export function UnifiedShell() {
  const [authorizationRejected, setAuthorizationRejected] = useState(false);
  useEffect(() => {
    const reject = () => setAuthorizationRejected(true);
    window.addEventListener('authorized-data-rejected', reject);
    return () => window.removeEventListener('authorized-data-rejected', reject);
  }, []);
  const platformAuth = usePlatformAuth();
  const tenantAuth = useAuth();
  const isPlatformMode = Boolean(platformAuth.admin);

  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem('meridian_unified_sidebar_collapsed') === 'true';
    } catch {
      return false;
    }
  });
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [switcherQuery, setSwitcherQuery] = useState('');
  const [cmdOpen, setCmdOpen] = useState(false);
  const switcherRef = useRef<HTMLDivElement>(null);
  const mainScrollRef = useRef<HTMLElement>(null);

  useEffect(() => {
    try {
      localStorage.setItem('meridian_unified_sidebar_collapsed', String(collapsed));
    } catch {
      // ignore
    }
  }, [collapsed]);

  useEffect(() => {
    const handlePointerDown = (event: MouseEvent) => {
      if (
        switcherRef.current &&
        !switcherRef.current.contains(event.target as Node)
      ) {
        setSwitcherOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setCmdOpen((prev) => !prev);
        return;
      }
      if (event.key === 'Escape') {
        setSwitcherOpen(false);
        setMobileOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  const canAccessNavItem = useCallback(
    (item: UnifiedNavItem): boolean => {
      if (isPlatformMode) {
        return hasPlatformPermission(platformAuth.admin, item.permission);
      }
      if (item.platformOnly) return false;
      const perms = tenantAuth.activeOrg?.membership.effectivePermissions;
      return perms ? hasTenantPermission(perms, item.permission) : true;
    },
    [isPlatformMode, platformAuth.admin, tenantAuth.activeOrg],
  );

  const visibleWorkspace = useMemo(
    () => workspaceNav.filter(canAccessNavItem),
    [canAccessNavItem],
  );
  const visibleReputation = useMemo(
    () => reputationNav.filter(canAccessNavItem),
    [canAccessNavItem],
  );
  const visibleMarketing = useMemo(
    () => marketingNav.filter(canAccessNavItem),
    [canAccessNavItem],
  );
  const visibleInsights = useMemo(
    () => insightsNav.filter(canAccessNavItem),
    [canAccessNavItem],
  );
  const visibleManagement = useMemo(
    () => managementNav.filter(canAccessNavItem),
    [canAccessNavItem],
  );

  const filteredBusinesses = useMemo(() => {
    const q = switcherQuery.trim().toLowerCase();
    if (!q) return platformAuth.businesses;
    return platformAuth.businesses.filter(
      (b) =>
        b.name.toLowerCase().includes(q) ||
        b.slug.toLowerCase().includes(q) ||
        (b.category ?? '').toLowerCase().includes(q) ||
        (b.city ?? '').toLowerCase().includes(q),
    );
  }, [platformAuth.businesses, switcherQuery]);

  const currentTab = searchParams.get('tab') ?? 'overview';
  const onBusinessDetailRoute = location.pathname.startsWith('/businesses/');
  const outletScopeKey = isPlatformMode
    ? `platform-${platformAuth.activeBusinessId ?? 'all'}`
    : `emp-${tenantAuth.activeOrg?.organization.id ?? 'none'}`;

  useEffect(() => {
    if (mainScrollRef.current) {
      mainScrollRef.current.scrollTop = 0;
    }
  }, [location.pathname, currentTab, outletScopeKey]);

  const stayOnCurrentModuleOnSwitch =
    location.pathname === '/analytics' ||
    location.pathname === '/reviews' ||
    location.pathname === '/posts' ||
    location.pathname === '/media' ||
    location.pathname === '/locations' ||
    location.pathname === '/settings' ||
    location.pathname === '/ai-assistant' ||
    location.pathname === '/approval-queue' ||
    location.pathname === '/publishing-history' ||
    location.pathname === '/automation' ||
    location.pathname === '/automation-overview';

  const handleSelectBusiness = useCallback(
    (businessId: string | null, locationId?: string | null) => {
      platformAuth.selectBusiness(businessId, locationId);
      setSwitcherOpen(false);
      setSwitcherQuery('');
      if (location.pathname === '/analytics') {
        const next = new URLSearchParams(searchParams);
        if (businessId) next.set('organizationId', businessId);
        else next.delete('organizationId');
        if (locationId) next.set('locationId', locationId);
        else next.delete('locationId');
        setSearchParams(next, { replace: true });
        return;
      }
      if (stayOnCurrentModuleOnSwitch) {
        return;
      }
      if (businessId) {
        const targetTab = onBusinessDetailRoute ? currentTab : 'overview';
        navigate(`/businesses/${businessId}?tab=${targetTab}`);
      } else if (onBusinessDetailRoute) {
        navigate('/dashboard');
      }
    },
    [
      platformAuth,
      location.pathname,
      searchParams,
      setSearchParams,
      stayOnCurrentModuleOnSwitch,
      onBusinessDetailRoute,
      currentTab,
      navigate,
    ],
  );

  const handleSelectLocation = useCallback(
    (locationId: string | null) => {
      platformAuth.selectLocation(locationId);
      setSwitcherOpen(false);
      if (location.pathname === '/analytics') {
        const next = new URLSearchParams(searchParams);
        if (locationId) next.set('locationId', locationId);
        else next.delete('locationId');
        setSearchParams(next, { replace: true });
        return;
      }
      if (stayOnCurrentModuleOnSwitch) {
        return;
      }
      if (platformAuth.activeBusinessId && !onBusinessDetailRoute) {
        navigate(
          `/businesses/${platformAuth.activeBusinessId}?tab=overview`,
        );
      }
    },
    [
      platformAuth,
      location.pathname,
      searchParams,
      setSearchParams,
      stayOnCurrentModuleOnSwitch,
      onBusinessDetailRoute,
      navigate,
    ],
  );

  const currentNavLabel = useMemo(() => {
    if (onBusinessDetailRoute) {
      return `${platformAuth.activeBusiness?.name ?? 'Business'} · ${currentTab}`;
    }
    const all = [
      ...workspaceNav,
      ...reputationNav,
      ...marketingNav,
      ...insightsNav,
      ...managementNav,
    ];
    if (location.pathname === '/notifications') return 'Notifications';
    if (location.pathname === '/settings/notifications') return 'Notification Preferences';
    const found = all.find((n) => location.pathname === n.to || location.pathname.startsWith(`${n.to}/`));
    return found?.label ?? 'Dashboard';
  }, [onBusinessDetailRoute, platformAuth.activeBusiness?.name, currentTab, location.pathname]);

  const commandItems = useMemo<CommandItem[]>(() => {
    const items: CommandItem[] = [];
    for (const nav of [
      ...visibleWorkspace,
      ...visibleReputation,
      ...visibleMarketing,
      ...visibleInsights,
      ...visibleManagement,
    ]) {
      const Icon = nav.icon;
      items.push({
        id: `nav-${nav.to}`,
        label: nav.label,
        group: 'Navigation',
        icon: <Icon className="h-4 w-4" />,
        onSelect: () => navigate(nav.to),
      });
    }
    if (isPlatformMode) {
      for (const biz of platformAuth.businesses.slice(0, 20)) {
        items.push({
          id: `biz-${biz.id}`,
          label: biz.name,
          subtitle: `${biz.category ?? biz.type}${biz.city ? ` · ${biz.city}` : ''}`,
          group: 'Businesses',
          icon: <Building2 className="h-4 w-4" />,
          keywords: `${biz.slug} ${biz.status}`,
          onSelect: () => handleSelectBusiness(biz.id),
        });
      }
    } else {
      for (const org of tenantAuth.organizations) {
        items.push({
          id: `org-${org.organization.id}`,
          label: org.organization.name,
          subtitle: `${org.organization.type} · ${org.membership.role}`,
          group: 'Assigned Businesses',
          icon: <Building2 className="h-4 w-4" />,
          onSelect: () => tenantAuth.selectOrganization(org.organization.id),
        });
      }
    }
    return items;
  }, [
    visibleWorkspace,
    visibleReputation,
    visibleMarketing,
    visibleInsights,
    visibleManagement,
    isPlatformMode,
    platformAuth.businesses,
    tenantAuth,
    navigate,
    handleSelectBusiness,
  ]);

  const handleLogout = async () => {
    if (isPlatformMode) {
      await platformAuth.logout();
      navigate('/', { replace: true });
    } else {
      await tenantAuth.logout();
      navigate('/team-login', { replace: true });
    }
  };

  const renderSection = (
    title: string,
    items: UnifiedNavItem[],
    compact: boolean,
  ) => {
    if (items.length === 0) return null;
    return (
      <div className="space-y-0.5">
        {!compact && (
          <p className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-[#9CA3AF]">
            {title}
          </p>
        )}
        {items.map((item) => {
          const Icon = item.icon;
          return (
            <Tooltip key={item.to} label={item.label} disabled={!compact}>
              <NavLink
                to={item.to}
                end={item.end}
                onClick={() => setMobileOpen(false)}
                className={({ isActive }) =>
                  cn(
                    'flex w-full items-center gap-2.5 rounded-[7px] px-2.5 py-1.5 text-[13px] font-medium transition-colors duration-150',
                    isActive
                      ? 'bg-[#EEF0FF] text-[#3E48A8]'
                      : 'text-[#4B5563] hover:bg-[#ECEEF2] hover:text-[#17181C]',
                    compact && 'justify-center px-2',
                  )
                }
              >
                {({ isActive }) => (
                  <>
                    <Icon
                      className={cn(
                        'h-4 w-4 shrink-0',
                        isActive ? 'text-[#5E6AD2]' : 'text-[#6B7280]',
                      )}
                    />
                    {!compact && <span className="truncate">{item.label}</span>}
                  </>
                )}
              </NavLink>
            </Tooltip>
          );
        })}
      </div>
    );
  };

  const renderSidebar = (isMobileDrawer = false) => {
    const compact = collapsed && !isMobileDrawer;

    return (
      <div className="flex h-full min-h-0 flex-col border-r border-[#E5E7EB] bg-[#F5F6F8] text-[#17181C]">
        <div className="flex h-14 shrink-0 items-center justify-between border-b border-[#E5E7EB] px-3.5">
          <Link
            to="/dashboard"
            className="flex items-center gap-2.5 overflow-hidden"
            onClick={() => setMobileOpen(false)}
          >
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[7px] bg-[#5E6AD2] text-white shadow-[0_1px_2px_rgba(94,106,210,0.28)]">
              <ShieldCheck className="h-4 w-4" />
            </div>
            {!compact && (
              <div className="min-w-0">
                <p className="truncate text-[13px] font-semibold tracking-[-0.01em] text-[#17181C]">
                  Meridian GBP
                </p>
                <p className="truncate text-[10px] text-[#6B7280]">
                  Internal Operations
                </p>
              </div>
            )}
          </Link>
          {isMobileDrawer ? (
            <button
              type="button"
              className="rounded-[6px] p-1 text-[#6B7280] hover:bg-[#ECEEF2] hover:text-[#17181C]"
              onClick={() => setMobileOpen(false)}
              aria-label="Close menu"
            >
              <X className="h-4 w-4" />
            </button>
          ) : (
            <button
              type="button"
              className="hidden rounded-[6px] p-1 text-[#6B7280] transition-colors hover:bg-[#ECEEF2] hover:text-[#17181C] lg:inline-flex"
              onClick={() => setCollapsed((c) => !c)}
              aria-label={compact ? 'Expand sidebar' : 'Collapse sidebar'}
            >
              {compact ? (
                <PanelLeftOpen className="h-4 w-4" />
              ) : (
                <PanelLeftClose className="h-4 w-4" />
              )}
            </button>
          )}
        </div>

        <nav
          aria-label={isMobileDrawer ? 'Mobile navigation' : 'Sidebar navigation'}
          className="min-h-0 flex-1 space-y-4 overflow-y-auto px-2.5 py-3.5"
        >
          {renderSection('Workspace', visibleWorkspace, compact)}
          {renderSection('Reputation', visibleReputation, compact)}
          {renderSection('Marketing', visibleMarketing, compact)}
          {renderSection('Insights', visibleInsights, compact)}
          {renderSection('Management', visibleManagement, compact)}
        </nav>
      </div>
    );
  };

  const identityName = isPlatformMode
    ? platformAuth.admin?.name
    : tenantAuth.user?.name;
  const identityEmail = isPlatformMode
    ? platformAuth.admin?.email
    : tenantAuth.user?.email;
  const identityRole = isPlatformMode
    ? platformAuth.admin?.role
    : tenantAuth.activeOrg?.membership.role ?? 'TEAM';

  return (
    <div className="flex h-dvh w-full overflow-hidden bg-[#F7F8FA]">
      <aside
        className={cn(
          'hidden h-full min-h-0 shrink-0 transition-all duration-200 lg:block',
          collapsed ? 'w-[60px]' : 'w-60',
        )}
      >
        {renderSidebar(false)}
      </aside>

      {mobileOpen && (
        <div
          className="fixed inset-0 z-50 flex lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Navigation menu"
        >
          <div
            className="fixed inset-0 bg-[#17181C]/35 backdrop-blur-[1px]"
            onClick={() => setMobileOpen(false)}
          />
          <div className="relative z-10 h-full min-h-0 w-64 max-w-[82vw]">
            {renderSidebar(true)}
          </div>
        </div>
      )}

      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="relative z-30 flex min-h-14 shrink-0 flex-wrap items-center justify-between gap-x-2 gap-y-2 border-b border-[#E5E7EB] bg-white/95 px-3 py-2 backdrop-blur-xs sm:gap-x-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation menu"
              className="rounded-[7px] border border-[#E5E7EB] bg-white p-1.5 text-[#4B5563] hover:bg-[#F0F1F4] lg:hidden"
            >
              <Menu className="h-4 w-4" />
            </button>

            <div className="hidden items-center gap-1.5 text-xs xl:flex">
              <span className="font-medium text-[#6B7280]">Meridian</span>
              <ChevronRight className="h-3.5 w-3.5 text-[#9CA3AF]" />
              <span className="max-w-[220px] truncate font-medium text-[#17181C]">
                {currentNavLabel}
              </span>
            </div>

            {/* Unified Business & Location Switcher */}
            {isPlatformMode ? (
              <div className="relative" ref={switcherRef}>
                <button
                  type="button"
                  onClick={() => setSwitcherOpen((o) => !o)}
                  aria-expanded={switcherOpen}
                  aria-label="Business and Location Switcher"
                  className={cn(
                    'inline-flex h-8 items-center gap-2 rounded-[7px] border px-2.5 text-xs font-medium transition-colors cursor-pointer',
                    platformAuth.activeBusiness
                      ? 'border-[#D4D8FA] bg-[#EEF0FF] text-[#3E48A8]'
                      : 'border-[#E5E7EB] bg-white text-[#17181C] hover:bg-[#F5F6F8]',
                  )}
                >
                  <Building2 className="h-3.5 w-3.5 shrink-0 text-[#5E6AD2]" />
                  <span className="max-w-[96px] truncate min-[380px]:max-w-[130px] sm:max-w-[170px]">
                    {platformAuth.activeBusiness
                      ? platformAuth.activeBusiness.name
                      : 'All Businesses'}
                  </span>
                  {platformAuth.activeBusiness && platformAuth.activeLocation && (
                    <span className="hidden items-center gap-1 rounded-[5px] bg-white/90 px-1.5 py-0.5 text-[10px] font-semibold text-[#3E48A8] md:inline-flex">
                      <MapPin className="h-2.5 w-2.5 shrink-0" />
                      <span className="max-w-[100px] truncate">
                        {platformAuth.activeLocation.name}
                      </span>
                    </span>
                  )}
                  <ChevronDown className="h-3.5 w-3.5 shrink-0 opacity-60" />
                </button>

                {switcherOpen && (
                  <div className="absolute left-0 mt-1.5 max-h-[calc(100dvh-5rem)] w-80 max-w-[calc(100vw-4.5rem)] overflow-y-auto rounded-[10px] border border-[#E5E7EB] bg-white p-2 shadow-[0_12px_36px_rgba(23,24,28,0.12)] sm:w-96 sm:max-w-[92vw]">
                    <div className="relative mb-2">
                      <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[#9CA3AF]" />
                      <input
                        type="text"
                        value={switcherQuery}
                        onChange={(e) => setSwitcherQuery(e.target.value)}
                        placeholder="Search businesses..."
                        className="h-8 w-full rounded-[7px] border border-[#E5E7EB] bg-[#F7F8FA] pl-8 pr-2.5 text-xs text-[#17181C] placeholder:text-[#9CA3AF] focus:border-[#5E6AD2] focus:bg-white focus:outline-none"
                      />
                    </div>

                    <div className="max-h-52 space-y-0.5 overflow-y-auto">
                      <button
                        type="button"
                        onClick={() => handleSelectBusiness(null)}
                        className={cn(
                          'flex w-full items-center justify-between rounded-[7px] px-2.5 py-1.5 text-left text-xs transition-colors',
                          !platformAuth.activeBusinessId
                            ? 'bg-[#EEF0FF] font-semibold text-[#3E48A8]'
                            : 'text-[#4B5563] hover:bg-[#F5F6F8]',
                        )}
                      >
                        <span>All Businesses (Overview)</span>
                        {!platformAuth.activeBusinessId && (
                          <Check className="h-3.5 w-3.5 text-[#5E6AD2]" />
                        )}
                      </button>

                      <div className="my-1 border-t border-[#ECEEF1]" />

                      {filteredBusinesses.length === 0 ? (
                        <p className="px-2.5 py-3 text-center text-xs text-[#6B7280]">
                          No matching businesses.
                        </p>
                      ) : (
                        filteredBusinesses.map((biz) => {
                          const selected = biz.id === platformAuth.activeBusinessId;
                          return (
                            <button
                              key={biz.id}
                              type="button"
                              onClick={() => handleSelectBusiness(biz.id)}
                              className={cn(
                                'flex w-full items-center justify-between gap-2 rounded-[7px] px-2.5 py-1.5 text-left text-xs transition-colors',
                                selected
                                  ? 'bg-[#EEF0FF] text-[#3E48A8]'
                                  : 'text-[#17181C] hover:bg-[#F5F6F8]',
                              )}
                            >
                              <div className="min-w-0">
                                <p className="truncate font-medium">{biz.name}</p>
                                <p className="truncate text-[11px] text-[#6B7280]">
                                  {biz.category ?? biz.type}
                                  {biz.city ? ` · ${biz.city}` : ''}
                                </p>
                              </div>
                              <div className="flex shrink-0 items-center gap-1.5">
                                <Badge tone={statusTone[biz.status]}>
                                  {biz.status}
                                </Badge>
                                {selected && (
                                  <Check className="h-3.5 w-3.5 text-[#5E6AD2]" />
                                )}
                              </div>
                            </button>
                          );
                        })
                      )}
                    </div>

                    {platformAuth.activeBusiness && (
                      <div className="mt-2 border-t border-[#ECEEF1] pt-2">
                        <p className="mb-1 px-1 text-[10px] font-semibold uppercase tracking-wider text-[#6B7280]">
                          Locations in {platformAuth.activeBusiness.name}
                        </p>
                        <div className="max-h-36 space-y-0.5 overflow-y-auto">
                          <button
                            type="button"
                            onClick={() => handleSelectLocation(null)}
                            className={cn(
                              'flex w-full items-center justify-between rounded-[7px] px-2.5 py-1.5 text-left text-xs transition-colors',
                              !platformAuth.activeLocationId
                                ? 'bg-[#EEF0FF] font-semibold text-[#3E48A8]'
                                : 'text-[#4B5563] hover:bg-[#F5F6F8]',
                            )}
                          >
                            <span>All Authorized Locations</span>
                            {!platformAuth.activeLocationId && (
                              <Check className="h-3.5 w-3.5 text-[#5E6AD2]" />
                            )}
                          </button>
                          {platformAuth.activeBusinessLocations.map((loc) => {
                            const locSelected =
                              loc.id === platformAuth.activeLocationId;
                            return (
                              <button
                                key={loc.id}
                                type="button"
                                onClick={() => handleSelectLocation(loc.id)}
                                className={cn(
                                  'flex w-full items-center justify-between gap-2 rounded-[7px] px-2.5 py-1.5 text-left text-xs transition-colors',
                                  locSelected
                                    ? 'bg-[#EEF0FF] font-medium text-[#3E48A8]'
                                    : 'text-[#17181C] hover:bg-[#F5F6F8]',
                                )}
                              >
                                <span className="flex min-w-0 items-center gap-1.5">
                                  <MapPin className="h-3 w-3 shrink-0 opacity-75" />
                                  <span className="truncate">{loc.name}</span>
                                </span>
                                {locSelected && (
                                  <Check className="h-3.5 w-3.5 shrink-0 text-[#5E6AD2]" />
                                )}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    <div className="mt-2 border-t border-[#ECEEF1] pt-2">
                      <Link
                        to="/businesses"
                        onClick={() => setSwitcherOpen(false)}
                        className="flex items-center justify-between rounded-[7px] px-2.5 py-1.5 text-xs font-medium text-[#5E6AD2] hover:bg-[#EEF0FF]"
                      >
                        <span>Manage all businesses</span>
                        <ChevronLeft className="h-3.5 w-3.5 rotate-180" />
                      </Link>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              tenantAuth.organizations.length > 0 && (
                <div className="relative" ref={switcherRef}>
                  <button
                    type="button"
                    onClick={() => setSwitcherOpen((o) => !o)}
                    className="inline-flex h-8 items-center gap-2 rounded-[7px] border border-[#E5E7EB] bg-white px-2.5 text-xs font-medium text-[#17181C] hover:bg-[#F5F6F8] cursor-pointer"
                  >
                    <Building2 className="h-3.5 w-3.5 shrink-0 text-[#5E6AD2]" />
                    <span className="max-w-[140px] truncate">
                      {tenantAuth.activeOrg?.organization.name ?? 'Select Business'}
                    </span>
                    <ChevronDown className="h-3.5 w-3.5 opacity-60" />
                  </button>
                  {switcherOpen && (
                    <div className="absolute left-0 mt-1.5 max-h-[calc(100dvh-5rem)] w-72 max-w-[calc(100vw-4.5rem)] overflow-y-auto rounded-[10px] border border-[#E5E7EB] bg-white p-1.5 shadow-[0_12px_36px_rgba(23,24,28,0.12)]">
                      {tenantAuth.organizations.map((org) => {
                        const selected =
                          tenantAuth.activeOrg?.organization.id === org.organization.id;
                        return (
                          <button
                            key={org.organization.id}
                            type="button"
                            onClick={() => {
                              tenantAuth.selectOrganization(org.organization.id);
                              setSwitcherOpen(false);
                            }}
                            className={cn(
                              'flex w-full items-center justify-between rounded-[7px] px-2.5 py-2 text-left text-xs',
                              selected
                                ? 'bg-[#EEF0FF] text-[#3E48A8]'
                                : 'text-[#17181C] hover:bg-[#F5F6F8]',
                            )}
                          >
                            <span className="truncate font-medium">
                              {org.organization.name}
                            </span>
                            {selected && <Check className="h-3.5 w-3.5 text-[#5E6AD2]" />}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )
            )}
          </div>

          <div className="ml-auto flex min-w-0 flex-wrap items-center gap-2">
            <NotificationBell/>
            <button
              type="button"
              onClick={() => setCmdOpen(true)}
              aria-label="Open command palette"
              className="hidden h-8 items-center gap-2 rounded-[7px] border border-[#E5E7EB] bg-[#F7F8FA] px-2.5 text-xs text-[#6B7280] transition-colors hover:border-[#D1D5DB] hover:bg-white hover:text-[#17181C] lg:inline-flex cursor-pointer"
            >
              <Command className="h-3.5 w-3.5 text-[#9CA3AF]" />
              <span>Quick jump</span>
              <kbd className="rounded-[4px] border border-[#E5E7EB] bg-white px-1 py-0.5 text-[10px] font-medium text-[#6B7280]">
                ⌘K
              </kbd>
            </button>
            <div className="hidden max-w-[160px] text-right 2xl:block">
              <p className="truncate text-xs font-medium text-[#17181C]">{identityName}</p>
              <p className="truncate text-[11px] text-[#6B7280]">{identityEmail}</p>
            </div>
            <span className="hidden sm:inline-flex">
              <Badge tone="primary">{identityRole}</Badge>
            </span>
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="inline-flex h-8 items-center gap-1.5 rounded-[7px] border border-[#E5E7EB] bg-white px-2.5 text-xs font-medium text-[#17181C] transition-colors hover:bg-[#F0F1F4] cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5 text-[#6B7280]" />
              <span className="hidden sm:inline">Sign out</span>
            </button>
          </div>
        </header>

        <main
          ref={mainScrollRef}
          tabIndex={-1}
          className="min-h-0 min-w-0 flex-1 overflow-y-auto overflow-x-hidden focus:outline-none [scrollbar-gutter:stable]"
        >
          <div className="mx-auto w-full min-w-0 max-w-7xl px-3 py-4 sm:px-6 sm:py-6">
            {authorizationRejected ? (
              <div role="alert">
                Access could not be verified.{' '}
                <button type="button" onClick={() => window.location.reload()}>
                  Reload to verify access
                </button>
              </div>
            ) : (
              <Suspense
                fallback={
                  <div
                    role="status"
                    className="animate-pulse rounded-xl bg-gray-100 p-8 text-sm text-gray-500"
                  >
                    Loading page…
                  </div>
                }
              >
                <Outlet key={outletScopeKey} />
              </Suspense>
            )}
          </div>
        </main>
      </div>

      <CommandPalette
        open={cmdOpen}
        onClose={() => setCmdOpen(false)}
        items={commandItems}
      />
    </div>
  );
}
