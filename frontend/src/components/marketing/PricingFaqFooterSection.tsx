import { useState } from 'react';
import { ArrowUpRight, ChevronDown, CreditCard, ShieldCheck } from 'lucide-react';
import { Link } from 'react-router-dom';

const faqs = [
  {
    question: 'How does Google Business Profile authorization work?',
    answer:
      'Meridian GBP uses standard Google OAuth 2.0 consent (business.manage scope) with HMAC-signed single-use state tokens and AES-256-GCM encryption at rest. Users never share Google passwords, and both Business Owner OAuth and Agency Manager Access workflows are supported.',
  },
  {
    question: 'Why does account sync require Google API quota approval?',
    answer:
      'New Google Cloud projects default to 0 requests per minute on Google Business Profile APIs until Google approves GBP API access. When quota is 0, our sync processor fails immediately with an actionable message instead of retrying endlessly; once approved, background BullMQ jobs sync your authorized profiles.',
  },
  {
    question: 'Can both single businesses and agencies use the platform?',
    answer:
      'Yes. Workspaces support BUSINESS (self-service business owners) and AGENCY (multi-client management) modes with OWNER, ADMIN, MANAGER, STAFF, and VIEWER roles, client invitations, and location-level access controls.',
  },
  {
    question: 'Is AI-generated review reply drafting enabled yet?',
    answer:
      'No—AI reply drafting is marked Coming Soon while Gemini integration and approval pipelines are finalized. Human-written replies with explicit user consent attribution are operational today.',
  },
  {
    question: 'How are Google API 30-day retention and client offboarding handled?',
    answer:
      'Synced Google Business Profile content records a 30-calendar-day retention window with audit summary and purge endpoints. Client disconnection revokes OAuth tokens, deactivates client memberships/location assignments, and scrubs cached Google API data cleanly.',
  },
];

export function PricingFaqFooterSection() {
  const [openIndex, setOpenIndex] = useState<number | null>(0);

  return (
    <>
      {/* Pricing Coming Soon */}
      <section
        id="pricing"
        className="border-t border-[#E6E4DE] bg-white py-20 sm:py-24"
      >
        <div className="mx-auto max-w-4xl px-4 text-center sm:px-6 lg:px-8">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[#FFFBEB] px-3 py-1 text-xs font-semibold text-[#B45309] ring-1 ring-[#FDE68A]">
            <CreditCard className="h-3.5 w-3.5" />
            Coming Soon
          </span>
          <h2 className="mt-4 text-3xl font-bold tracking-tight text-[#16181D] sm:text-4xl">
            Pricing Coming Soon
          </h2>
          <p className="mx-auto mt-3 max-w-2xl text-base leading-relaxed text-[#4B5563]">
            Self-serve checkout and public pricing tiers are not yet available.
            Workspace plan entitlements and metered quotas are currently
            provisioned via Platform Administration while payment integration is
            pending.
          </p>

          <div className="mt-8 rounded-2xl border border-[#E6E4DE] bg-[#FAF9F6] p-6 sm:p-8">
            <p className="text-sm font-medium text-[#16181D]">
              Create a workspace today to configure your organization, test
              OAuth readiness, and manage team or client roles.
            </p>
            <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
              <Link
                to="/register"
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F766E] px-5 py-2.5 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-[#115E59]"
              >
                <span>Get Started</span>
                <ArrowUpRight className="h-4 w-4" />
              </Link>
              <Link
                to="/login"
                className="inline-flex items-center rounded-lg border border-[#D8D5CD] bg-white px-5 py-2.5 text-sm font-medium text-[#16181D] transition-colors hover:bg-[#F7F6F2]"
              >
                Sign In to Workspace
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* Two-Column Split FAQ */}
      <section
        id="faq"
        className="border-t border-[#E6E4DE] bg-[#F7F6F2] py-20 sm:py-24"
      >
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="grid gap-10 lg:grid-cols-12">
            <div className="lg:col-span-4">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1 text-xs font-semibold text-[#0F766E] ring-1 ring-[#E6E4DE]">
                FAQ
              </span>
              <h2 className="mt-4 text-3xl font-bold tracking-tight text-[#16181D]">
                Clear answers, zero guesswork
              </h2>
              <p className="mt-3 text-sm leading-relaxed text-[#646973]">
                Verified details on OAuth security, Google API approval
                behavior, workspace types, and data retention policies.
              </p>
            </div>

            <div className="space-y-3 lg:col-span-8">
              {faqs.map((item, idx) => {
                const isOpen = openIndex === idx;
                return (
                  <div
                    key={item.question}
                    className="overflow-hidden rounded-xl border border-[#E6E4DE] bg-white shadow-2xs"
                  >
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      onClick={() => setOpenIndex(isOpen ? null : idx)}
                      className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left text-sm font-semibold text-[#16181D] transition-colors hover:bg-[#FAF9F6]"
                    >
                      <span>{item.question}</span>
                      <ChevronDown
                        className={`h-4 w-4 shrink-0 text-[#0F766E] transition-transform ${
                          isOpen ? 'rotate-180' : ''
                        }`}
                      />
                    </button>
                    {isOpen && (
                      <div className="border-t border-[#EFECE6] px-5 py-4 text-sm leading-relaxed text-[#4B5563]">
                        {item.answer}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* Final Contrast Conversion Banner */}
      <section
        id="about"
        className="border-t border-[#E6E4DE] bg-white py-20 sm:py-24"
      >
        <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
          <div className="rounded-3xl bg-[#16181D] p-8 text-white shadow-xl sm:p-12">
            <div className="grid gap-8 lg:grid-cols-12 lg:items-center">
              <div className="lg:col-span-8">
                <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#34D399]">
                  <ShieldCheck className="h-4 w-4" />
                  <span>About Meridian GBP</span>
                </div>
                <h2 className="mt-3 text-3xl font-bold tracking-tight text-white sm:text-4xl">
                  Ready to manage your Google Business Profiles from one place?
                </h2>
                <p className="mt-3 max-w-2xl text-sm leading-relaxed text-[#B5BAC4] sm:text-base">
                  Built on NestJS, PostgreSQL, Redis, and BullMQ with strict
                  organization boundaries, encrypted OAuth credentials, and
                  transparent Google API compliance controls.
                </p>
              </div>

              <div className="flex flex-col gap-3 sm:flex-row lg:col-span-4 lg:flex-col">
                <Link
                  to="/register"
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#0F766E] px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#0D9488]"
                >
                  <span>Get Started</span>
                  <ArrowUpRight className="h-4 w-4" />
                </Link>
                <Link
                  to="/login"
                  className="inline-flex items-center justify-center rounded-lg border border-[#323642] bg-[#21242C] px-5 py-3 text-sm font-medium text-white transition-colors hover:bg-[#2A2E38]"
                >
                  Login to Existing Account
                </Link>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="border-t border-[#E6E4DE] bg-[#F7F6F2] py-10">
        <div className="mx-auto flex max-w-7xl flex-col justify-between gap-6 px-4 sm:flex-row sm:items-center sm:px-6 lg:px-8">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#0F766E] text-xs font-bold text-white">
              M
            </span>
            <div>
              <p className="text-sm font-bold text-[#16181D]">
                Meridian <span className="text-[#0F766E]">GBP</span>
              </p>
              <p className="text-xs text-[#646973]">
                Multi-Tenant Google Business Profile SaaS
              </p>
            </div>
          </div>

          <nav
            aria-label="Footer navigation"
            className="flex flex-wrap items-center gap-5 text-xs font-medium text-[#4B5563]"
          >
            <a href="#home" className="hover:text-[#16181D]">
              Home
            </a>
            <a href="#features" className="hover:text-[#16181D]">
              Features
            </a>
            <a href="#solutions" className="hover:text-[#16181D]">
              Solutions
            </a>
            <a href="#pricing" className="hover:text-[#16181D]">
              Pricing (Coming Soon)
            </a>
            <a href="#faq" className="hover:text-[#16181D]">
              FAQ
            </a>
            <Link to="/login" className="hover:text-[#0F766E]">
              Login
            </Link>
            <Link
              to="/register"
              className="font-semibold text-[#0F766E] hover:underline"
            >
              Get Started
            </Link>
            <Link to="/platform-admin/login" className="hover:text-[#16181D]">
              Platform Admin
            </Link>
          </nav>
        </div>
      </footer>
    </>
  );
}
