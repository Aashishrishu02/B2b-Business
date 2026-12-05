import { useState } from 'react';
import { ArrowUpRight, Menu, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../contexts/auth-context';

const navLinks = [
  { label: 'Home', href: '#home' },
  { label: 'Features', href: '#features' },
  { label: 'Solutions', href: '#solutions' },
  { label: 'Pricing', href: '#pricing', badge: 'Soon' },
  { label: 'About', href: '#about' },
];

export function MarketingNavbar() {
  const { user } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <header className="sticky top-0 z-40 border-b border-[#E6E4DE] bg-white/90 backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
        <Link
          to="/"
          className="flex items-center gap-2.5 rounded-md focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0F766E]"
        >
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#0F766E] text-sm font-bold text-white shadow-xs">
            M
          </span>
          <div className="leading-tight">
            <span className="block text-sm font-bold tracking-tight text-[#16181D]">
              Meridian <span className="text-[#0F766E]">GBP</span>
            </span>
            <span className="hidden text-[10px] font-medium text-[#646973] sm:block">
              Business Profile SaaS
            </span>
          </div>
        </Link>

        <nav
          aria-label="Primary navigation"
          className="hidden items-center gap-1 rounded-full border border-[#E6E4DE] bg-[#F7F6F2] p-1 md:flex"
        >
          {navLinks.map((item) => (
            <a
              key={item.href}
              href={item.href}
              className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium text-[#4B5563] transition-colors hover:bg-white hover:text-[#16181D] hover:shadow-2xs"
            >
              <span>{item.label}</span>
              {item.badge && (
                <span className="rounded-full bg-[#FFFBEB] px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-[#B45309] ring-1 ring-[#FDE68A]">
                  {item.badge}
                </span>
              )}
            </a>
          ))}
        </nav>

        <div className="hidden items-center gap-2.5 md:flex">
          {user && (
            <Link
              to="/dashboard"
              className="rounded-lg border border-[#D8D5CD] bg-[#FAF9F6] px-3.5 py-2 text-xs font-semibold text-[#16181D] transition-colors hover:bg-[#EFECE6]"
            >
              Dashboard
            </Link>
          )}
          <Link
            to="/login"
            className="rounded-lg px-3.5 py-2 text-sm font-medium text-[#4B5563] transition-colors hover:bg-[#F7F6F2] hover:text-[#16181D]"
          >
            Login
          </Link>
          <Link
            to="/register"
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#16181D] px-4 py-2 text-sm font-semibold text-white shadow-xs transition-all hover:bg-[#0F766E]"
          >
            <span>Get Started</span>
            <ArrowUpRight className="h-4 w-4" />
          </Link>
        </div>

        <button
          type="button"
          onClick={() => setMobileOpen((prev) => !prev)}
          aria-expanded={mobileOpen}
          aria-label={mobileOpen ? 'Close menu' : 'Open menu'}
          className="inline-flex items-center justify-center rounded-lg border border-[#E6E4DE] bg-white p-2 text-[#16181D] transition-colors hover:bg-[#F7F6F2] md:hidden"
        >
          {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
      </div>

      {mobileOpen && (
        <div className="border-t border-[#E6E4DE] bg-white px-4 py-4 shadow-lg md:hidden">
          <nav aria-label="Mobile navigation" className="flex flex-col gap-1">
            {navLinks.map((item) => (
              <a
                key={item.href}
                href={item.href}
                onClick={() => setMobileOpen(false)}
                className="flex items-center justify-between rounded-lg px-3 py-2.5 text-sm font-medium text-[#16181D] hover:bg-[#F7F6F2]"
              >
                <span>{item.label}</span>
                {item.badge && (
                  <span className="rounded-full bg-[#FFFBEB] px-2 py-0.5 text-[10px] font-semibold uppercase text-[#B45309] ring-1 ring-[#FDE68A]">
                    {item.badge}
                  </span>
                )}
              </a>
            ))}
          </nav>

          <div className="mt-4 flex flex-col gap-2 border-t border-[#E6E4DE] pt-4">
            {user && (
              <Link
                to="/dashboard"
                onClick={() => setMobileOpen(false)}
                className="flex items-center justify-center rounded-lg border border-[#D8D5CD] bg-[#FAF9F6] px-4 py-2.5 text-sm font-semibold text-[#16181D]"
              >
                Open Dashboard
              </Link>
            )}
            <Link
              to="/login"
              onClick={() => setMobileOpen(false)}
              className="flex items-center justify-center rounded-lg border border-[#E6E4DE] px-4 py-2.5 text-sm font-medium text-[#16181D] hover:bg-[#F7F6F2]"
            >
              Login
            </Link>
            <Link
              to="/register"
              onClick={() => setMobileOpen(false)}
              className="flex items-center justify-center gap-1.5 rounded-lg bg-[#16181D] px-4 py-2.5 text-sm font-semibold text-white"
            >
              <span>Get Started</span>
              <ArrowUpRight className="h-4 w-4" />
            </Link>
          </div>
        </div>
      )}
    </header>
  );
}
