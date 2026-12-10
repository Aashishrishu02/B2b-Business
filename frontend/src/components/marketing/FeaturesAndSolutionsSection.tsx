import {
  BarChart3,
  Bot,
  Briefcase,
  Building2,
  Check,
  CheckCircle2,
  Link2,
  MapPin,
  MessageSquareText,
  RefreshCw,
  Reply,
  Sparkles,
} from 'lucide-react';

interface FeatureItem {
  title: string;
  description: string;
  detail: string;
  icon: typeof Link2;
  featured?: boolean;
}

const implementedFeatures: FeatureItem[] = [
  {
    title: 'Google Business Profile Connection',
    description:
      'Authorize Google accounts via OAuth 2.0 consent with AES-256-GCM encrypted token storage, multi-identity support, and instant revocation.',
    detail: 'Supports direct Owner OAuth and Agency Manager consent models.',
    icon: Link2,
    featured: true,
  },
  {
    title: 'Background Synchronization Pipeline',
    description:
      'Redis + BullMQ background workers orchestrate account, location, review, media, post, and performance sync jobs reliably.',
    detail: 'Active-job deduplication, Retry-After backoff, and stale job recovery.',
    icon: RefreshCw,
    featured: true,
  },
  {
    title: 'Business Location Management',
    description:
      'Sync authorized GBP accounts, storefront hours, categories, attributes, media, posts, and team assignments.',
    detail: 'Filter by search, Google account, or assigned client.',
    icon: MapPin,
  },
  {
    title: 'Customer Review Management',
    description:
      'Query synced customer reviews in PostgreSQL with star-rating filters, search, and unanswered review queues.',
    detail: 'Tracks status transitions from NEW through PUBLISHED.',
    icon: MessageSquareText,
  },
  {
    title: 'Review Reply Management',
    description:
      'Publish human-written owner replies directly to Google Business Profiles with explicit publisher consent.',
    detail: 'Records immutable ReviewAudit entries on every reply.',
    icon: Reply,
  },
  {
    title: 'Dashboard & Analytics',
    description:
      'Inspect real PostgreSQL rating distributions, synced daily GBP performance totals, and plan usage limits.',
    detail: 'Zero mock charts—renders directly from workspace records.',
    icon: BarChart3,
  },
];

export function FeaturesAndSolutionsSection() {
  return (
    <>
      {/* Features Bento Grid */}
      <section
        id="features"
        className="border-t border-[#E5E7EB] bg-white py-20 sm:py-24"
      >
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col justify-between gap-4 md:flex-row md:items-end">
            <div className="max-w-2xl">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#ECFDF5] px-3 py-1 text-xs font-semibold text-[#047857] ring-1 ring-[#A7F3D0]">
                Core Platform Features
              </span>
              <h2 className="mt-4 text-3xl font-bold tracking-tight text-[#17181C] sm:text-4xl">
                Every verified capability in one workspace
              </h2>
            </div>
            <p className="max-w-md text-sm leading-relaxed text-[#6B7280]">
              Live Google API retrieval depends on authorized account
              permissions and Google Cloud GBP API quota approval.
            </p>
          </div>

          <div className="mt-12 grid gap-5 md:grid-cols-2 lg:grid-cols-12">
            {implementedFeatures.map((feature) => {
              const Icon = feature.icon;
              return (
                <article
                  key={feature.title}
                  className={`flex flex-col justify-between rounded-2xl border border-[#E5E7EB] bg-[#FAFBFC] p-6 transition-all hover:-translate-y-0.5 hover:border-[#CFCAC0] hover:bg-white hover:shadow-md ${
                    feature.featured ? 'lg:col-span-6' : 'lg:col-span-3'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#5E6AD2]/10 text-[#5E6AD2]">
                        <Icon className="h-5 w-5" />
                      </div>
                      <span className="inline-flex items-center gap-1 rounded-full bg-[#ECFDF5] px-2.5 py-0.5 text-[11px] font-semibold text-[#047857] ring-1 ring-[#A7F3D0]">
                        <CheckCircle2 className="h-3 w-3" />
                        Implemented
                      </span>
                    </div>

                    <h3 className="mt-4 text-lg font-semibold text-[#17181C]">
                      {feature.title}
                    </h3>
                    <p className="mt-2 text-sm leading-relaxed text-[#4B5563]">
                      {feature.description}
                    </p>
                  </div>

                  <p className="mt-5 border-t border-[#E5E7EB] pt-3 text-xs font-medium text-[#6B7280]">
                    {feature.detail}
                  </p>
                </article>
              );
            })}
          </div>

          {/* AI-Powered Management (Explicit Coming Soon Split Strip) */}
          <div
            id="ai-management"
            className="mt-10 flex flex-col justify-between gap-6 rounded-2xl border border-[#FDE68A] bg-[#FFFBEB]/70 p-6 sm:p-8 lg:flex-row lg:items-center"
          >
            <div className="max-w-2xl">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1 text-xs font-semibold text-[#B45309] ring-1 ring-[#FDE68A]">
                  <Sparkles className="h-3.5 w-3.5" />
                  Coming Soon
                </span>
                <span className="text-xs font-semibold text-[#92400E]">
                  AI-Powered Review Assistant
                </span>
              </div>
              <h3 className="mt-3 text-xl font-bold text-[#17181C] sm:text-2xl">
                AI Reply Drafting &amp; Approval Automation
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-[#4B5563]">
                The Google Gemini SDK and draft-approval UI shell are staged,
                while automated AI draft generation endpoints are intentionally
                disabled pending full approval and policy integration. Today,
                teams publish human-written replies with explicit consent.
              </p>
            </div>

            <div className="flex shrink-0 items-center gap-3 rounded-xl border border-[#FDE68A] bg-white px-5 py-4 shadow-2xs">
              <Bot className="h-7 w-7 text-[#B45309]" />
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-[#B45309]">
                  Coming Soon
                </p>
                <p className="text-xs text-[#6B7280]">
                  Human replies active · AI disabled
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Solutions Comparison Matrix */}
      <section
        id="solutions"
        className="border-t border-[#E5E7EB] bg-[#F7F8FA] py-20 sm:py-24"
      >
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="mx-auto max-w-2xl text-center">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1 text-xs font-semibold text-[#5E6AD2] ring-1 ring-[#E5E7EB]">
              Multi-Tenant Workspace Solutions
            </span>
            <h2 className="mt-4 text-3xl font-bold tracking-tight text-[#17181C] sm:text-4xl">
              Built for business owners and agencies
            </h2>
            <p className="mt-3 text-base text-[#4B5563]">
              Operate as a single self-service brand or manage multiple client
              businesses under clean workspace boundaries.
            </p>
          </div>

          <div className="mt-12 grid gap-6 lg:grid-cols-2">
            {/* Business Owners Card */}
            <div className="flex flex-col justify-between rounded-2xl border border-[#E5E7EB] bg-white p-7 shadow-xs">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#17181C] text-white">
                      <Building2 className="h-5 w-5" />
                    </div>
                    <div>
                      <h3 className="text-lg font-bold text-[#17181C]">
                        Self-Service Business
                      </h3>
                      <p className="text-xs font-medium text-[#6B7280]">
                        Workspace Type: BUSINESS
                      </p>
                    </div>
                  </div>
                  <span className="rounded-full bg-[#ECFDF5] px-2.5 py-0.5 text-[11px] font-semibold text-[#047857] ring-1 ring-[#A7F3D0]">
                    Implemented
                  </span>
                </div>

                <ul className="mt-6 space-y-3 text-sm text-[#4B5563]">
                  {[
                    'Connect multiple authorized Google identities via OAuth 2.0',
                    'Manage locations, store hours, media, posts, and reviews',
                    'Invite internal team members (OWNER, ADMIN, MANAGER, STAFF, VIEWER)',
                    'Assign specific locations cleanly to staff members',
                    'Monitor metered workspace quotas and 30-day cache retention',
                  ].map((item) => (
                    <li key={item} className="flex items-start gap-2.5">
                      <Check className="mt-0.5 h-4 w-4 shrink-0 text-[#5E6AD2]" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            {/* Agency Management Card */}
            <div className="flex flex-col justify-between rounded-2xl border border-[#5E6AD2]/35 bg-white p-7 shadow-xs">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#5E6AD2] text-white">
                      <Briefcase className="h-5 w-5" />
                    </div>
                    <div>
                      <h3 className="text-lg font-bold text-[#17181C]">
                        Agency Workspace
                      </h3>
                      <p className="text-xs font-medium text-[#6B7280]">
                        Workspace Type: AGENCY
                      </p>
                    </div>
                  </div>
                  <span className="rounded-full bg-[#ECFDF5] px-2.5 py-0.5 text-[11px] font-semibold text-[#047857] ring-1 ring-[#A7F3D0]">
                    Implemented
                  </span>
                </div>

                <ul className="mt-6 space-y-3 text-sm text-[#4B5563]">
                  {[
                    'Dedicated AgencyClient records and single-use client invitations',
                    'Client-specific permissions (view, sync, draft, publish, OAuth)',
                    'Supports both Business Owner OAuth and Agency Manager Access',
                    'Team & client location isolation enforced in every backend query',
                    '7-business-day offboarding SLA with token revocation & content purge',
                  ].map((item) => (
                    <li key={item} className="flex items-start gap-2.5">
                      <Check className="mt-0.5 h-4 w-4 shrink-0 text-[#5E6AD2]" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="mt-6 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-4 py-3 text-xs text-[#92400E]">
                <span className="font-bold uppercase tracking-wide">
                  Coming Soon:
                </span>{' '}
                Automated multi-project Cloud credential routing awaits Google
                third-party policy confirmation (no proxy bypasses or forced
                end-client Cloud projects).
              </div>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
