import { useEffect } from 'react';
import { ArrowUpRight, CheckCircle2, Lock, ShieldCheck } from 'lucide-react';
import { Link } from 'react-router-dom';
import { FeaturesAndSolutionsSection } from '../../components/marketing/FeaturesAndSolutionsSection';
import { MarketingNavbar } from '../../components/marketing/MarketingNavbar';
import { PricingFaqFooterSection } from '../../components/marketing/PricingFaqFooterSection';
import { ProductPreviewVisual } from '../../components/marketing/ProductPreviewVisual';
import { WorkflowAndPreviewSection } from '../../components/marketing/WorkflowAndPreviewSection';

export function HomePage() {
  useEffect(() => {
    document.title =
      'Meridian GBP — Manage Your Google Business Presence. All in One Place.';
  }, []);

  return (
    <div className="min-h-screen overflow-x-hidden bg-[#F7F6F2] text-[#16181D] selection:bg-[#0F766E]/15 selection:text-[#0F766E]">
      <MarketingNavbar />

      <main id="home">
        {/* Crisp Daylight Split Hero */}
        <section className="relative overflow-hidden bg-[#F7F6F2] py-16 sm:py-20 lg:py-24">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="grid gap-12 lg:grid-cols-12 lg:items-center">
              <div className="lg:col-span-5">
                <span className="inline-flex items-center gap-2 rounded-full border border-[#D8D5CD] bg-white px-3.5 py-1.5 text-xs font-semibold text-[#0F766E] shadow-2xs">
                  <ShieldCheck className="h-3.5 w-3.5" />
                  <span>Google Business Profile Platform</span>
                </span>

                <h1 className="mt-6 text-4xl font-bold leading-[1.12] tracking-tight text-[#16181D] sm:text-5xl">
                  Manage Your Google Business Presence.{' '}
                  <span className="text-[#0F766E]">All in One Place.</span>
                </h1>

                <p className="mt-5 text-base leading-relaxed text-[#4B5563] sm:text-lg">
                  Connect your business profiles, monitor customer reviews and
                  manage your online reputation from one centralized platform.
                </p>

                <div className="mt-8 flex flex-wrap items-center gap-3">
                  <Link
                    to="/register"
                    className="inline-flex items-center gap-2 rounded-xl bg-[#0F766E] px-6 py-3 text-sm font-semibold text-white shadow-sm transition-all hover:bg-[#115E59]"
                  >
                    <span>Get Started</span>
                    <ArrowUpRight className="h-4 w-4" />
                  </Link>
                  <a
                    href="#features"
                    className="inline-flex items-center justify-center rounded-xl border border-[#D8D5CD] bg-white px-6 py-3 text-sm font-semibold text-[#16181D] transition-colors hover:bg-[#FAF9F6]"
                  >
                    Explore Features
                  </a>
                </div>

                <div className="mt-8 grid gap-2.5 border-t border-[#E6E4DE] pt-6 sm:grid-cols-3">
                  <div className="flex items-center gap-2 text-xs font-medium text-[#4B5563]">
                    <Lock className="h-4 w-4 shrink-0 text-[#0F766E]" />
                    <span>OAuth 2.0 Encrypted</span>
                  </div>
                  <div className="flex items-center gap-2 text-xs font-medium text-[#4B5563]">
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-[#0F766E]" />
                    <span>Business &amp; Agency</span>
                  </div>
                  <div className="flex items-center gap-2 text-xs font-medium text-[#4B5563]">
                    <ShieldCheck className="h-4 w-4 shrink-0 text-[#0F766E]" />
                    <span>30-Day Retention</span>
                  </div>
                </div>
              </div>

              <div className="lg:col-span-7">
                <ProductPreviewVisual compact />
              </div>
            </div>
          </div>
        </section>

        <FeaturesAndSolutionsSection />
        <WorkflowAndPreviewSection />
        <PricingFaqFooterSection />
      </main>
    </div>
  );
}
