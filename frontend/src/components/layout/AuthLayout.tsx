import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, Lock, ShieldCheck } from 'lucide-react';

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
    <div className="flex min-h-screen flex-col justify-between bg-[#F7F8FA] px-4 py-6 sm:px-6 lg:px-8">
      <div className="mx-auto flex w-full max-w-5xl items-center justify-between">
        <Link to="/" className="flex items-center gap-2.5">
          <div className="flex h-7 w-7 items-center justify-center rounded-[7px] bg-[#5E6AD2] text-xs font-semibold text-white shadow-[0_1px_2px_rgba(94,106,210,0.28)]">
            {isPlatform ? <ShieldCheck className="h-4 w-4" /> : 'M'}
          </div>
          <span className="text-[13px] font-semibold tracking-[-0.01em] text-[#17181C]">
            {isPlatform ? 'Meridian Platform Console' : 'Meridian GBP'}
          </span>
        </Link>

        {isPlatform ? (
          <Link
            to="/team-login"
            className="text-xs font-medium text-[#6B7280] transition-colors hover:text-[#17181C]"
          >
            Team Sign In
          </Link>
        ) : (
          <Link
            to="/"
            className="text-xs font-medium text-[#6B7280] transition-colors hover:text-[#17181C]"
          >
            Super Admin Google Login
          </Link>
        )}
      </div>

      <div className="mx-auto my-8 grid w-full max-w-5xl gap-8 lg:grid-cols-12 lg:items-center">
        <div className="hidden space-y-5 lg:col-span-5 lg:block">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#D4D8FA] bg-[#EEF0FF] px-2.5 py-1 text-[11px] font-medium text-[#3E48A8]">
            <Lock className="h-3 w-3 text-[#5E6AD2]" />
            <span>{isPlatform ? 'Operator Console' : 'Multi-Tenant Workspace'}</span>
          </span>
          <h2 className="text-2xl font-semibold leading-snug tracking-[-0.02em] text-[#17181C]">
            {isPlatform
              ? 'Centralized governance for client businesses, permissions, and billing.'
              : 'Manage Google Business Profiles, locations, and customer reviews with clarity.'}
          </h2>
          <p className="text-[13px] leading-relaxed text-[#6B7280]">
            {isPlatform
              ? 'Strictly isolated platform authentication with audit logging, business switching, and module-level access control.'
              : 'Encrypted OAuth 2.0 credentials, organization-level isolation, and Gemini-assisted reply workflows.'}
          </p>
          <ul className="space-y-2.5 pt-2 text-xs text-[#4B5563]">
            <li className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-[#5E6AD2]" />
              <span>Multi-organization and location-scoped RBAC</span>
            </li>
            <li className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-[#5E6AD2]" />
              <span>Zero plaintext tokens or unverified auto-publishing</span>
            </li>
            <li className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-[#5E6AD2]" />
              <span>Real-time sync jobs &amp; Razorpay subscription metering</span>
            </li>
          </ul>
        </div>

        <div className="mx-auto w-full max-w-md lg:col-span-7 lg:max-w-[440px]">
          <div className="rounded-[12px] border border-[#E5E7EB] bg-white p-6 shadow-[0_8px_24px_rgba(23,24,28,0.05)] sm:p-8">
            <div className="mb-6">
              <h1 className="text-lg font-semibold tracking-[-0.02em] text-[#17181C]">
                {title}
              </h1>
              <p className="mt-1 text-xs leading-relaxed text-[#6B7280]">
                {subtitle}
              </p>
            </div>
            {children}
          </div>
        </div>
      </div>

      <p className="text-center text-[11px] text-[#9CA3AF]">
        Multi-tenant Google Business Profile Management Platform
      </p>
    </div>
  );
}
