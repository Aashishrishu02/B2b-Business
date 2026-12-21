import { NotificationBell } from '../notifications/NotificationBell';
import {
  lazy,
  Suspense,
  type SyntheticEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  Activity,
  BarChart3,
  BotMessageSquare,
  Building2,
  Camera,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Command,
  CreditCard,
  FileText,
  Globe,
  Image,
  Layers,
  LayoutDashboard,
  Link2,
  LogOut,
  MapPin,
  Menu,
  MessageSquareText,
  Monitor,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  Send,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Sun,
  Target,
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
import { useTheme } from '../../contexts/theme-context';
import {
  getAuthorizedCacheScope,
  setAuthorizedCacheScope,
  subscribeCacheScope,
} from '../../lib/query-cache';
import { cn } from '../../lib/cn';
import { OrganizationStatus } from '../../types/api';
import { Badge } from '../ui/Badge';
import { Tooltip } from '../ui/Tooltip';
import { prefetchRoute } from '../../workspace-routes';
import { PageSkeleton } from '../ui/LoadingState';
import type { CommandItem } from './CommandPalette';

const CommandPalette = lazy(() =>
  import('./CommandPalette').then((m) => ({ default: m.CommandPalette })),
);

interface UnifiedNavItem {
  to: string;
  label: string;
  section: string;
  icon: typeof LayoutDashboard;
  permission: string | string[];
  platformOnly?: boolean;
  tenantOnly?: boolean;
  end?: boolean;
}

/** Portfolio pages that show no single business: picking one there opens it. */
const PORTFOLIO_ROUTES = new Set(['/dashboard', '/businesses']);

const workspaceNav: UnifiedNavItem[] = [
  {
    to: '/dashboard',
    label: 'Dashboard',
    section: 'Workspace',
    icon: LayoutDashboard,
    permission: PERMISSION_KEYS.DASHBOARD_VIEW,
    end: true,
  },
  {
    to: '/businesses',
    label: 'Businesses',
    section: 'Workspace',
    icon: Building2,
    permission: PERMISSION_KEYS.BUSINESSES_VIEW,
    platformOnly: true,
  },
  {
    to: '/google-accounts',
    label: 'Google Accounts',
    section: 'Workspace',
    icon: Link2,
    permission: PERMISSION_KEYS.LOCATIONS_MANAGE_CONNECTIONS,
    platformOnly: true,
  },
  {
    to: '/locations',
    label: 'Locations',
    section: 'Workspace',
    icon: MapPin,
    permission: PERMISSION_KEYS.LOCATIONS_VIEW,
  },
];

const reputationNav: UnifiedNavItem[] = [
  {
    to: '/reviews',
    label: 'Reviews',
    section: 'Reputation',
    icon: MessageSquareText,
    permission: PERMISSION_KEYS.REVIEWS_VIEW,
  },
  {
    to: '/ai-assistant',
    label: 'AI Assistant',
    section: 'Reputation',
    icon: BotMessageSquare,
    permission: PERMISSION_KEYS.AI_VIEW,
  },
  {
    to: '/approval-queue',
    label: 'Approval Queue',
    section: 'Reputation',
    icon: CheckSquare,
    permission: PERMISSION_KEYS.REVIEWS_VIEW,
  },
  {
    to: '/publishing-history',
    label: 'Publishing History',
    section: 'Reputation',
    icon: Send,
    permission: PERMISSION_KEYS.AUTOMATION_VIEW_LOGS,
  },
  {
    to: '/automation-overview',
    label: 'Automation Overview',
    section: 'Reputation',
    icon: Activity,
    permission: PERMISSION_KEYS.AUTOMATION_VIEW,
  },
  {
    to: '/automation',
    label: 'Automation',
    section: 'Reputation',
    icon: SlidersHorizontal,
    permission: PERMISSION_KEYS.AUTOMATION_VIEW,
  },
];

const marketingNav: UnifiedNavItem[] = [
  {
    to: '/posts',
    label: 'Posts',
    section: 'Marketing',
    icon: FileText,
    permission: PERMISSION_KEYS.POSTS_VIEW,
  },
  {
    to: '/media',
    label: 'Media',
    section: 'Marketing',
    icon: Image,
    permission: PERMISSION_KEYS.MEDIA_VIEW,
  },
];

const insightsNav: UnifiedNavItem[] = [
  {
    to: '/analytics',
    label: 'Analytics',
    section: 'Insights',
    icon: BarChart3,
    permission: PERMISSION_KEYS.ANALYTICS_VIEW,
  },
  {
    to: '/website-analytics',
    label: 'Website Analytics',
    section: 'Insights',
    icon: Globe,
    permission: PERMISSION_KEYS.ANALYTICS_GOOGLE,
  },
  {
    to: '/search-console',
    label: 'Search Console',
    section: 'Insights',
    icon: Search,
    permission: PERMISSION_KEYS.SEARCH_CONSOLE_VIEW,
  },
  {
    to: '/instagram',
    label: 'Instagram',
    section: 'Insights',
    icon: Camera,
    permission: PERMISSION_KEYS.INSTAGRAM_VIEW,
  },
  {
    to: '/reports',
    label: 'Reports',
    section: 'Insights',
    icon: FileText,
    permission: PERMISSION_KEYS.REPORTS_VIEW,
  },
  {
    to: '/ranking',
    label: 'Local Ranking',
    section: 'Insights',
    icon: Target,
    permission: PERMISSION_KEYS.RANKING_VIEW,
  },
];

const managementNav: UnifiedNavItem[] = [
  {
    to: '/users',
    label: 'User Management',
    section: 'Management',
    icon: Users,
    permission: PERMISSION_KEYS.TEAM_VIEW,
    platformOnly: true,
  },
  {
    to: '/activity',
    label: 'Activity Logs',
    section: 'Management',
    icon: Activity,
    permission: PERMISSION_KEYS.DASHBOARD_VIEW,
    platformOnly: true,
  },
  {
    to: '/plans',
    label: 'Plans & Pricing',
    section: 'Management',
    icon: Layers,
    permission: PERMISSION_KEYS.BILLING_VIEW_SUBSCRIPTION,
    platformOnly: true,
  },
  {
    to: '/subscriptions',
    label: 'Billing & Subs',
    section: 'Management',
    icon: CreditCard,
    permission: PERMISSION_KEYS.BILLING_VIEW_SUBSCRIPTION,
    platformOnly: true,
  },
  {
    to: '/subscription',
    label: 'Subscription',
    section: 'Management',
    icon: CreditCard,
    permission: PERMISSION_KEYS.BILLING_VIEW_SUBSCRIPTION,
    tenantOnly: true,
  },
  {
    to: '/settings',
    label: 'Settings',
    section: 'Management',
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
  const { mode: themeMode, resolvedTheme, setMode: setThemeMode, toggleTheme } = useTheme();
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
  const switcherSearchRef = useRef<HTMLInputElement>(null);
  const mainScrollRef = useRef<HTMLElement>(null);
  const desktopNavRef = useRef<HTMLElement>(null);
  const [activeIndicator, setActiveIndicator] = useState<{
    top: number;
    height: number;
  } | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem('meridian_unified_sidebar_collapsed', String(collapsed));
    } catch {
      // ignore
    }
  }, [collapsed]);

  useEffect(() => {
    if (switcherOpen) {
      const id = window.setTimeout(() => switcherSearchRef.current?.focus(), 16);
      return () => window.clearTimeout(id);
    }
    return undefined;
  }, [switcherOpen]);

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
    (
      item: Pick<UnifiedNavItem, 'permission' | 'platformOnly' | 'tenantOnly'>,
    ): boolean => {
      if (isPlatformMode) {
        if (item.tenantOnly) return false;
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

  // Measure active link for smooth sliding indicator in desktop sidebar
  useLayoutEffect(() => {
    const navEl = desktopNavRef.current;
    if (!navEl) return;
    const activeEl = navEl.querySelector<HTMLElement>('[aria-current="page"]');
    if (!activeEl) {
      setActiveIndicator(null);
      return;
    }
    const navRect = navEl.getBoundingClientRect();
    const activeRect = activeEl.getBoundingClientRect();
    setActiveIndicator({
      top: activeRect.top - navRect.top + navEl.scrollTop,
      height: activeRect.height,
    });
  }, [
    location.pathname,
    collapsed,
    visibleWorkspace.length,
    visibleReputation.length,
    visibleMarketing.length,
    visibleInsights.length,
    visibleManagement.length,
  ]);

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

  const filteredTenantOrgs = useMemo(() => {
    const q = switcherQuery.trim().toLowerCase();
    if (!q) return tenantAuth.organizations;
    return tenantAuth.organizations.filter(
      (o) =>
        o.organization.name.toLowerCase().includes(q) ||
        o.organization.type.toLowerCase().includes(q) ||
        o.membership.role.toLowerCase().includes(q),
    );
  }, [tenantAuth.organizations, switcherQuery]);

  const currentTab = searchParams.get('tab') ?? 'overview';
  const onBusinessDetailRoute = location.pathname.startsWith('/businesses/');

  const scope = useMemo(() => {
    const admin = platformAuth.admin;
    const user = tenantAuth.user;
    const activeOrg = tenantAuth.activeOrg;
    if (admin) {
      return JSON.stringify([
        'platform',
        admin.id,
        admin.status,
        admin.role,
        admin.effectivePermissions?.slice().sort(),
        admin.unrestrictedBusinesses,
        admin.assignedBusinessIds?.slice().sort(),
      ]);
    }
    return JSON.stringify([
      'tenant',
      user?.id,
      activeOrg?.organization.id,
      activeOrg?.membership.id,
      activeOrg?.membership.status,
      activeOrg?.membership.role,
      activeOrg?.membership.effectivePermissions?.slice().sort(),
    ]);
  }, [platformAuth.admin, tenantAuth.user, tenantAuth.activeOrg]);

  const activeScope = useSyncExternalStore(subscribeCacheScope, getAuthorizedCacheScope);
  useLayoutEffect(() => {
    setAuthorizedCacheScope(scope);
    return () => setAuthorizedCacheScope('');
  }, [scope]);
  const outletScopeKey = JSON.stringify([scope, platformAuth.activeBusinessId]);

  useEffect(() => {
    if (mainScrollRef.current) {
      mainScrollRef.current.scrollTop = 0;
    }
  }, [location.pathname, currentTab, outletScopeKey]);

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
      // Switching business is a context change: modules read the active business
      // from context, so the user stays on the module they are using. The
      // business-detail page is addressed by id, so it follows the selection
      // (same tab) or returns to the dashboard when it is cleared. The portfolio
      // pages show no single business, so choosing one there opens it.
      if (onBusinessDetailRoute) {
        if (businessId) navigate(`/businesses/${businessId}?tab=${currentTab}`);
        else navigate('/dashboard');
        return;
      }
      if (businessId && PORTFOLIO_ROUTES.has(location.pathname)) {
        navigate(`/businesses/${businessId}?tab=overview`);
      }
    },
    [
      platformAuth,
      location.pathname,
      searchParams,
      setSearchParams,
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
      // Location changes keep the current module; from a portfolio page they
      // open the selected business, as choosing a business does.
      if (platformAuth.activeBusinessId && PORTFOLIO_ROUTES.has(location.pathname)) {
        navigate(`/businesses/${platformAuth.activeBusinessId}?tab=overview`);
      }
    },
    [platformAuth, location.pathname, searchParams, setSearchParams, navigate],
  );

  const breadcrumb = useMemo(() => {
    if (onBusinessDetailRoute) {
      return {
        section: 'Businesses',
        label: platformAuth.activeBusiness?.name ?? 'Business',
        sublabel: currentTab,
      };
    }
    const all = [
      ...workspaceNav,
      ...reputationNav,
      ...marketingNav,
      ...insightsNav,
      ...managementNav,
    ];
    if (location.pathname === '/notifications') {
      return { section: 'Workspace', label: 'Notifications', sublabel: null };
    }
    if (location.pathname === '/settings/notifications') {
      return { section: 'Management', label: 'Notification Preferences', sublabel: null };
    }
    const found = all.find(
      (n) => location.pathname === n.to || location.pathname.startsWith(`${n.to}/`),
    );
    return {
      section: found?.section ?? 'Workspace',
      label: found?.label ?? 'Dashboard',
      sublabel: null,
    };
  }, [onBusinessDetailRoute, platformAuth.activeBusiness?.name, currentTab, location.pathname]);

  const commandItems = useMemo<CommandItem[]>(() => {
    if (!cmdOpen) return [];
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
        subtitle: nav.section,
        group: 'Navigation',
        icon: <Icon className="h-4 w-4" />,
        onIntent: () => prefetchRoute(nav.to, isPlatformMode),
        onSelect: () => navigate(nav.to),
      });
    }
    if (isPlatformMode) {
      items.push({
        id: 'biz-all',
        label: 'All Businesses (Overview)',
        subtitle: 'Clear business filter',
        group: 'Businesses',
        icon: <Building2 className="h-4 w-4" />,
        onSelect: () => handleSelectBusiness(null),
      });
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

    items.push(
      {
        id: 'theme-light',
        label: 'Switch to Light Theme',
        subtitle: themeMode === 'light' ? 'Currently active' : 'Crisp daylight workspace',
        group: 'Appearance',
        icon: <Sun className="h-4 w-4" />,
        keywords: 'theme appearance light mode',
        onSelect: () => setThemeMode('light'),
      },
      {
        id: 'theme-dark',
        label: 'Switch to Dark Theme',
        subtitle: themeMode === 'dark' ? 'Currently active' : 'Low-glare dark workspace',
        group: 'Appearance',
        icon: <Moon className="h-4 w-4" />,
        keywords: 'theme appearance dark mode',
        onSelect: () => setThemeMode('dark'),
      },
      {
        id: 'theme-system',
        label: 'Use System Theme',
        subtitle: themeMode === 'system' ? 'Currently active' : 'Follow OS appearance',
        group: 'Appearance',
        icon: <Monitor className="h-4 w-4" />,
        keywords: 'theme appearance system auto',
        onSelect: () => setThemeMode('system'),
      },
    );

    return items;
  }, [
    cmdOpen,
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
    themeMode,
    setThemeMode,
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
          <p className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-light">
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
                    'group relative flex w-full items-center gap-2.5 rounded-[7px] px-2.5 py-2 text-[13px] font-medium transition-colors duration-150 lg:py-1.5',
                    isActive
                      ? 'bg-sidebar-active text-primary-ink'
                      : 'text-ink-secondary hover:bg-sidebar-hover hover:text-ink',
                    compact && 'justify-center px-2',
                  )
                }
              >
                {({ isActive }) => (
                  <>
                    <Icon
                      className={cn(
                        'h-4 w-4 shrink-0 transition-colors duration-150',
                        isActive ? 'text-primary-ink' : 'text-muted group-hover:text-ink',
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
      <div className="flex h-full min-h-0 flex-col border-r border-border bg-sidebar text-ink">
        <div className="flex h-14 shrink-0 items-center justify-between border-b border-border px-3.5">
          <Link
            to="/dashboard"
            className="flex items-center gap-2.5 overflow-hidden"
            onClick={() => setMobileOpen(false)}
          >
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[7px] bg-primary text-white shadow-[var(--shadow-xs)]">
              <ShieldCheck className="h-4 w-4" />
            </div>
            {!compact && (
              <div className="min-w-0">
                <p className="truncate text-[13px] font-semibold tracking-[-0.01em] text-ink">
                  Meridian GBP
                </p>
                <p className="truncate text-[10px] text-muted">
                  Internal Operations
                </p>
              </div>
            )}
          </Link>
          {isMobileDrawer ? (
            <button
              type="button"
              className="ui-press rounded-[6px] p-1.5 text-muted hover:bg-sidebar-hover hover:text-ink cursor-pointer"
              onClick={() => setMobileOpen(false)}
              aria-label="Close menu"
            >
              <X className="h-4 w-4" />
            </button>
          ) : (
            <button
              type="button"
              className="ui-press hidden rounded-[6px] p-1 text-muted hover:bg-sidebar-hover hover:text-ink lg:inline-flex cursor-pointer"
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
          ref={isMobileDrawer ? undefined : desktopNavRef}
          aria-label={isMobileDrawer ? 'Mobile navigation' : 'Sidebar navigation'}
          className="relative min-h-0 flex-1 space-y-4 overflow-y-auto px-2.5 py-3.5"
        >
          {!isMobileDrawer && activeIndicator && (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute left-1 top-0 z-10 w-[3px] rounded-full bg-primary transition-[transform,height,opacity] duration-180 ease-out"
              style={{
                height: `${Math.max(16, activeIndicator.height - 10)}px`,
                transform: `translateY(${activeIndicator.top + 5}px)`,
              }}
            />
          )}
          {renderSection('Workspace', visibleWorkspace, compact)}
          {renderSection('Reputation', visibleReputation, compact)}
          {renderSection('Marketing', visibleMarketing, compact)}
          {renderSection('Insights', visibleInsights, compact)}
          {renderSection('Management', visibleManagement, compact)}
        </nav>

        {/* Compact Sidebar Footer */}
        <div className="shrink-0 border-t border-border p-2.5">
          <div className={cn('flex items-center gap-2', compact ? 'justify-center' : 'justify-between')}>
            {!compact && (
              <div className="min-w-0">
                <p className="truncate text-xs font-medium text-ink">{identityName}</p>
                <p className="truncate text-[10px] text-muted">{identityRole}</p>
              </div>
            )}
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={resolvedTheme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
              title={resolvedTheme === 'dark' ? 'Light mode' : 'Dark mode'}
              className="ui-press inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] border border-border bg-surface text-ink-secondary hover:bg-surface-muted hover:text-ink cursor-pointer"
            >
              {resolvedTheme === 'dark' ? (
                <Sun className="h-3.5 w-3.5" />
              ) : (
                <Moon className="h-3.5 w-3.5" />
              )}
            </button>
          </div>
        </div>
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

  const canQuickPosts = canAccessNavItem({ permission: PERMISSION_KEYS.POSTS_VIEW });
  const canQuickReviews = canAccessNavItem({ permission: PERMISSION_KEYS.REVIEWS_VIEW });

  const warmLink = (event: SyntheticEvent) => {
    const link = event.target instanceof Element ? event.target.closest('a') : null;
    if (link && link.origin === window.location.origin && link.pathname !== location.pathname) {
      prefetchRoute(link.pathname, isPlatformMode);
    }
  };

  return (
    <div
      className="workspace flex h-dvh w-full overflow-hidden bg-canvas text-ink"
      onMouseOver={warmLink}
      onFocus={warmLink}
      onTouchStart={warmLink}
    >
      <aside
        className={cn(
          'hidden h-full min-h-0 shrink-0 transition-[width] duration-200 ease-out lg:block',
          collapsed ? 'w-[62px]' : 'w-60',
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
            className="ui-scrim fixed inset-0 bg-[var(--backdrop-scrim)] backdrop-blur-[1px]"
            onClick={() => setMobileOpen(false)}
          />
          <div className="ui-drawer-left relative z-10 h-full min-h-0 w-64 max-w-[82vw]">
            {renderSidebar(true)}
          </div>
        </div>
      )}

      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="relative z-30 flex min-h-14 shrink-0 flex-wrap items-center justify-between gap-x-2 gap-y-2 border-b border-border bg-surface/95 px-3 py-2 backdrop-blur-xs sm:gap-x-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation menu"
              className="ui-press inline-flex h-8 w-8 items-center justify-center rounded-[7px] border border-border bg-surface text-ink-secondary hover:bg-surface-muted lg:hidden cursor-pointer"
            >
              <Menu className="h-4 w-4" />
            </button>

            <nav aria-label="Breadcrumb" className="hidden items-center gap-1.5 text-xs xl:flex">
              <span className="font-medium text-muted">{breadcrumb.section}</span>
              <ChevronRight className="h-3.5 w-3.5 text-muted-light" />
              <span className="max-w-[180px] truncate font-medium text-ink">
                {breadcrumb.label}
              </span>
              {breadcrumb.sublabel && (
                <>
                  <ChevronRight className="h-3.5 w-3.5 text-muted-light" />
                  <span className="capitalize text-muted">{breadcrumb.sublabel}</span>
                </>
              )}
            </nav>

            {/* Unified Business & Location Switcher */}
            {isPlatformMode ? (
              <div className="relative" ref={switcherRef}>
                <button
                  type="button"
                  onClick={() => setSwitcherOpen((o) => !o)}
                  aria-expanded={switcherOpen}
                  aria-label="Business and Location Switcher"
                  className={cn(
                    'ui-press inline-flex h-8 items-center gap-2 rounded-[7px] border px-2.5 text-xs font-medium transition-colors cursor-pointer',
                    platformAuth.activeBusiness
                      ? 'border-primary-tint-border bg-primary-tint text-primary-ink'
                      : 'border-border bg-surface text-ink hover:bg-surface-subtle',
                  )}
                >
                  <Building2 className="h-3.5 w-3.5 shrink-0 text-primary-ink" />
                  <span className="max-w-[96px] truncate min-[380px]:max-w-[130px] sm:max-w-[170px]">
                    {platformAuth.activeBusiness
                      ? platformAuth.activeBusiness.name
                      : 'All Businesses'}
                  </span>
                  {platformAuth.activeBusiness && platformAuth.activeLocation && (
                    <span className="hidden items-center gap-1 rounded-[5px] bg-surface/90 px-1.5 py-0.5 text-[10px] font-semibold text-primary-ink md:inline-flex">
                      <MapPin className="h-2.5 w-2.5 shrink-0" />
                      <span className="max-w-[100px] truncate">
                        {platformAuth.activeLocation.name}
                      </span>
                    </span>
                  )}
                  <ChevronDown
                    className={cn(
                      'h-3.5 w-3.5 shrink-0 opacity-60 transition-transform duration-150',
                      switcherOpen && 'rotate-180',
                    )}
                  />
                </button>

                {switcherOpen && (
                  <div className="ui-pop absolute left-0 mt-1.5 max-h-[calc(100dvh-5rem)] w-80 max-w-[calc(100vw-4.5rem)] overflow-y-auto rounded-[10px] border border-border bg-surface-elevated p-2 text-ink shadow-[var(--shadow-lg)] sm:w-96 sm:max-w-[92vw]">
                    <div className="relative mb-2">
                      <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-light" />
                      <input
                        ref={switcherSearchRef}
                        type="text"
                        value={switcherQuery}
                        onChange={(e) => setSwitcherQuery(e.target.value)}
                        placeholder="Search businesses..."
                        aria-label="Search businesses"
                        className="h-8 w-full rounded-[7px] border border-border bg-surface-subtle pl-8 pr-2.5 text-xs text-ink placeholder:text-muted-light focus:border-primary focus:bg-surface focus:outline-none"
                      />
                    </div>

                    <div className="max-h-52 space-y-0.5 overflow-y-auto">
                      <button
                        type="button"
                        onClick={() => handleSelectBusiness(null)}
                        className={cn(
                          'flex w-full items-center justify-between rounded-[7px] px-2.5 py-1.5 text-left text-xs transition-colors cursor-pointer',
                          !platformAuth.activeBusinessId
                            ? 'bg-primary-tint font-semibold text-primary-ink'
                            : 'text-ink-secondary hover:bg-surface-subtle',
                        )}
                      >
                        <span>All Businesses (Overview)</span>
                        {!platformAuth.activeBusinessId && (
                          <Check className="h-3.5 w-3.5 text-primary-ink" />
                        )}
                      </button>

                      <div className="my-1 border-t border-border-subtle" />

                      {filteredBusinesses.length === 0 ? (
                        <p className="px-2.5 py-3 text-center text-xs text-muted">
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
                                'flex w-full items-center justify-between gap-2 rounded-[7px] px-2.5 py-1.5 text-left text-xs transition-colors cursor-pointer',
                                selected
                                  ? 'bg-primary-tint text-primary-ink'
                                  : 'text-ink hover:bg-surface-subtle',
                              )}
                            >
                              <div className="min-w-0">
                                <p className="truncate font-medium">{biz.name}</p>
                                <p className="truncate text-[11px] text-muted">
                                  {biz.category ?? biz.type}
                                  {biz.city ? ` · ${biz.city}` : ''}
                                </p>
                              </div>
                              <div className="flex shrink-0 items-center gap-1.5">
                                <Badge tone={statusTone[biz.status]}>
                                  {biz.status}
                                </Badge>
                                {selected && (
                                  <Check className="h-3.5 w-3.5 text-primary-ink" />
                                )}
                              </div>
                            </button>
                          );
                        })
                      )}
                    </div>

                    {platformAuth.activeBusiness && (
                      <div className="mt-2 border-t border-border-subtle pt-2">
                        <p className="mb-1 px-1 text-[10px] font-semibold uppercase tracking-wider text-muted">
                          Locations in {platformAuth.activeBusiness.name}
                        </p>
                        <div className="max-h-36 space-y-0.5 overflow-y-auto">
                          <button
                            type="button"
                            onClick={() => handleSelectLocation(null)}
                            className={cn(
                              'flex w-full items-center justify-between rounded-[7px] px-2.5 py-1.5 text-left text-xs transition-colors cursor-pointer',
                              !platformAuth.activeLocationId
                                ? 'bg-primary-tint font-semibold text-primary-ink'
                                : 'text-ink-secondary hover:bg-surface-subtle',
                            )}
                          >
                            <span>All Authorized Locations</span>
                            {!platformAuth.activeLocationId && (
                              <Check className="h-3.5 w-3.5 text-primary-ink" />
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
                                  'flex w-full items-center justify-between gap-2 rounded-[7px] px-2.5 py-1.5 text-left text-xs transition-colors cursor-pointer',
                                  locSelected
                                    ? 'bg-primary-tint font-medium text-primary-ink'
                                    : 'text-ink hover:bg-surface-subtle',
                                )}
                              >
                                <span className="flex min-w-0 items-center gap-1.5">
                                  <MapPin className="h-3 w-3 shrink-0 opacity-75" />
                                  <span className="truncate">{loc.name}</span>
                                </span>
                                {locSelected && (
                                  <Check className="h-3.5 w-3.5 shrink-0 text-primary-ink" />
                                )}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    <div className="mt-2 border-t border-border-subtle pt-2">
                      <Link
                        to="/businesses"
                        onClick={() => setSwitcherOpen(false)}
                        className="flex items-center justify-between rounded-[7px] px-2.5 py-1.5 text-xs font-medium text-primary-ink hover:bg-primary-tint"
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
                    aria-expanded={switcherOpen}
                    aria-label="Business Switcher"
                    className="ui-press inline-flex h-8 items-center gap-2 rounded-[7px] border border-border bg-surface px-2.5 text-xs font-medium text-ink hover:bg-surface-subtle cursor-pointer"
                  >
                    <Building2 className="h-3.5 w-3.5 shrink-0 text-primary-ink" />
                    <span className="max-w-[110px] truncate sm:max-w-[160px]">
                      {tenantAuth.activeOrg?.organization.name ?? 'Select Business'}
                    </span>
                    <ChevronDown
                      className={cn(
                        'h-3.5 w-3.5 opacity-60 transition-transform duration-150',
                        switcherOpen && 'rotate-180',
                      )}
                    />
                  </button>
                  {switcherOpen && (
                    <div className="ui-pop absolute left-0 mt-1.5 max-h-[calc(100dvh-5rem)] w-72 max-w-[calc(100vw-4.5rem)] overflow-y-auto rounded-[10px] border border-border bg-surface-elevated p-1.5 text-ink shadow-[var(--shadow-lg)]">
                      {tenantAuth.organizations.length > 2 && (
                        <div className="relative mb-1.5">
                          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-light" />
                          <input
                            ref={switcherSearchRef}
                            type="text"
                            value={switcherQuery}
                            onChange={(e) => setSwitcherQuery(e.target.value)}
                            placeholder="Search assigned businesses..."
                            aria-label="Search assigned businesses"
                            className="h-8 w-full rounded-[7px] border border-border bg-surface-subtle pl-8 pr-2.5 text-xs text-ink placeholder:text-muted-light focus:border-primary focus:bg-surface focus:outline-none"
                          />
                        </div>
                      )}
                      {filteredTenantOrgs.length === 0 ? (
                        <p className="px-2.5 py-3 text-center text-xs text-muted">
                          No matching businesses.
                        </p>
                      ) : (
                        filteredTenantOrgs.map((org) => {
                          const selected =
                            tenantAuth.activeOrg?.organization.id === org.organization.id;
                          return (
                            <button
                              key={org.organization.id}
                              type="button"
                              onClick={() => {
                                tenantAuth.selectOrganization(org.organization.id);
                                setSwitcherOpen(false);
                                setSwitcherQuery('');
                              }}
                              className={cn(
                                'flex w-full items-center justify-between gap-2 rounded-[7px] px-2.5 py-2 text-left text-xs transition-colors cursor-pointer',
                                selected
                                  ? 'bg-primary-tint text-primary-ink'
                                  : 'text-ink hover:bg-surface-subtle',
                              )}
                            >
                              <div className="min-w-0">
                                <span className="block truncate font-medium">
                                  {org.organization.name}
                                </span>
                                <span className="block truncate text-[10px] text-muted">
                                  {org.organization.type} · {org.membership.role}
                                </span>
                              </div>
                              {selected && <Check className="h-3.5 w-3.5 shrink-0 text-primary-ink" />}
                            </button>
                          );
                        })
                      )}
                    </div>
                  )}
                </div>
              )
            )}
          </div>

          <div className="ml-auto flex min-w-0 flex-wrap items-center gap-1.5 sm:gap-2">
            {/* Contextual Quick Actions */}
            {canQuickReviews && location.pathname !== '/reviews' && (
              <Link
                to="/reviews"
                className="ui-press hidden h-8 items-center gap-1.5 rounded-[7px] border border-border bg-surface px-2.5 text-xs font-medium text-ink-secondary hover:bg-surface-subtle hover:text-ink md:inline-flex"
              >
                <MessageSquareText className="h-3.5 w-3.5 text-primary-ink" />
                <span>Reviews</span>
              </Link>
            )}
            {canQuickPosts && location.pathname !== '/posts' && (
              <Link
                to="/posts"
                className="ui-press hidden h-8 items-center gap-1.5 rounded-[7px] border border-primary-tint-border bg-primary-tint px-2.5 text-xs font-medium text-primary-ink hover:brightness-95 md:inline-flex"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>New Post</span>
              </Link>
            )}

            {canAccessNavItem({ permission: PERMISSION_KEYS.NOTIFICATIONS_VIEW }) &&
              !authorizationRejected && <NotificationBell key={scope} />}

            <button
              type="button"
              onClick={toggleTheme}
              aria-label={resolvedTheme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
              title={resolvedTheme === 'dark' ? 'Light theme' : 'Dark theme'}
              className="ui-press inline-flex h-8 w-8 items-center justify-center rounded-[7px] border border-border bg-surface text-ink-secondary hover:bg-surface-muted hover:text-ink cursor-pointer"
            >
              {resolvedTheme === 'dark' ? (
                <Sun className="h-3.5 w-3.5" />
              ) : (
                <Moon className="h-3.5 w-3.5" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setCmdOpen(true)}
              aria-label="Open command palette"
              className="ui-press hidden h-8 items-center gap-2 rounded-[7px] border border-border bg-surface-subtle px-2.5 text-xs text-muted transition-colors hover:border-border-input hover:bg-surface hover:text-ink lg:inline-flex cursor-pointer"
            >
              <Command className="h-3.5 w-3.5 text-muted-light" />
              <span>Quick jump</span>
              <kbd className="rounded-[4px] border border-border bg-surface px-1 py-0.5 text-[10px] font-medium text-muted">
                ⌘K
              </kbd>
            </button>

            <div className="hidden max-w-[160px] text-right 2xl:block">
              <p className="truncate text-xs font-medium text-ink">{identityName}</p>
              <p className="truncate text-[11px] text-muted">{identityEmail}</p>
            </div>
            <span className="hidden sm:inline-flex">
              <Badge tone="primary">{identityRole}</Badge>
            </span>
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="ui-press inline-flex h-8 items-center gap-1.5 rounded-[7px] border border-border bg-surface px-2.5 text-xs font-medium text-ink hover:bg-surface-muted cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5 text-muted" />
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
              <div
                role="alert"
                className="rounded-[10px] border border-danger-border bg-danger-bg px-4 py-3 text-xs text-danger-ink"
              >
                Access could not be verified.{' '}
                <button
                  type="button"
                  onClick={() => window.location.reload()}
                  className="font-semibold underline underline-offset-2 cursor-pointer"
                >
                  Reload to verify access
                </button>
              </div>
            ) : (
              <Suspense key={location.pathname} fallback={<PageSkeleton />}>
                {activeScope === scope && <Outlet key={outletScopeKey} />}
              </Suspense>
            )}
          </div>
        </main>
      </div>

      {cmdOpen && (
        <Suspense fallback={null}>
          <CommandPalette open onClose={() => setCmdOpen(false)} items={commandItems} />
        </Suspense>
      )}
    </div>
  );
}
