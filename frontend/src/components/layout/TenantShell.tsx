import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  BotMessageSquare,
  Briefcase,
  Building2,
  Check,
  ChevronDown,
  ChevronRight,
  Command,
  CreditCard,
  LayoutDashboard,
  Link2,
  LogOut,
  MapPin,
  Menu,
  MessageSquareText,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Settings,
  ShieldCheck,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { extractApiError } from '../../api/errors';
import {
  PERMISSION_KEYS,
  hasTenantPermission,
} from '../../constants/permissions';
import { useAuth } from '../../contexts/auth-context';
import { cn } from '../../lib/cn';
import { Alert } from '../ui/Alert';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '../ui/Card';
import { Tooltip } from '../ui/Tooltip';
import { CommandPalette, type CommandItem } from './CommandPalette';
import { CreateOrganizationModal } from './CreateOrganizationModal';

interface NavItem {
  to: string;
  label: string;
  icon: typeof LayoutDashboard;
  end?: boolean;
  permission: string;
}

const primaryNav: NavItem[] = [
  {
    to: '/dashboard',
    label: 'Dashboard',
    icon: LayoutDashboard,
    permission: PERMISSION_KEYS.DASHBOARD_VIEW,
  },
  {
    to: '/locations',
    label: 'Locations',
    icon: MapPin,
    permission: PERMISSION_KEYS.LOCATIONS_VIEW,
  },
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
    to: '/analytics',
    label: 'Analytics',
    icon: BarChart3,
    permission: PERMISSION_KEYS.ANALYTICS_VIEW,
  },
];

const workspaceNav: NavItem[] = [
  {
    to: '/clients',
    label: 'Clients & Access',
    icon: Briefcase,
    permission: PERMISSION_KEYS.BUSINESSES_VIEW,
  },
  {
    to: '/subscription',
    label: 'Subscription',
    icon: CreditCard,
    permission: PERMISSION_KEYS.BILLING_VIEW_SUBSCRIPTION,
  },
  {
    to: '/settings',
    label: 'Settings',
    icon: Settings,
    end: true,
    permission: PERMISSION_KEYS.SETTINGS_VIEW,
  },
  {
    to: '/settings/team',
    label: 'Team',
    icon: Users,
    permission: PERMISSION_KEYS.TEAM_VIEW,
  },
];

const breadcrumbLabels: Record<string, string> = {
  dashboard: 'Dashboard',
  clients: 'Clients & Access',
  locations: 'Locations',
  reviews: 'Reviews',
  'ai-assistant': 'AI Assistant',
  analytics: 'Analytics',
  subscription: 'Subscription',
  settings: 'Settings',
  team: 'Team',
};

export function TenantShell() {
  const {
    user,
    organizations,
    activeOrg,
    invitations,
    selectOrganization,
    acceptInvitation,
    logout,
    logoutAll,
  } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem('meridian_tenant_sidebar_collapsed') === 'true';
    } catch {
      return false;
    }
  });
  const [cmdOpen, setCmdOpen] = useState(false);
  const [orgMenuOpen, setOrgMenuOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [createOrgOpen, setCreateOrgOpen] = useState(false);
  const [acceptingId, setAcceptingId] = useState<string | null>(null);
  const [inviteError, setInviteError] = useState<string | null>(null);

  const orgMenuRef = useRef<HTMLDivElement>(null);
  const profileMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try {
      localStorage.setItem('meridian_tenant_sidebar_collapsed', String(collapsed));
    } catch {
      // ignore
    }
  }, [collapsed]);

  useEffect(() => {
    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (orgMenuRef.current && !orgMenuRef.current.contains(target)) {
        setOrgMenuOpen(false);
      }
      if (profileMenuRef.current && !profileMenuRef.current.contains(target)) {
        setProfileMenuOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setCmdOpen((prev) => !prev);
        return;
      }
      if (event.key === 'Escape') {
        setOrgMenuOpen(false);
        setProfileMenuOpen(false);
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

  const segments = location.pathname.split('/').filter(Boolean);
  const breadcrumbs = segments.map((seg, idx) => ({
    label: breadcrumbLabels[seg] ?? seg,
    path: `/${segments.slice(0, idx + 1).join('/')}`,
  }));
  const currentPageLabel =
    breadcrumbs[breadcrumbs.length - 1]?.label ?? 'Dashboard';

  const handleAcceptInvitation = async (membershipId: string) => {
    setAcceptingId(membershipId);
    setInviteError(null);
    try {
      await acceptInvitation(membershipId);
    } catch (err) {
      setInviteError(extractApiError(err).message);
    } finally {
      setAcceptingId(null);
    }
  };

  const visiblePrimaryNav = useMemo(
    () =>
      primaryNav.filter((item) =>
        activeOrg?.membership.effectivePermissions
          ? hasTenantPermission(
              activeOrg.membership.effectivePermissions,
              item.permission,
            )
          : true,
      ),
    [activeOrg],
  );

  const visibleWorkspaceNav = useMemo(
    () =>
      workspaceNav.filter((item) =>
        activeOrg?.membership.effectivePermissions
          ? hasTenantPermission(
              activeOrg.membership.effectivePermissions,
              item.permission,
            )
          : true,
      ),
    [activeOrg],
  );

  const commandItems = useMemo<CommandItem[]>(() => {
    const items: CommandItem[] = [];
    for (const item of [...visiblePrimaryNav, ...visibleWorkspaceNav]) {
      const Icon = item.icon;
      items.push({
        id: `nav-${item.to}`,
        label: item.label,
        group: 'Navigation',
        icon: <Icon className="h-4 w-4" />,
        onSelect: () => navigate(item.to),
      });
    }
    for (const org of organizations) {
      items.push({
        id: `org-${org.organization.id}`,
        label: org.organization.name,
        subtitle: `${org.organization.type} · ${org.membership.role}`,
        group: 'Workspaces',
        icon: <Building2 className="h-4 w-4" />,
        onSelect: () => selectOrganization(org.organization.id),
      });
    }
    return items;
  }, [visiblePrimaryNav, visibleWorkspaceNav, organizations, navigate, selectOrganization]);

  const renderNavSection = (title: string, items: NavItem[], compact: boolean) => (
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

  const renderSidebar = (isMobileDrawer = false) => {
    const compact = collapsed && !isMobileDrawer;
    return (
      <div className="flex h-full flex-col border-r border-[#E5E7EB] bg-[#F5F6F8] text-[#17181C]">
        {/* Brand Header */}
        <div className="flex h-14 shrink-0 items-center justify-between border-b border-[#E5E7EB] px-3.5">
          <Link
            to="/dashboard"
            className="flex items-center gap-2.5 overflow-hidden"
            onClick={() => setMobileOpen(false)}
          >
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[7px] bg-[#5E6AD2] text-xs font-bold text-white shadow-[0_1px_2px_rgba(94,106,210,0.28)]">
              M
            </div>
            {!compact && (
              <div className="min-w-0">
                <p className="truncate text-[13px] font-semibold tracking-[-0.01em] text-[#17181C]">
                  Meridian GBP
                </p>
                <p className="truncate text-[10px] text-[#6B7280]">Business Cloud</p>
              </div>
            )}
          </Link>
          {isMobileDrawer ? (
            <button
              type="button"
              className="rounded-[6px] p-1 text-[#6B7280] hover:bg-[#ECEEF2] hover:text-[#17181C]"
              onClick={() => setMobileOpen(false)}
              aria-label="Close navigation"
            >
              <X className="h-4 w-4" />
            </button>
          ) : (
            <button
              type="button"
              className="hidden rounded-[6px] p-1 text-[#6B7280] transition-colors hover:bg-[#ECEEF2] hover:text-[#17181C] lg:inline-flex"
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

        {/* Active Workspace Summary Card */}
        {!compact && (
          <div className="border-b border-[#E5E7EB] px-3 py-2.5">
            {activeOrg ? (
              <div className="rounded-[8px] border border-[#E5E7EB] bg-white p-2.5 shadow-[0_1px_2px_rgba(16,24,40,0.03)]">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center rounded-[5px] bg-[#EEF0FF] px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-[#3E48A8]">
                    {activeOrg.organization.type}
                  </span>
                  <span className="text-[10px] font-medium text-[#6B7280]">
                    {activeOrg.membership.role}
                  </span>
                </div>
                <p className="mt-1.5 truncate text-xs font-semibold text-[#17181C]">
                  {activeOrg.organization.name}
                </p>
                <p className="truncate text-[11px] text-[#6B7280]">
                  /{activeOrg.organization.slug}
                </p>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setMobileOpen(false);
                  setCreateOrgOpen(true);
                }}
                className="flex w-full items-center justify-center gap-2 rounded-[8px] border border-dashed border-[#D1D5DB] bg-white px-3 py-2 text-xs font-medium text-[#4B5563] transition-colors hover:border-[#5E6AD2] hover:text-[#17181C]"
              >
                <Plus className="h-3.5 w-3.5 text-[#5E6AD2]" />
                <span>Create workspace</span>
              </button>
            )}
          </div>
        )}

        {/* Navigation Sections */}
        <nav className="flex-1 space-y-5 overflow-y-auto px-2.5 py-3.5">
          {renderNavSection('Profile Operations', visiblePrimaryNav, compact)}
          {renderNavSection('Workspace', visibleWorkspaceNav, compact)}
        </nav>

        {/* Sidebar Footer */}
        <div className="shrink-0 space-y-0.5 border-t border-[#E5E7EB] p-2.5">
          <Tooltip label="Platform Admin Console" disabled={!compact}>
            <Link
              to="/platform-admin/login"
              className={cn(
                'flex w-full items-center gap-2 rounded-[7px] px-2.5 py-1.5 text-xs font-medium text-[#6B7280] transition-colors hover:bg-[#ECEEF2] hover:text-[#17181C]',
                compact && 'justify-center px-2',
              )}
            >
              <ShieldCheck className="h-4 w-4 shrink-0" />
              {!compact && <span>Platform Admin Console</span>}
            </Link>
          </Tooltip>
        </div>
      </div>
    );
  };

  return (
    <div className="flex min-h-screen bg-[#F7F8FA]">
      {/* Desktop Sticky Sidebar */}
      <aside
        className={cn(
          'hidden shrink-0 transition-all duration-200 lg:sticky lg:top-0 lg:block lg:h-screen',
          collapsed ? 'w-[60px]' : 'w-60',
        )}
      >
        {renderSidebar(false)}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-50 flex lg:hidden"
          role="dialog"
          aria-modal="true"
        >
          <div
            className="fixed inset-0 bg-[#17181C]/35 backdrop-blur-[1px]"
            onClick={() => setMobileOpen(false)}
          />
          <div className="relative z-10 w-64 max-w-[80vw]">
            {renderSidebar(true)}
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-4 border-b border-[#E5E7EB] bg-white/95 px-4 backdrop-blur-xs sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation menu"
              className="rounded-[7px] border border-[#E5E7EB] bg-white p-1.5 text-[#4B5563] hover:bg-[#F0F1F4] lg:hidden"
            >
              <Menu className="h-4 w-4" />
            </button>

            <span className="truncate text-sm font-semibold text-[#17181C] sm:hidden">
              {currentPageLabel}
            </span>

            <nav
              aria-label="Breadcrumb"
              className="hidden min-w-0 items-center gap-1.5 whitespace-nowrap text-xs sm:flex"
            >
              <span className="shrink-0 font-medium text-[#6B7280]">Workspace</span>
              {breadcrumbs.map((crumb, idx) => (
                <span key={crumb.path} className="flex min-w-0 items-center gap-1.5">
                  <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[#9CA3AF]" />
                  {idx === breadcrumbs.length - 1 ? (
                    <span className="truncate font-medium text-[#17181C]">
                      {crumb.label}
                    </span>
                  ) : (
                    <Link
                      to={crumb.path}
                      className="truncate font-medium text-[#6B7280] hover:text-[#17181C]"
                    >
                      {crumb.label}
                    </Link>
                  )}
                </span>
              ))}
            </nav>
          </div>

          <div className="flex shrink-0 items-center gap-2 sm:gap-2.5">
            <button
              type="button"
              onClick={() => setCmdOpen(true)}
              aria-label="Open command palette"
              className="hidden h-8 items-center gap-2 rounded-[7px] border border-[#E5E7EB] bg-[#F7F8FA] px-2.5 text-xs text-[#6B7280] transition-colors hover:border-[#D1D5DB] hover:bg-white hover:text-[#17181C] md:inline-flex cursor-pointer"
            >
              <Command className="h-3.5 w-3.5 text-[#9CA3AF]" />
              <span>Quick jump</span>
              <kbd className="rounded-[4px] border border-[#E5E7EB] bg-white px-1 py-0.5 text-[10px] font-medium text-[#6B7280]">
                ⌘K
              </kbd>
            </button>

            {/* Quick Google Locations Link */}
            {activeOrg && (
              <Link
                to="/locations"
                className="hidden h-8 items-center gap-1.5 rounded-[7px] border border-[#E5E7EB] bg-[#F7F8FA] px-2.5 text-xs font-medium text-[#17181C] transition-colors hover:bg-[#F0F1F4] xl:inline-flex"
              >
                <Link2 className="h-3.5 w-3.5 text-[#5E6AD2]" />
                <span>GBP Locations</span>
              </Link>
            )}

            {/* Organization Selector */}
            <div className="relative" ref={orgMenuRef}>
              <button
                type="button"
                onClick={() => {
                  setOrgMenuOpen((prev) => !prev);
                  setProfileMenuOpen(false);
                }}
                className="flex h-8 items-center gap-2 rounded-[7px] border border-[#E5E7EB] bg-white px-2.5 text-xs font-medium text-[#17181C] transition-colors hover:bg-[#F5F6F8] cursor-pointer"
              >
                <Building2 className="h-3.5 w-3.5 shrink-0 text-[#5E6AD2]" />
                <span className="max-w-28 truncate sm:max-w-36 xl:max-w-44">
                  {activeOrg ? activeOrg.organization.name : 'Select workspace'}
                </span>
                {activeOrg && (
                  <Badge tone="neutral" className="hidden xl:inline-flex">
                    {activeOrg.membership.role}
                  </Badge>
                )}
                <ChevronDown className="h-3.5 w-3.5 text-[#6B7280]" />
              </button>

              {orgMenuOpen && (
                <div className="absolute right-0 mt-1.5 w-72 rounded-[10px] border border-[#E5E7EB] bg-white p-1.5 shadow-[0_12px_36px_rgba(23,24,28,0.12)]">
                  <p className="px-2.5 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-[#6B7280]">
                    Your Organizations
                  </p>
                  {organizations.length === 0 ? (
                    <p className="px-2.5 py-2 text-xs text-[#6B7280]">
                      No active organizations yet.
                    </p>
                  ) : (
                    <div className="max-h-56 space-y-0.5 overflow-y-auto">
                      {organizations.map((item) => {
                        const selected =
                          activeOrg?.organization.id === item.organization.id;
                        return (
                          <button
                            key={item.organization.id}
                            type="button"
                            onClick={() => {
                              selectOrganization(item.organization.id);
                              setOrgMenuOpen(false);
                            }}
                            className={cn(
                              'flex w-full items-center justify-between rounded-[7px] px-2.5 py-2 text-left text-xs transition-colors',
                              selected
                                ? 'bg-[#EEF0FF] text-[#3E48A8]'
                                : 'text-[#17181C] hover:bg-[#F5F6F8]',
                            )}
                          >
                            <div className="min-w-0">
                              <p className="truncate font-medium">
                                {item.organization.name}
                              </p>
                              <p className="truncate text-[11px] text-[#6B7280]">
                                {item.organization.type} · {item.membership.role}
                              </p>
                            </div>
                            {selected && <Check className="h-3.5 w-3.5 shrink-0 text-[#5E6AD2]" />}
                          </button>
                        );
                      })}
                    </div>
                  )}
                  <div className="mt-1 border-t border-[#ECEEF1] pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        setOrgMenuOpen(false);
                        setCreateOrgOpen(true);
                      }}
                      className="flex w-full items-center gap-2 rounded-[7px] px-2.5 py-2 text-xs font-medium text-[#5E6AD2] hover:bg-[#EEF0FF]"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>Create organization</span>
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* User Profile Menu */}
            <div className="relative" ref={profileMenuRef}>
              <button
                type="button"
                onClick={() => {
                  setProfileMenuOpen((prev) => !prev);
                  setOrgMenuOpen(false);
                }}
                className="flex h-8 items-center gap-2 rounded-[7px] border border-[#E5E7EB] bg-white px-2 text-xs font-medium text-[#17181C] transition-colors hover:bg-[#F5F6F8] cursor-pointer"
              >
                <div className="flex h-5.5 w-5.5 items-center justify-center rounded-full bg-[#5E6AD2] text-[10px] font-semibold text-white">
                  {user?.name?.slice(0, 1).toUpperCase() ?? 'U'}
                </div>
                <span className="hidden max-w-28 truncate xl:inline">
                  {user?.name}
                </span>
                <ChevronDown className="h-3.5 w-3.5 text-[#6B7280]" />
              </button>

              {profileMenuOpen && (
                <div className="absolute right-0 mt-1.5 w-64 rounded-[10px] border border-[#E5E7EB] bg-white p-1.5 shadow-[0_12px_36px_rgba(23,24,28,0.12)]">
                  <div className="border-b border-[#ECEEF1] px-2.5 py-2">
                    <div className="flex items-center justify-between gap-2">
                      <p className="truncate text-xs font-semibold text-[#17181C]">
                        {user?.name}
                      </p>
                      <Badge
                        tone={user?.isEmailVerified ? 'success' : 'neutral'}
                      >
                        {user?.isEmailVerified ? 'Verified' : 'Unverified'}
                      </Badge>
                    </div>
                    <p className="mt-0.5 truncate text-[11px] text-[#6B7280]">
                      {user?.email}
                    </p>
                  </div>
                  <div className="py-1">
                    <Link
                      to="/settings"
                      onClick={() => setProfileMenuOpen(false)}
                      className="flex items-center gap-2 rounded-[7px] px-2.5 py-2 text-xs text-[#17181C] hover:bg-[#F5F6F8]"
                    >
                      <Settings className="h-3.5 w-3.5 text-[#6B7280]" />
                      <span>Account &amp; workspace settings</span>
                    </Link>
                    <button
                      type="button"
                      onClick={() => {
                        setProfileMenuOpen(false);
                        void logout();
                      }}
                      className="flex w-full items-center gap-2 rounded-[7px] px-2.5 py-2 text-left text-xs text-[#17181C] hover:bg-[#F5F6F8]"
                    >
                      <LogOut className="h-3.5 w-3.5 text-[#6B7280]" />
                      <span>Sign out</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setProfileMenuOpen(false);
                        void logoutAll();
                      }}
                      className="flex w-full items-center gap-2 rounded-[7px] px-2.5 py-2 text-left text-xs text-[#DC2626] hover:bg-[#FEF2F2]"
                    >
                      <LogOut className="h-3.5 w-3.5" />
                      <span>Sign out all devices</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6">
          {/* Pending Invitations Banner */}
          {invitations.length > 0 && (
            <div className="mb-5 space-y-2">
              {inviteError && <Alert tone="error">{inviteError}</Alert>}
              {invitations.map((inv) => (
                <Alert
                  key={inv.id}
                  tone="info"
                  title={`Pending invitation to ${inv.organization.name}`}
                >
                  <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
                    <span>
                      You were invited as{' '}
                      <strong className="font-semibold">{inv.role}</strong>.
                    </span>
                    <Button
                      size="sm"
                      isLoading={acceptingId === inv.id}
                      onClick={() => void handleAcceptInvitation(inv.id)}
                    >
                      Accept invitation
                    </Button>
                  </div>
                </Alert>
              ))}
            </div>
          )}

          {/* Onboarding when user has zero active organizations */}
          {!activeOrg && location.pathname !== '/settings' ? (
            <Card className="mx-auto max-w-2xl overflow-hidden">
              <CardHeader className="border-[#D4D8FA] bg-[#EEF0FF]/60">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#5E6AD2]">
                  <Sparkles className="h-4 w-4" />
                  <span>Workspace Setup</span>
                </div>
                <CardTitle className="mt-1 text-base">
                  Welcome{user?.name ? `, ${user.name}` : ''}! Create your first
                  organization workspace
                </CardTitle>
                <CardDescription>
                  Each organization isolates Google Business Profile accounts,
                  locations, customer reviews, team members, and subscription
                  quotas.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-5 pt-5">
                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="rounded-[10px] border border-[#E5E7EB] bg-[#FAFBFC] p-3.5">
                    <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-[#5E6AD2] text-xs font-semibold text-white">
                      1
                    </span>
                    <p className="mt-2 text-xs font-semibold text-[#17181C]">
                      Create Workspace
                    </p>
                    <p className="mt-0.5 text-[11px] leading-relaxed text-[#6B7280]">
                      Choose Business mode or multi-client Agency mode.
                    </p>
                  </div>
                  <div className="rounded-[10px] border border-[#E5E7EB] bg-[#FAFBFC] p-3.5">
                    <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-[#E5E7EB] text-xs font-semibold text-[#4B5563]">
                      2
                    </span>
                    <p className="mt-2 text-xs font-semibold text-[#17181C]">
                      Connect Google
                    </p>
                    <p className="mt-0.5 text-[11px] leading-relaxed text-[#6B7280]">
                      Authorize OAuth 2.0 to import accounts &amp; locations.
                    </p>
                  </div>
                  <div className="rounded-[10px] border border-[#E5E7EB] bg-[#FAFBFC] p-3.5">
                    <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-[#E5E7EB] text-xs font-semibold text-[#4B5563]">
                      3
                    </span>
                    <p className="mt-2 text-xs font-semibold text-[#17181C]">
                      Monitor &amp; Reply
                    </p>
                    <p className="mt-0.5 text-[11px] leading-relaxed text-[#6B7280]">
                      Track ratings, analytics, and publish verified replies.
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <Button onClick={() => setCreateOrgOpen(true)}>
                    <Plus className="h-4 w-4" />
                    Create organization
                  </Button>
                  <Link to="/settings">
                    <Button variant="secondary">Manage user profile</Button>
                  </Link>
                </div>
              </CardContent>
            </Card>
          ) : (
            <Outlet key={activeOrg?.organization.id ?? 'no-workspace'} />
          )}
        </main>
      </div>

      <CreateOrganizationModal
        open={createOrgOpen}
        onClose={() => setCreateOrgOpen(false)}
      />
      <CommandPalette
        open={cmdOpen}
        onClose={() => setCmdOpen(false)}
        items={commandItems}
      />
    </div>
  );
}
