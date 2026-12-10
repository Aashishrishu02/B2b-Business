import { useState } from 'react';
import { ChevronDown, ShieldCheck } from 'lucide-react';
import { Link } from 'react-router-dom';
import { platformApiService } from '../../api/platform.api';
import { GoogleMark } from '../google/ContinueWithGoogleButton';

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
  const [startingGoogle, setStartingGoogle] = useState(false);

  const handleGoogleLogin = async () => {
    setStartingGoogle(true);
    try {
      const res = await platformApiService.startSuperAdminGoogleLogin('/dashboard');
      window.location.assign(res.authorizationUrl);
    } catch {
      setStartingGoogle(false);
    }
  };

  return (
    <>
      {/* Two-Column Split FAQ */}
      <section
        id="faq"
        className="border-t border-[#E5E7EB] bg-[#F7F8FA] py-20 sm:py-24"
      >
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="grid gap-10 lg:grid-cols-12">
            <div className="lg:col-span-4">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1 text-xs font-semibold text-[#5E6AD2] ring-1 ring-[#E5E7EB]">
                FAQ
              </span>
              <h2 className="mt-4 text-3xl font-bold tracking-tight text-[#17181C]">
                Clear answers, zero guesswork
              </h2>
              <p className="mt-3 text-sm leading-relaxed text-[#6B7280]">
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
                    className="overflow-hidden rounded-xl border border-[#E5E7EB] bg-white shadow-2xs"
                  >
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      onClick={() => setOpenIndex(isOpen ? null : idx)}
                      className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left text-sm font-semibold text-[#17181C] transition-colors hover:bg-[#FAFBFC]"
                    >
                      <span>{item.question}</span>
                      <ChevronDown
                        className={`h-4 w-4 shrink-0 text-[#5E6AD2] transition-transform ${
                          isOpen ? 'rotate-180' : ''
                        }`}
                      />
                    </button>
                    {isOpen && (
                      <div className="border-t border-[#ECEEF1] px-5 py-4 text-sm leading-relaxed text-[#4B5563]">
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
        className="border-t border-[#E5E7EB] bg-white py-20 sm:py-24"
      >
        <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
          <div className="rounded-3xl bg-[#17181C] p-8 text-white shadow-xl sm:p-12">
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
                <button
                  type="button"
                  disabled={startingGoogle}
                  onClick={() => void handleGoogleLogin()}
                  className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#5E6AD2] px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#505BC0] cursor-pointer"
                >
                  <GoogleMark className="h-4 w-4" />
                  <span>{startingGoogle ? 'Connecting...' : 'Continue with Google'}</span>
                </button>
                <Link
                  to="/team-login"
                  className="inline-flex items-center justify-center rounded-lg border border-[#323642] bg-[#21242C] px-5 py-3 text-sm font-medium text-white transition-colors hover:bg-[#2A2E38]"
                >
                  Team Sign In
                </Link>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="border-t border-[#E5E7EB] bg-[#F7F8FA] py-10">
        <div className="mx-auto flex max-w-7xl flex-col justify-between gap-6 px-4 sm:flex-row sm:items-center sm:px-6 lg:px-8">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#5E6AD2] text-xs font-bold text-white">
              M
            </span>
            <div>
              <p className="text-sm font-bold text-[#17181C]">
                Meridian <span className="text-[#5E6AD2]">GBP</span>
              </p>
              <p className="text-xs text-[#6B7280]">
                Internal Google Business Profile Management Platform
              </p>
            </div>
          </div>

          <nav
            aria-label="Footer navigation"
            className="flex flex-wrap items-center gap-5 text-xs font-medium text-[#4B5563]"
          >
            <a href="#home" className="hover:text-[#17181C]">
              Home
            </a>
            <a href="#features" className="hover:text-[#17181C]">
              Features
            </a>
            <a href="#solutions" className="hover:text-[#17181C]">
              Solutions
            </a>
            <a href="#faq" className="hover:text-[#17181C]">
              FAQ
            </a>
            <Link to="/team-login" className="font-semibold text-[#5E6AD2] hover:underline">
              Team Sign In
            </Link>
          </nav>
        </div>
      </footer>
    </>
  );
}
