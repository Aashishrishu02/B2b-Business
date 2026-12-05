import { useState } from 'react';
import {
  BarChart3,
  BotMessageSquare,
  Briefcase,
  Building2,
  Check,
  ChevronDown,
  ChevronRight,
  CreditCard,
  LayoutDashboard,
  LogOut,
  MapPin,
  Menu,
  MessageSquareText,
  Plus,
  Settings,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { extractApiError } from '../../api/errors';
import { useAuth } from '../../contexts/auth-context';
import { cn } from '../../lib/cn';
import { Alert } from '../ui/Alert';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../ui/Card';
import { CreateOrganizationModal } from './CreateOrganizationModal';

interface NavItem {
  to: string;
  label: string;
  icon: typeof LayoutDashboard;
  end?: boolean;
}

const primaryNav: NavItem[] = [
  { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { to: '/locations', label: 'Locations', icon: MapPin },
  { to: '/reviews', label: 'Reviews', icon: MessageSquareText },
  { to: '/ai-assistant', label: 'AI Assistant', icon: BotMessageSquare },
  { to: '/analytics', label: 'Analytics', icon: BarChart3 },
];

const workspaceNav: NavItem[] = [
  { to: '/clients', label: 'Clients & Access', icon: Briefcase },
  { to: '/subscription', label: 'Subscription', icon: CreditCard },
  { to: '/settings', label: 'Settings', icon: Settings, end: true },
  { to: '/settings/team', label: 'Team', icon: Users },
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
  const [mobileOpen, setMobileOpen] = useState(false);
  const [orgMenuOpen, setOrgMenuOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [createOrgOpen, setCreateOrgOpen] = useState(false);
  const [acceptingId, setAcceptingId] = useState<string | null>(null);
  const [inviteError, setInviteError] = useState<string | null>(null);

  const segments = location.pathname.split('/').filter(Boolean);
  const breadcrumbs = segments.map((seg, idx) => ({
    label: breadcrumbLabels[seg] ?? seg,
    path: `/${segments.slice(0, idx + 1).join('/')}`,
  }));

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

  const renderNavSection = (title: string, items: NavItem[]) => (
    <div className="space-y-1">
      <p className="px-3 text-[11px] font-semibold uppercase tracking-wider text-[#6E7480]">
        {title}
      </p>
      {items.map((item) => {
        const Icon = item.icon;
        return (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            onClick={() => setMobileOpen(false)}
            className={({ isActive }) =>
              cn(
                'flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors',
                isActive
                  ? 'bg-[#2A2E38] text-white'
                  : 'text-[#B5BAC4] hover:bg-[#21242C] hover:text-white',
              )
            }
          >
            <Icon className="h-4 w-4 shrink-0 opacity-85" />
            <span>{item.label}</span>
          </NavLink>
        );
      })}
    </div>
  );

  const sidebarContent = (
    <div className="flex h-full flex-col bg-[#16181D] text-[#F4F3EF]">
      <div className="flex h-16 items-center justify-between border-b border-[#252831] px-4">
        <Link
          to="/dashboard"
          className="flex items-center gap-2.5"
          onClick={() => setMobileOpen(false)}
        >
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#1D4ED8] text-white font-semibold text-sm">
            M
          </div>
          <div>
            <p className="text-sm font-semibold tracking-tight text-white">
              Meridian GBP
            </p>
            <p className="text-[11px] text-[#8B919D]">Business Cloud</p>
          </div>
        </Link>
        <button
          type="button"
          className="rounded-md p-1 text-[#8B919D] hover:bg-[#252831] hover:text-white lg:hidden"
          onClick={() => setMobileOpen(false)}
          aria-label="Close navigation"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <nav className="flex-1 space-y-6 overflow-y-auto px-3 py-5">
        {renderNavSection('Profile Operations', primaryNav)}
        {renderNavSection('Workspace', workspaceNav)}
      </nav>

      <div className="border-t border-[#252831] p-3">
        <Link
          to="/platform-admin/login"
          className="flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium text-[#8B919D] transition-colors hover:bg-[#21242C] hover:text-white"
        >
          <ShieldCheck className="h-4 w-4" />
          <span>Platform Admin Console</span>
        </Link>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-[#F7F6F2]">
      {/* Desktop Sidebar */}
      <aside className="hidden w-64 shrink-0 lg:block">{sidebarContent}</aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-50 flex lg:hidden"
          role="dialog"
          aria-modal="true"
        >
          <div
            className="fixed inset-0 bg-black/50"
            onClick={() => setMobileOpen(false)}
          />
          <div className="relative z-10 w-64 max-w-[80vw]">
            {sidebarContent}
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-4 border-b border-[#E6E4DE] bg-white px-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation menu"
              className="rounded-lg border border-[#E6E4DE] p-2 text-[#4B5563] hover:bg-[#F7F6F2] lg:hidden"
            >
              <Menu className="h-4 w-4" />
            </button>

            <nav aria-label="Breadcrumb" className="hidden items-center gap-1.5 text-xs sm:flex">
              <span className="font-medium text-[#646973]">Workspace</span>
              {breadcrumbs.map((crumb, idx) => (
                <span key={crumb.path} className="flex items-center gap-1.5">
                  <ChevronRight className="h-3.5 w-3.5 text-[#9CA3AF]" />
                  {idx === breadcrumbs.length - 1 ? (
                    <span className="font-semibold text-[#17191E]">
                      {crumb.label}
                    </span>
                  ) : (
                    <Link
                      to={crumb.path}
                      className="font-medium text-[#646973] hover:text-[#17191E]"
                    >
                      {crumb.label}
                    </Link>
                  )}
                </span>
              ))}
            </nav>
          </div>

          <div className="flex items-center gap-2.5 sm:gap-3">
            {/* Organization Selector */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setOrgMenuOpen((prev) => !prev);
                  setProfileMenuOpen(false);
                }}
                className="flex h-9 items-center gap-2 rounded-lg border border-[#DCD8CF] bg-[#FAF9F6] px-3 text-xs font-medium text-[#17191E] hover:bg-[#F2F0EB]"
              >
                <Building2 className="h-3.5 w-3.5 text-[#4B5563]" />
                <span className="max-w-32 truncate sm:max-w-44">
                  {activeOrg ? activeOrg.organization.name : 'Select workspace'}
                </span>
                {activeOrg && (
                  <Badge tone="neutral" className="hidden sm:inline-flex">
                    {activeOrg.membership.role}
                  </Badge>
                )}
                <ChevronDown className="h-3.5 w-3.5 text-[#646973]" />
              </button>

              {orgMenuOpen && (
                <div className="absolute right-0 mt-1.5 w-72 rounded-xl border border-[#E6E4DE] bg-white p-1.5 shadow-lg">
                  <p className="px-2.5 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#646973]">
                    Your Organizations
                  </p>
                  {organizations.length === 0 ? (
                    <p className="px-2.5 py-2 text-xs text-[#646973]">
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
                              'flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs transition-colors',
                              selected
                                ? 'bg-[#EFF6FF] text-[#1E3A8A]'
                                : 'text-[#17191E] hover:bg-[#F7F6F2]',
                            )}
                          >
                            <div className="min-w-0">
                              <p className="truncate font-medium">
                                {item.organization.name}
                              </p>
                              <p className="truncate text-[11px] text-[#646973]">
                                {item.organization.slug} · {item.membership.role}
                              </p>
                            </div>
                            {selected && <Check className="h-3.5 w-3.5 shrink-0" />}
                          </button>
                        );
                      })}
                    </div>
                  )}
                  <div className="mt-1 border-t border-[#EFECE6] pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        setOrgMenuOpen(false);
                        setCreateOrgOpen(true);
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-medium text-[#1D4ED8] hover:bg-[#EFF6FF]"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>Create organization</span>
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* User Profile Menu */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setProfileMenuOpen((prev) => !prev);
                  setOrgMenuOpen(false);
                }}
                className="flex h-9 items-center gap-2 rounded-lg border border-[#DCD8CF] bg-white px-2.5 text-xs font-medium text-[#17191E] hover:bg-[#F7F6F2]"
              >
                <div className="flex h-6 w-6 items-center justify-center rounded-full bg-[#16181D] text-[11px] font-semibold text-white">
                  {user?.name?.slice(0, 1).toUpperCase() ?? 'U'}
                </div>
                <span className="hidden max-w-28 truncate md:inline">
                  {user?.name}
                </span>
                <ChevronDown className="h-3.5 w-3.5 text-[#646973]" />
              </button>

              {profileMenuOpen && (
                <div className="absolute right-0 mt-1.5 w-60 rounded-xl border border-[#E6E4DE] bg-white p-1.5 shadow-lg">
                  <div className="border-b border-[#EFECE6] px-2.5 py-2">
                    <p className="truncate text-xs font-semibold text-[#17191E]">
                      {user?.name}
                    </p>
                    <p className="truncate text-[11px] text-[#646973]">
                      {user?.email}
                    </p>
                  </div>
                  <div className="py-1">
                    <Link
                      to="/settings"
                      onClick={() => setProfileMenuOpen(false)}
                      className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-xs text-[#17191E] hover:bg-[#F7F6F2]"
                    >
                      <Settings className="h-3.5 w-3.5 text-[#646973]" />
                      <span>Account & workspace settings</span>
                    </Link>
                    <button
                      type="button"
                      onClick={() => {
                        setProfileMenuOpen(false);
                        void logout();
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-[#17191E] hover:bg-[#F7F6F2]"
                    >
                      <LogOut className="h-3.5 w-3.5 text-[#646973]" />
                      <span>Sign out</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setProfileMenuOpen(false);
                        void logoutAll();
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-[#DC2626] hover:bg-[#FEF2F2]"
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
            <Card className="mx-auto max-w-xl">
              <CardHeader>
                <CardTitle>Create your first organization workspace</CardTitle>
                <CardDescription>
                  Your account is active, but you do not belong to any
                  organization yet. Create a workspace to manage Google Business
                  Profiles, team members, and subscriptions.
                </CardDescription>
              </CardHeader>
              <CardContent className="flex flex-wrap items-center gap-3">
                <Button onClick={() => setCreateOrgOpen(true)}>
                  <Plus className="h-4 w-4" />
                  Create organization
                </Button>
                <Link to="/settings">
                  <Button variant="outline">Manage user profile</Button>
                </Link>
              </CardContent>
            </Card>
          ) : (
            <Outlet />
          )}
        </main>
      </div>

      <CreateOrganizationModal
        open={createOrgOpen}
        onClose={() => setCreateOrgOpen(false)}
      />
    </div>
  );
}
