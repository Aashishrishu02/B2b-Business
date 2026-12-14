import { AlertCircle, KeyRound, MapPin, MessageSquareText } from 'lucide-react';
import { Link } from 'react-router-dom';
import { ProductPreviewVisual } from './ProductPreviewVisual';

const workflowSteps = [
  {
    step: '01',
    title: 'Connect your Google Account',
    description:
      'Complete OAuth 2.0 consent directly with Google—supporting owner authorization and agency manager access without sharing passwords.',
    icon: KeyRound,
  },
  {
    step: '02',
    title: 'Access authorized business profiles',
    description:
      'Background BullMQ sync retrieves permitted Google Business Profile accounts and locations into your isolated database workspace.',
    icon: MapPin,
  },
  {
    step: '03',
    title: 'Manage available business information and reviews',
    description:
      'Review synced store details, filter feedback, manage client/staff location access, and publish explicit-consent owner replies.',
    icon: MessageSquareText,
  },
];

export function WorkflowAndPreviewSection({
  onRequestGoogleLogin,
}: {
  onRequestGoogleLogin?: () => void;
}) {
  return (
    <>
      {/* How It Works Horizontal Timeline */}
      <section
        id="how-it-works"
        className="border-t border-[#E5E7EB] bg-white py-20 sm:py-24"
      >
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="max-w-2xl">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#F7F8FA] px-3 py-1 text-xs font-semibold text-[#5E6AD2] ring-1 ring-[#E5E7EB]">
              Workflow
            </span>
            <h2 className="mt-4 text-3xl font-bold tracking-tight text-[#17181C] sm:text-4xl">
              How Meridian GBP works
            </h2>
            <p className="mt-3 text-base text-[#4B5563]">
              Three structured steps grounded in official Google APIs and
              audit-logged permissions.
            </p>
          </div>

          <div className="relative mt-12 grid gap-8 lg:grid-cols-3">
            {workflowSteps.map((item) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.step}
                  className="relative flex flex-col rounded-2xl border border-[#E5E7EB] bg-[#FAFBFC] p-6"
                >
                  <div className="flex items-center justify-between">
                    <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[#17181C] font-mono text-xs font-bold text-white">
                      {item.step}
                    </span>
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-white text-[#5E6AD2] ring-1 ring-[#E5E7EB]">
                      <Icon className="h-5 w-5" />
                    </div>
                  </div>
                  <h3 className="mt-5 text-lg font-semibold text-[#17181C]">
                    {item.title}
                  </h3>
                  <p className="mt-2 text-sm leading-relaxed text-[#4B5563]">
                    {item.description}
                  </p>
                </div>
              );
            })}
          </div>

          <div className="mt-8 flex items-start gap-3 rounded-xl border border-[#E5E7EB] bg-[#FAFBFC] px-5 py-4 text-xs text-[#4B5563]">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#5E6AD2]" />
            <p className="leading-relaxed">
              <strong className="text-[#17181C]">
                Permissions &amp; Quota Note:
              </strong>{' '}
              Which profiles and reviews can be retrieved depends on your Google
              account permissions and active Google Business Profile API quota
              approval in Google Cloud Console.
            </p>
          </div>
        </div>
      </section>

      {/* Interactive Product Preview */}
      <section
        id="preview"
        className="border-t border-[#E5E7EB] bg-[#F7F8FA] py-20 sm:py-24"
      >
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="mb-10 flex flex-col justify-between gap-4 md:flex-row md:items-end">
            <div className="max-w-2xl">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1 text-xs font-semibold text-[#5E6AD2] ring-1 ring-[#E5E7EB]">
                Interactive Preview
              </span>
              <h2 className="mt-4 text-3xl font-bold tracking-tight text-[#17181C] sm:text-4xl">
                Explore the live Meridian GBP workspace
              </h2>
              <p className="mt-2 text-sm text-[#4B5563]">
                Switch sample businesses, browse all 16 workspace views, inspect Business Workspace tabs and Unified User Management, or expand fullscreen—strictly read-only using synthetic sample data.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {onRequestGoogleLogin && (
                <button
                  type="button"
                  onClick={onRequestGoogleLogin}
                  className="inline-flex h-9 items-center rounded-lg bg-[#5E6AD2] px-4 text-xs font-semibold text-white hover:bg-[#505BC0] cursor-pointer"
                >
                  Continue with Google
                </button>
              )}
              <Link
                to="/team-login"
                className="inline-flex h-9 items-center rounded-lg border border-[#E5E7EB] bg-white px-4 text-xs font-medium text-[#17181C] hover:bg-[#F0F1F4]"
              >
                Team Login
              </Link>
            </div>
          </div>

          <ProductPreviewVisual onRequestGoogleLogin={onRequestGoogleLogin} />
        </div>
      </section>
    </>
  );
}
