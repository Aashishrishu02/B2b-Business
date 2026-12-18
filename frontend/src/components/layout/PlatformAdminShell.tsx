import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  BarChart3,
  Building2,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Command,
  CreditCard,
  FileText,
  Image,
  Layers,
  LayoutDashboard,
  LogOut,
  MapPin,
  Menu,
  MessageSquareText,
  PanelLeftClose,
  PanelLeftOpen,
  ReceiptText,
  Search,
  Settings,
  ShieldCheck,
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
} from '../../constants/permissions';
import { usePlatformAuth } from '../../contexts/platform-auth-context';
import { cn } from '../../lib/cn';
import { OrganizationStatus } from '../../types/api';
import { Badge } from '../ui/Badge';
import { Tooltip } from '../ui/Tooltip';
import { CommandPalette, type CommandItem } from './CommandPalette';

const platformPrimaryNav = [
  {
    to: '/platform-admin/dashboard',
    label: 'Overview',
    icon: LayoutDashboard,
    permission: PERMISSION_KEYS.DASHBOARD_VIEW,
  },
  {
    to: '/platform-admin/organizations',
    label: 'Businesses / Clients',
    icon: Building2,
    permission: PERMISSION_KEYS.BUSINESSES_VIEW,
  },
];

const platformControlNav = [
  {
    to: '/platform-admin/plans',
    label: 'Subscription Plans',
    icon: Layers,
    permission: PERMISSION_KEYS.BILLING_MANAGE_SUBSCRIPTION,
  },
  {
    to: '/platform-admin/subscriptions',
    label: 'Subscriptions & Configs',
    icon: ReceiptText,
    permission: PERMISSION_KEYS.BILLING_MANAGE_SUBSCRIPTION,
  },
  {
    to: '/platform-admin/activity',
    label: 'Activity Logs',
    icon: Activity,
    permission: PERMISSION_KEYS.SETTINGS_VIEW,
  },
];

const platformSettingsNav = [
  {
    to: '/platform-admin/settings/users',
    label: 'User & Access Management',
    icon: Settings,
    permission: PERMISSION_KEYS.TEAM_VIEW,
  },
];

const businessTabShortcuts = [
  {
    tab: 'overview',
    label: 'Business Overview',
    icon: Building2,
    permission: PERMISSION_KEYS.BUSINESSES_VIEW,
  },
  {
    tab: 'locations',
    label: 'Locations',
    icon: MapPin,
    permission: PERMISSION_KEYS.LOCATIONS_VIEW,
  },
  {
    tab: 'reviews',
    label: 'Reviews',
    icon: MessageSquareText,
    permission: PERMISSION_KEYS.REVIEWS_VIEW,
  },
  {
    tab: 'posts',
    label: 'Posts',
    icon: FileText,
    permission: PERMISSION_KEYS.POSTS_VIEW,
  },
  {
    tab: 'media',
    label: 'Media',
    icon: Image,
    permission: PERMISSION_KEYS.MEDIA_VIEW,
  },
  {
    tab: 'analytics',
    label: 'Analytics',
    icon: BarChart3,
    permission: PERMISSION_KEYS.ANALYTICS_VIEW,
  },
  {
    tab: 'team',
    label: 'Team Access',
    icon: Users,
    permission: PERMISSION_KEYS.TEAM_VIEW,
  },
  {
    tab: 'subscription',
    label: 'Subscription',
    icon: CreditCard,
    permission: PERMISSION_KEYS.BILLING_VIEW_SUBSCRIPTION,
  },
  {
    tab: 'activity',
    label: 'Activity',
    icon: Activity,
    permission: PERMISSION_KEYS.SETTINGS_VIEW,
  },
  {
    tab: 'settings',
    label: 'Settings',
    icon: Settings,
    permission: PERMISSION_KEYS.SETTINGS_VIEW,
  },
] as const;

const statusTone: Record<
  OrganizationStatus,
  'success' | 'warning' | 'neutral'
> = {
  ACTIVE: 'success',
  SUSPENDED: 'warning',
  ARCHIVED: 'neutral',
};

export function PlatformAdminShell() {
  const {
    admin,
    businesses,
    activeBusiness,
    activeBusinessId,
    activeBusinessLocations,
    activeLocationId,
    activeLocation,
    locationsLoading,
    selectBusiness,
    selectLocation,
    logout,
  } = usePlatformAuth();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem('meridian_platform_sidebar_collapsed') === 'true';
    } catch {
      return false;
    }
  });
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [switcherQuery, setSwitcherQuery] = useState('');
  const [cmdOpen, setCmdOpen] = useState(false);
  const switcherRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try {
      localStorage.setItem('meridian_platform_sidebar_collapsed', String(collapsed));
    } catch {
      // ignore storage failure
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

  const filteredBusinesses = useMemo(() => {
    const q = switcherQuery.trim().toLowerCase();
    if (!q) return businesses;
    return businesses.filter(
      (b) =>
        b.name.toLowerCase().includes(q) ||
        b.slug.toLowerCase().includes(q) ||
        (b.category ?? '').toLowerCase().includes(q) ||
        (b.city ?? '').toLowerCase().includes(q),
    );
  }, [businesses, switcherQuery]);

  const visiblePrimaryNav = useMemo(
    () =>
      platformPrimaryNav.filter((item) =>
        hasPlatformPermission(admin, item.permission),
      ),
    [admin],
  );
  const visibleControlNav = useMemo(
    () =>
      platformControlNav.filter((item) =>
        hasPlatformPermission(admin, item.permission),
      ),
    [admin],
  );
  const visibleSettingsNav = useMemo(
    () =>
      platformSettingsNav.filter((item) =>
        hasPlatformPermission(admin, item.permission),
      ),
    [admin],
  );
  const visibleBusinessTabs = useMemo(
    () =>
      businessTabShortcuts.filter((item) =>
        hasPlatformPermission(admin, item.permission),
      ),
    [admin],
  );

  const currentTab = searchParams.get('tab') ?? 'overview';
  const onBusinessDetailRoute = location.pathname.startsWith(
    '/platform-admin/businesses/',
  );

  const currentNavLabel = useMemo(() => {
    if (onBusinessDetailRoute) {
      const tabMatch = businessTabShortcuts.find((t) => t.tab === currentTab);
      return `${activeBusiness?.name ?? 'Business'} · ${tabMatch?.label ?? 'Overview'}`;
    }
    const found = [
      ...platformPrimaryNav,
      ...platformControlNav,
      ...platformSettingsNav,
    ].find((n) => location.pathname.startsWith(n.to));
    if (location.pathname.startsWith('/platform-admin/businesses')) {
      return 'Businesses / Clients';
    }
    return found?.label ?? 'Console';
  }, [activeBusiness?.name, currentTab, location.pathname, onBusinessDetailRoute]);

  const handleSelectBusiness = useCallback(
    (businessId: string | null, locationId?: string | null) => {
      selectBusiness(businessId, locationId);
      setSwitcherOpen(false);
      setSwitcherQuery('');
      if (businessId) {
        const targetTab = onBusinessDetailRoute ? currentTab : 'overview';
        navigate(`/platform-admin/businesses/${businessId}?tab=${targetTab}`);
      } else if (onBusinessDetailRoute) {
        navigate('/platform-admin/dashboard');
      }
    },
    [selectBusiness, onBusinessDetailRoute, currentTab, navigate],
  );

  const handleSelectLocation = useCallback(
    (locationId: string | null) => {
      selectLocation(locationId);
      setSwitcherOpen(false);
      if (activeBusinessId && !onBusinessDetailRoute) {
        navigate(`/platform-admin/businesses/${activeBusinessId}?tab=overview`);
      }
    },
    [selectLocation, activeBusinessId, onBusinessDetailRoute, navigate],
  );

  const commandItems = useMemo<CommandItem[]>(() => {
    const items: CommandItem[] = [];
    for (const nav of [...visiblePrimaryNav, ...visibleControlNav, ...visibleSettingsNav]) {
      const Icon = nav.icon;
      items.push({
        id: `nav-${nav.to}`,
        label: nav.label,
        group: 'Navigation',
        icon: <Icon className="h-4 w-4" />,
        onSelect: () => navigate(nav.to),
      });
    }
    for (const biz of businesses.slice(0, 20)) {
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
    if (activeBusiness) {
      for (const loc of activeBusinessLocations.slice(0, 15)) {
        items.push({
          id: `loc-${loc.id}`,
          label: loc.name,
          subtitle: `Location in ${activeBusiness.name}`,
          group: 'Locations',
          icon: <MapPin className="h-4 w-4" />,
          onSelect: () => handleSelectLocation(loc.id),
        });
      }
    }
    return items;
  }, [
    visiblePrimaryNav,
    visibleControlNav,
    visibleSettingsNav,
    businesses,
    activeBusiness,
    activeBusinessLocations,
    navigate,
    handleSelectBusiness,
    handleSelectLocation,
  ]);

  const renderSidebar = (isMobileDrawer = false) => {
    const compact = collapsed && !isMobileDrawer;

    return (
      <div className="flex h-full flex-col border-r border-border bg-surface-subtle text-ink">
        <div className="flex h-14 shrink-0 items-center justify-between border-b border-border px-3.5">
          <div className="flex items-center gap-2.5 overflow-hidden">
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[7px] bg-primary text-white shadow-[0_1px_2px_rgba(94,106,210,0.28)]">
              <ShieldCheck className="h-4 w-4" />
            </div>
            {!compact && (
              <div className="min-w-0">
                <p className="truncate text-[13px] font-semibold tracking-[-0.01em] text-ink">
                  Meridian Admin
                </p>
                <p className="truncate text-[10px] text-muted">
                  Centralized GBP Hub
                </p>
              </div>
            )}
          </div>
          {isMobileDrawer ? (
            <button
              type="button"
              className="rounded-[6px] p-1 text-muted hover:bg-surface-muted hover:text-ink"
              onClick={() => setMobileOpen(false)}
              aria-label="Close platform menu"
            >
              <X className="h-4 w-4" />
            </button>
          ) : (
            <button
              type="button"
              className="hidden rounded-[6px] p-1 text-muted transition-colors hover:bg-surface-muted hover:text-ink lg:inline-flex"
              onClick={() => setCollapsed((c) => !c)}
              aria-label={compact ? 'Expand sidebar' : 'Collapse sidebar'}
              title={compact ? 'Expand sidebar' : 'Collapse sidebar'}
            >
              {compact ? (
                <PanelLeftOpen className="h-4 w-4" />
              ) : (
                <PanelLeftClose className="h-4 w-4" />
              )}
            </button>
          )}
        </div>

        {/* Active Business Context Indicator inside Sidebar */}
        {!compact && (
          <div className="border-b border-border px-3 py-2.5">
            {activeBusiness ? (
              <div className="rounded-[8px] border border-border bg-surface p-2.5 shadow-[0_1px_2px_rgba(16,24,40,0.03)]">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-primary-ink">
                    Active Business
                  </span>
                  <button
                    type="button"
                    onClick={() => handleSelectBusiness(null)}
                    className="text-[10px] font-medium text-muted hover:text-ink"
                  >
                    Clear
                  </button>
                </div>
                <p className="mt-1 truncate text-xs font-semibold text-ink">
                  {activeBusiness.name}
                </p>
                <p className="truncate text-[11px] text-muted">
                  {activeBusiness.category ?? activeBusiness.type} ·{' '}
                  {activeBusiness.status}
                </p>
              </div>
            ) : (
              <div className="rounded-[8px] border border-dashed border-border-input bg-surface/70 px-2.5 py-2">
                <p className="text-[11px] font-medium text-ink-secondary">
                  Global Platform View
                </p>
                <p className="text-[10px] text-muted">
                  Select a business in the switcher to inspect its workspace.
                </p>
              </div>
            )}
          </div>
        )}

        <nav className="flex-1 space-y-5 overflow-y-auto px-2.5 py-3.5">
          <div className="space-y-0.5">
            {!compact && (
              <p className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-light">
                Platform
              </p>
            )}
            {visiblePrimaryNav.map((item) => {
              const Icon = item.icon;
              return (
                <Tooltip key={item.to} label={item.label} disabled={!compact}>
                  <NavLink
                    to={item.to}
                    onClick={() => setMobileOpen(false)}
                    className={({ isActive }) =>
                      cn(
                        'flex w-full items-center gap-2.5 rounded-[7px] px-2.5 py-1.5 text-[13px] font-medium transition-colors duration-150',
                        isActive
                          ? 'bg-primary-tint text-primary-ink'
                          : 'text-ink-secondary hover:bg-surface-muted hover:text-ink',
                        compact && 'justify-center px-2',
                      )
                    }
                  >
                    {({ isActive }) => (
                      <>
                        <Icon
                          className={cn(
                            'h-4 w-4 shrink-0',
                            isActive ? 'text-primary-ink' : 'text-muted',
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

          {activeBusinessId && visibleBusinessTabs.length > 0 && (
            <div className="space-y-0.5">
              {!compact && (
                <p className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-light">
                  Selected Business
                </p>
              )}
              {visibleBusinessTabs.map((item) => {
                const Icon = item.icon;
                const isTabActive =
                  onBusinessDetailRoute &&
                  location.pathname ===
                    `/platform-admin/businesses/${activeBusinessId}` &&
                  currentTab === item.tab;
                return (
                  <Tooltip key={item.tab} label={item.label} disabled={!compact}>
                    <Link
                      to={`/platform-admin/businesses/${activeBusinessId}?tab=${item.tab}`}
                      onClick={() => setMobileOpen(false)}
                      className={cn(
                        'flex w-full items-center gap-2.5 rounded-[7px] px-2.5 py-1.5 text-[13px] font-medium transition-colors duration-150',
                        isTabActive
                          ? 'bg-primary-tint text-primary-ink'
                          : 'text-ink-secondary hover:bg-surface-muted hover:text-ink',
                        compact && 'justify-center px-2',
                      )}
                    >
                      <Icon
                        className={cn(
                          'h-3.5 w-3.5 shrink-0',
                          isTabActive ? 'text-primary-ink' : 'text-muted',
                        )}
                      />
                      {!compact && <span className="truncate">{item.label}</span>}
                    </Link>
                  </Tooltip>
                );
              })}
            </div>
          )}

          {visibleControlNav.length > 0 && (
            <div className="space-y-0.5">
              {!compact && (
                <p className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-light">
                  Billing &amp; Governance
                </p>
              )}
              {visibleControlNav.map((item) => {
                const Icon = item.icon;
                return (
                  <Tooltip key={item.to} label={item.label} disabled={!compact}>
                    <NavLink
                      to={item.to}
                      onClick={() => setMobileOpen(false)}
                      className={({ isActive }) =>
                        cn(
                          'flex w-full items-center gap-2.5 rounded-[7px] px-2.5 py-1.5 text-[13px] font-medium transition-colors duration-150',
                          isActive
                            ? 'bg-primary-tint text-primary-ink'
                            : 'text-ink-secondary hover:bg-surface-muted hover:text-ink',
                          compact && 'justify-center px-2',
                        )
                      }
                    >
                      {({ isActive }) => (
                        <>
                          <Icon
                            className={cn(
                              'h-4 w-4 shrink-0',
                              isActive ? 'text-primary-ink' : 'text-muted',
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
          )}

          {visibleSettingsNav.length > 0 && (
            <div className="space-y-0.5">
              {!compact && (
                <p className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-light">
                  Settings
                </p>
              )}
              {visibleSettingsNav.map((item) => {
                const Icon = item.icon;
                return (
                  <Tooltip key={item.to} label={item.label} disabled={!compact}>
                    <NavLink
                      to={item.to}
                      onClick={() => setMobileOpen(false)}
                      className={({ isActive }) =>
                        cn(
                          'flex w-full items-center gap-2.5 rounded-[7px] px-2.5 py-1.5 text-[13px] font-medium transition-colors duration-150',
                          isActive
                            ? 'bg-primary-tint text-primary-ink'
                            : 'text-ink-secondary hover:bg-surface-muted hover:text-ink',
                          compact && 'justify-center px-2',
                        )
                      }
                    >
                      {({ isActive }) => (
                        <>
                          <Icon
                            className={cn(
                              'h-4 w-4 shrink-0',
                              isActive ? 'text-primary-ink' : 'text-muted',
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
          )}
        </nav>

        <div className="shrink-0 border-t border-border p-2.5">
          <Tooltip label="Customer Portal" disabled={!compact}>
            <Link
              to="/login"
              className={cn(
                'flex w-full items-center gap-2 rounded-[7px] px-2.5 py-1.5 text-xs font-medium text-muted transition-colors hover:bg-surface-muted hover:text-ink',
                compact && 'justify-center px-2',
              )}
            >
              <ArrowLeft className="h-4 w-4 shrink-0" />
              {!compact && <span>Customer Portal</span>}
            </Link>
          </Tooltip>
        </div>
      </div>
    );
  };

  return (
    <div className="flex min-h-screen bg-canvas">
      <aside
        className={cn(
          'hidden shrink-0 transition-all duration-200 lg:sticky lg:top-0 lg:block lg:h-screen',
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
        >
          <div
            className="fixed inset-0 bg-charcoal-bg/35 backdrop-blur-[1px]"
            onClick={() => setMobileOpen(false)}
          />
          <div className="relative z-10 h-full w-64 max-w-[82vw]">
            {renderSidebar(true)}
          </div>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex min-h-14 flex-wrap items-center justify-between gap-3 border-b border-border bg-surface/95 px-4 py-2 backdrop-blur-xs sm:px-6">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open platform menu"
              className="rounded-[7px] border border-border bg-surface p-1.5 text-ink-secondary hover:bg-surface-muted lg:hidden"
            >
              <Menu className="h-4 w-4" />
            </button>

            <div className="hidden items-center gap-1.5 text-xs sm:flex">
              <span className="font-medium text-muted">Platform</span>
              <ChevronRight className="h-3.5 w-3.5 text-muted-light" />
              <span className="max-w-[240px] truncate font-medium text-ink">
                {currentNavLabel}
              </span>
            </div>

            {/* Platform Business & Location Switcher */}
            <div className="relative" ref={switcherRef}>
              <button
                type="button"
                onClick={() => setSwitcherOpen((o) => !o)}
                aria-expanded={switcherOpen}
                aria-label="Business and Location Switcher"
                className={cn(
                  'inline-flex h-8 items-center gap-2 rounded-[7px] border px-2.5 text-xs font-medium transition-colors cursor-pointer',
                  activeBusiness
                    ? 'border-primary-tint-border bg-primary-tint text-primary-ink'
                    : 'border-border bg-surface text-ink hover:bg-surface-subtle',
                )}
              >
                <Building2 className="h-3.5 w-3.5 shrink-0 text-primary-ink" />
                <span className="max-w-[120px] truncate sm:max-w-[170px]">
                  {activeBusiness ? activeBusiness.name : 'Switch Business...'}
                </span>
                {activeBusiness && activeLocation && (
                  <span className="hidden items-center gap-1 rounded-[5px] bg-surface/90 px-1.5 py-0.5 text-[10px] font-semibold text-primary-ink md:inline-flex">
                    <MapPin className="h-2.5 w-2.5 shrink-0" />
                    <span className="max-w-[100px] truncate">
                      {activeLocation.name}
                    </span>
                  </span>
                )}
                <ChevronDown className="h-3.5 w-3.5 shrink-0 opacity-60" />
              </button>

              {switcherOpen && (
                <div className="absolute left-0 mt-1.5 w-80 max-w-[92vw] rounded-[10px] border border-border bg-surface p-2 shadow-[0_12px_36px_rgba(23,24,28,0.12)] sm:w-96">
                  <div className="relative mb-2">
                    <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-light" />
                    <input
                      type="text"
                      value={switcherQuery}
                      onChange={(e) => setSwitcherQuery(e.target.value)}
                      placeholder="Filter businesses by name, slug, city..."
                      className="h-8 w-full rounded-[7px] border border-border bg-canvas pl-8 pr-2.5 text-xs text-ink placeholder:text-muted-light focus:border-primary focus:bg-surface focus:outline-none"
                    />
                  </div>

                  <div className="max-h-52 space-y-0.5 overflow-y-auto">
                    <button
                      type="button"
                      onClick={() => handleSelectBusiness(null)}
                      className={cn(
                        'flex w-full items-center justify-between rounded-[7px] px-2.5 py-1.5 text-left text-xs transition-colors',
                        !activeBusinessId
                          ? 'bg-primary-tint font-semibold text-primary-ink'
                          : 'text-ink-secondary hover:bg-surface-subtle',
                      )}
                    >
                      <span>All Businesses (Global Overview)</span>
                      {!activeBusinessId && <Check className="h-3.5 w-3.5 text-primary-ink" />}
                    </button>

                    <div className="my-1 border-t border-border-subtle" />

                    {filteredBusinesses.length === 0 ? (
                      <p className="px-2.5 py-3 text-center text-xs text-muted">
                        No matching businesses.
                      </p>
                    ) : (
                      filteredBusinesses.map((biz) => {
                        const selected = biz.id === activeBusinessId;
                        return (
                          <button
                            key={biz.id}
                            type="button"
                            onClick={() => handleSelectBusiness(biz.id)}
                            className={cn(
                              'flex w-full items-center justify-between gap-2 rounded-[7px] px-2.5 py-1.5 text-left text-xs transition-colors',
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
                              {selected && <Check className="h-3.5 w-3.5 text-primary-ink" />}
                            </div>
                          </button>
                        );
                      })
                    )}
                  </div>

                  {activeBusiness && (
                    <div className="mt-2 border-t border-border-subtle pt-2">
                      <div className="mb-1 flex items-center justify-between px-1">
                        <span className="text-[10px] font-semibold uppercase tracking-wider text-muted">
                          Location in {activeBusiness.name}
                        </span>
                        {locationsLoading && (
                          <span className="text-[10px] text-muted">
                            Loading...
                          </span>
                        )}
                      </div>
                      <div className="max-h-36 space-y-0.5 overflow-y-auto">
                        <button
                          type="button"
                          onClick={() => handleSelectLocation(null)}
                          className={cn(
                            'flex w-full items-center justify-between rounded-[7px] px-2.5 py-1.5 text-left text-xs transition-colors',
                            !activeLocationId
                              ? 'bg-primary-tint font-semibold text-primary-ink'
                              : 'text-ink-secondary hover:bg-surface-subtle',
                          )}
                        >
                          <span>All Authorized Locations</span>
                          {!activeLocationId && <Check className="h-3.5 w-3.5 text-primary-ink" />}
                        </button>
                        {activeBusinessLocations.length === 0 && !locationsLoading ? (
                          <p className="px-2.5 py-1.5 text-[11px] text-muted">
                            No synced locations for this business yet.
                          </p>
                        ) : (
                          activeBusinessLocations.map((loc) => {
                            const locSelected = loc.id === activeLocationId;
                            return (
                              <button
                                key={loc.id}
                                type="button"
                                onClick={() => handleSelectLocation(loc.id)}
                                className={cn(
                                  'flex w-full items-center justify-between gap-2 rounded-[7px] px-2.5 py-1.5 text-left text-xs transition-colors',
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
                          })
                        )}
                      </div>
                    </div>
                  )}

                  <div className="mt-2 border-t border-border-subtle pt-2">
                    <Link
                      to="/platform-admin/organizations"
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
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setCmdOpen(true)}
              aria-label="Open command palette"
              className="hidden h-8 items-center gap-2 rounded-[7px] border border-border bg-canvas px-2.5 text-xs text-muted transition-colors hover:border-border-input hover:bg-surface hover:text-ink sm:inline-flex cursor-pointer"
            >
              <Command className="h-3.5 w-3.5 text-muted-light" />
              <span>Quick jump</span>
              <kbd className="rounded-[4px] border border-border bg-surface px-1 py-0.5 text-[10px] font-medium text-muted">
                ⌘K
              </kbd>
            </button>
            <div className="hidden text-right md:block">
              <p className="text-xs font-medium text-ink">
                {admin?.name}
              </p>
              <p className="text-[11px] text-muted">{admin?.email}</p>
            </div>
            {admin && <Badge tone="primary">{admin.role}</Badge>}
            <button
              type="button"
              onClick={() => void logout()}
              className="inline-flex h-8 items-center gap-1.5 rounded-[7px] border border-border bg-surface px-2.5 text-xs font-medium text-ink transition-colors hover:bg-surface-muted cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5 text-muted" />
              <span className="hidden sm:inline">Sign out</span>
            </button>
          </div>
        </header>

        {activeBusiness && !onBusinessDetailRoute && (
          <div className="border-b border-primary-tint-border bg-primary-tint/70 px-4 py-2 text-xs text-primary-ink sm:px-6">
            <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <Building2 className="h-3.5 w-3.5 shrink-0 text-primary-ink" />
                <span>
                  Active Business Context:{' '}
                  <strong className="font-semibold">{activeBusiness.name}</strong>{' '}
                  ({activeBusiness.status})
                </span>
                {activeLocation && (
                  <span className="inline-flex items-center gap-1 rounded-[5px] bg-surface px-2 py-0.5 text-[11px] font-medium text-primary-ink">
                    <MapPin className="h-3 w-3 shrink-0" />
                    {activeLocation.name}
                    <button
                      type="button"
                      onClick={() => selectLocation(null)}
                      aria-label="Clear location selection"
                      className="ml-0.5 text-muted hover:text-ink"
                    >
                      ×
                    </button>
                  </span>
                )}
              </div>
              <div className="flex items-center gap-3">
                <Link
                  to={`/platform-admin/businesses/${activeBusiness.id}?tab=overview`}
                  className="font-semibold underline underline-offset-2 hover:text-ink"
                >
                  Open Business Workspace
                </Link>
                <button
                  type="button"
                  onClick={() => handleSelectBusiness(null)}
                  className="text-[11px] font-medium text-muted hover:text-ink"
                >
                  Exit context
                </button>
              </div>
            </div>
          </div>
        )}

        <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6">
          <Outlet />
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
