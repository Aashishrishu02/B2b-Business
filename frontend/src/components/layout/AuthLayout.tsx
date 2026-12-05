import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ShieldCheck } from 'lucide-react';

export function AuthLayout({
  title,
  subtitle,
  children,
  isPlatform = false,
}: {
  title: string;
  subtitle: string;
  children: ReactNode;
  isPlatform?: boolean;
}) {
  return (
    <div className="flex min-h-screen flex-col justify-between bg-[#F7F6F2] px-4 py-8 sm:px-6">
      <div className="mx-auto flex w-full max-w-md items-center justify-between">
        <Link to="/login" className="flex items-center gap-2.5">
          <div
            className={
              isPlatform
                ? 'flex h-8 w-8 items-center justify-center rounded-lg bg-[#0F766E] text-white'
                : 'flex h-8 w-8 items-center justify-center rounded-lg bg-[#1D4ED8] text-sm font-semibold text-white'
            }
          >
            {isPlatform ? <ShieldCheck className="h-4 w-4" /> : 'M'}
          </div>
          <span className="text-sm font-semibold tracking-tight text-[#17191E]">
            {isPlatform ? 'Meridian Platform Console' : 'Meridian GBP'}
          </span>
        </Link>

        {isPlatform ? (
          <Link
            to="/login"
            className="text-xs font-medium text-[#646973] hover:text-[#17191E]"
          >
            Customer login
          </Link>
        ) : (
          <Link
            to="/platform-admin/login"
            className="text-xs font-medium text-[#646973] hover:text-[#17191E]"
          >
            Platform admin
          </Link>
        )}
      </div>

      <div className="mx-auto my-8 w-full max-w-md">
        <div className="rounded-xl border border-[#E6E4DE] bg-white p-6 shadow-xs sm:p-8">
          <div className="mb-6">
            <h1 className="text-xl font-semibold tracking-tight text-[#17191E]">
              {title}
            </h1>
            <p className="mt-1 text-xs leading-relaxed text-[#646973]">
              {subtitle}
            </p>
          </div>
          {children}
        </div>
      </div>

      <p className="text-center text-[11px] text-[#8B919D]">
        Multi-tenant Google Business Profile Management Platform
      </p>
    </div>
  );
}
