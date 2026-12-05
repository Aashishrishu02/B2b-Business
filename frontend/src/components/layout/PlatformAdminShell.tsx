import { useState } from 'react';
import {
  ArrowLeft,
  Building2,
  ChevronRight,
  Layers,
  LayoutDashboard,
  LogOut,
  Menu,
  ReceiptText,
  ShieldCheck,
  X,
} from 'lucide-react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { usePlatformAuth } from '../../contexts/platform-auth-context';
import { cn } from '../../lib/cn';
import { Badge } from '../ui/Badge';

const platformNav = [
  {
    to: '/platform-admin/dashboard',
    label: 'Dashboard',
    icon: LayoutDashboard,
  },
  {
    to: '/platform-admin/organizations',
    label: 'Organizations',
    icon: Building2,
  },
  { to: '/platform-admin/plans', label: 'Plans', icon: Layers },
  {
    to: '/platform-admin/subscriptions',
    label: 'Subscriptions',
    icon: ReceiptText,
  },
];

export function PlatformAdminShell() {
  const { admin, logout } = usePlatformAuth();
  const location = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);

  const currentNav = platformNav.find((n) =>
    location.pathname.startsWith(n.to),
  );

  const sidebar = (
    <div className="flex h-full flex-col bg-[#16181D] text-[#F4F3EF]">
      <div className="flex h-16 items-center justify-between border-b border-[#252831] px-4">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#0F766E] text-white">
            <ShieldCheck className="h-4 w-4" />
          </div>
          <div>
            <p className="text-sm font-semibold text-white">Platform Admin</p>
            <p className="text-[11px] text-[#8B919D]">SaaS Control Plane</p>
          </div>
        </div>
        <button
          type="button"
          className="rounded-md p-1 text-[#8B919D] hover:bg-[#252831] hover:text-white lg:hidden"
          onClick={() => setMobileOpen(false)}
          aria-label="Close platform menu"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <nav className="flex-1 space-y-1 px-3 py-5">
        {platformNav.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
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
      </nav>

      <div className="border-t border-[#252831] p-3">
        <Link
          to="/login"
          className="flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium text-[#8B919D] hover:bg-[#21242C] hover:text-white"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>Customer Portal</span>
        </Link>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-[#F7F6F2]">
      <aside className="hidden w-64 shrink-0 lg:block">{sidebar}</aside>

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
          <div className="relative z-10 w-64 max-w-[80vw]">{sidebar}</div>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-4 border-b border-[#E6E4DE] bg-white px-4 sm:px-6">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open platform menu"
              className="rounded-lg border border-[#E6E4DE] p-2 text-[#4B5563] hover:bg-[#F7F6F2] lg:hidden"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="flex items-center gap-1.5 text-xs">
              <span className="font-medium text-[#646973]">Platform</span>
              <ChevronRight className="h-3.5 w-3.5 text-[#9CA3AF]" />
              <span className="font-semibold text-[#17191E]">
                {currentNav?.label ?? 'Console'}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <div className="hidden text-right sm:block">
              <p className="text-xs font-semibold text-[#17191E]">
                {admin?.name}
              </p>
              <p className="text-[11px] text-[#646973]">{admin?.email}</p>
            </div>
            {admin && <Badge tone="charcoal">{admin.role}</Badge>}
            <button
              type="button"
              onClick={() => void logout()}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#DCD8CF] px-2.5 text-xs font-medium text-[#17191E] hover:bg-[#F7F6F2]"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Sign out</span>
            </button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
