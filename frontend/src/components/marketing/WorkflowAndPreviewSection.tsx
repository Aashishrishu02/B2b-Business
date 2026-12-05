import { AlertCircle, KeyRound, MapPin, MessageSquareText } from 'lucide-react';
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

export function WorkflowAndPreviewSection() {
  return (
    <>
      {/* How It Works Horizontal Timeline */}
      <section
        id="how-it-works"
        className="border-t border-[#E6E4DE] bg-white py-20 sm:py-24"
      >
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="max-w-2xl">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#F7F6F2] px-3 py-1 text-xs font-semibold text-[#0F766E] ring-1 ring-[#E6E4DE]">
              Workflow
            </span>
            <h2 className="mt-4 text-3xl font-bold tracking-tight text-[#16181D] sm:text-4xl">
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
                  className="relative flex flex-col rounded-2xl border border-[#E6E4DE] bg-[#FAF9F6] p-6"
                >
                  <div className="flex items-center justify-between">
                    <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[#16181D] font-mono text-xs font-bold text-white">
                      {item.step}
                    </span>
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-white text-[#0F766E] ring-1 ring-[#E6E4DE]">
                      <Icon className="h-5 w-5" />
                    </div>
                  </div>
                  <h3 className="mt-5 text-lg font-semibold text-[#16181D]">
                    {item.title}
                  </h3>
                  <p className="mt-2 text-sm leading-relaxed text-[#4B5563]">
                    {item.description}
                  </p>
                </div>
              );
            })}
          </div>

          <div className="mt-8 flex items-start gap-3 rounded-xl border border-[#E6E4DE] bg-[#FAF9F6] px-5 py-4 text-xs text-[#4B5563]">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#0F766E]" />
            <p className="leading-relaxed">
              <strong className="text-[#16181D]">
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
        className="border-t border-[#E6E4DE] bg-[#F7F6F2] py-20 sm:py-24"
      >
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="mb-10 flex flex-col justify-between gap-4 md:flex-row md:items-end">
            <div className="max-w-2xl">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1 text-xs font-semibold text-[#0F766E] ring-1 ring-[#E6E4DE]">
                Interactive Product Preview
              </span>
              <h2 className="mt-4 text-3xl font-bold tracking-tight text-[#16181D] sm:text-4xl">
                Explore the actual application architecture
              </h2>
            </div>
            <p className="max-w-md text-xs leading-relaxed text-[#646973]">
              Preview live route modules matching the authenticated dashboard
              shell—built strictly without fake metrics or placeholder reviews.
            </p>
          </div>

          <ProductPreviewVisual />
        </div>
      </section>
    </>
  );
}
