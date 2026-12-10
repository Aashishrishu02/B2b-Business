import { useState } from 'react';
import { ArrowUpRight, Menu, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import { platformApiService } from '../../api/platform.api';
import { useAuth } from '../../contexts/auth-context';
import { usePlatformAuth } from '../../contexts/platform-auth-context';
import { GoogleMark } from '../google/ContinueWithGoogleButton';

const navLinks = [
  { label: 'Home', href: '#home' },
  { label: 'Features', href: '#features' },
  { label: 'Solutions', href: '#solutions' },
  { label: 'FAQ', href: '#faq' },
];

export function MarketingNavbar({
  onOAuthError,
}: {
  onOAuthError?: (message: string) => void;
}) {
  const { user } = useAuth();
  const { admin } = usePlatformAuth();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [startingGoogle, setStartingGoogle] = useState(false);

  const isSignedIn = Boolean(admin || user);

  const handleDirectGoogleLogin = async () => {
    setStartingGoogle(true);
    try {
      const res = await platformApiService.startSuperAdminGoogleLogin('/dashboard');
      window.location.assign(res.authorizationUrl);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Google OAuth login is temporarily unavailable.';
      onOAuthError?.(msg);
      setStartingGoogle(false);
    }
  };

  return (
    <header className="sticky top-0 z-40 border-b border-[#E5E7EB] bg-white/90 backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
        <Link
          to="/"
          className="flex items-center gap-2.5 rounded-md focus:outline-none focus-visible:ring-2 focus-visible:ring-[#5E6AD2]"
        >
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#5E6AD2] text-sm font-bold text-white shadow-xs">
            M
          </span>
          <div className="leading-tight">
            <span className="block text-sm font-bold tracking-tight text-[#17181C]">
              Meridian <span className="text-[#5E6AD2]">GBP</span>
            </span>
            <span className="hidden text-[10px] font-medium text-[#6B7280] sm:block">
              Business Profile Platform
            </span>
          </div>
        </Link>

        <nav
          aria-label="Primary navigation"
          className="hidden items-center gap-1 rounded-full border border-[#E5E7EB] bg-[#F7F8FA] p-1 md:flex"
        >
          {navLinks.map((item) => (
            <a
              key={item.href}
              href={item.href}
              className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium text-[#4B5563] transition-colors hover:bg-white hover:text-[#17181C] hover:shadow-2xs"
            >
              <span>{item.label}</span>
            </a>
          ))}
        </nav>

        <div className="hidden items-center gap-2.5 md:flex">
          <Link
            to="/team-login"
            className="rounded-lg px-3 py-2 text-xs font-medium text-[#6B7280] transition-colors hover:bg-[#F7F8FA] hover:text-[#17181C]"
          >
            Team Sign In
          </Link>
          {isSignedIn ? (
            <Link
              to="/dashboard"
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#5E6AD2] px-4 py-2 text-xs font-semibold text-white shadow-xs transition-all hover:bg-[#505BC0]"
            >
              <span>Open Dashboard</span>
              <ArrowUpRight className="h-3.5 w-3.5" />
            </Link>
          ) : (
            <button
              type="button"
              disabled={startingGoogle}
              onClick={() => void handleDirectGoogleLogin()}
              className="inline-flex items-center gap-2 rounded-lg bg-[#17181C] px-4 py-2 text-xs font-semibold text-white shadow-xs transition-all hover:bg-[#5E6AD2] disabled:opacity-60 cursor-pointer"
            >
              <GoogleMark className="h-3.5 w-3.5" />
              <span>{startingGoogle ? 'Connecting...' : 'Login with Google'}</span>
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={() => setMobileOpen((prev) => !prev)}
          aria-expanded={mobileOpen}
          aria-label={mobileOpen ? 'Close menu' : 'Open menu'}
          className="inline-flex items-center justify-center rounded-lg border border-[#E5E7EB] bg-white p-2 text-[#17181C] transition-colors hover:bg-[#F7F8FA] md:hidden"
        >
          {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
      </div>

      {mobileOpen && (
        <div className="border-t border-[#E5E7EB] bg-white px-4 py-4 shadow-lg md:hidden">
          <nav aria-label="Mobile navigation" className="flex flex-col gap-1">
            {navLinks.map((item) => (
              <a
                key={item.href}
                href={item.href}
                onClick={() => setMobileOpen(false)}
                className="rounded-lg px-3 py-2 text-sm font-medium text-[#4B5563] hover:bg-[#F7F8FA] hover:text-[#17181C]"
              >
                {item.label}
              </a>
            ))}
          </nav>
          <div className="mt-3 flex flex-col gap-2 border-t border-[#ECEEF1] pt-3">
            {isSignedIn ? (
              <Link
                to="/dashboard"
                onClick={() => setMobileOpen(false)}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#5E6AD2] px-4 py-2.5 text-sm font-semibold text-white"
              >
                Open Dashboard
              </Link>
            ) : (
              <button
                type="button"
                disabled={startingGoogle}
                onClick={() => {
                  setMobileOpen(false);
                  void handleDirectGoogleLogin();
                }}
                className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#17181C] px-4 py-2.5 text-sm font-semibold text-white"
              >
                <GoogleMark className="h-4 w-4" />
                <span>{startingGoogle ? 'Connecting...' : 'Login with Google'}</span>
              </button>
            )}
            <Link
              to="/team-login"
              onClick={() => setMobileOpen(false)}
              className="inline-flex items-center justify-center rounded-lg border border-[#E5E7EB] px-4 py-2 text-sm font-medium text-[#4B5563]"
            >
              Team Sign In
            </Link>
          </div>
        </div>
      )}
    </header>
  );
}
