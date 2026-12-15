import { useEffect, useState } from 'react';
import { ArrowUpRight, CheckCircle2, Lock, ShieldCheck } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { extractApiError } from '../../api/errors';
import { platformApiService } from '../../api/platform.api';
import { ContinueWithGoogleButton } from '../../components/google/ContinueWithGoogleButton';
import { FeaturesAndSolutionsSection } from '../../components/marketing/FeaturesAndSolutionsSection';
import { MarketingNavbar } from '../../components/marketing/MarketingNavbar';
import { PricingFaqFooterSection } from '../../components/marketing/PricingFaqFooterSection';
import { ProductPreviewVisual } from '../../components/marketing/ProductPreviewVisual';
import { WorkflowAndPreviewSection } from '../../components/marketing/WorkflowAndPreviewSection';
import { Alert } from '../../components/ui/Alert';
import { useAuth } from '../../contexts/auth-context';
import { usePlatformAuth } from '../../contexts/platform-auth-context';

export function HomePage() {
  const { admin } = usePlatformAuth();
  const { user } = useAuth();
  const [searchParams] = useSearchParams();
  const googleAuthErrorParam = searchParams.get('google_auth_error');

  const [startingGoogle, setStartingGoogle] = useState(false);
  const [oauthError, setOauthError] = useState<string | null>(googleAuthErrorParam);

  useEffect(() => {
    document.title =
      'Meridian GBP — Manage every business. Build every reputation.';
  }, []);

  const isSignedIn = Boolean(admin || user);

  const handleContinueWithGoogle = async () => {
    setStartingGoogle(true);
    setOauthError(null);
    try {
      const res = await platformApiService.startSuperAdminGoogleLogin('/dashboard');
      window.location.assign(res.authorizationUrl);
    } catch (err) {
      setOauthError(extractApiError(err).message);
      setStartingGoogle(false);
    }
  };

  return (
    <div className="min-h-screen overflow-x-hidden bg-[#F7F8FA] text-[#17181C] selection:bg-[#5E6AD2]/15 selection:text-[#5E6AD2]">
      <MarketingNavbar onOAuthError={setOauthError} />

      <main id="home">
        {/* Linear-Inspired Light Neutral Split Hero */}
        <section className="relative overflow-hidden border-b border-[#ECEEF1] bg-[#F7F8FA] py-16 sm:py-20 lg:py-24">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            {oauthError && (
              <div className="mb-6">
                <Alert tone="error" title="Google authentication error">
                  {oauthError}
                </Alert>
              </div>
            )}

            <div className="grid gap-12 lg:grid-cols-12 lg:items-center">
              <div className="lg:col-span-5">
                <span className="inline-flex items-center gap-2 rounded-full border border-[#D4D8FA] bg-[#EEF0FF] px-3 py-1 text-xs font-medium text-[#3E48A8]">
                  <ShieldCheck className="h-3.5 w-3.5 text-[#5E6AD2]" />
                  <span>Internal Multi-Business GBP Platform</span>
                </span>

                <h1 className="mt-5 text-3xl font-semibold leading-[1.12] tracking-[-0.03em] text-[#17181C] sm:text-5xl">
                  Manage every business.{' '}
                  <span className="text-[#5E6AD2]">Build every reputation.</span>
                </h1>

                <p className="mt-5 text-[15px] leading-relaxed text-[#4B5563] sm:text-base">
                  Connect authorized Google Business Profiles, synchronize
                  multi-location reviews, draft contextual replies with Gemini
                  AI, and govern internal team permissions from one workspace.
                </p>

                <div className="mt-8 flex flex-wrap items-center gap-3">
                  {isSignedIn ? (
                    <Link
                      to="/dashboard"
                      className="inline-flex h-10 items-center gap-2 rounded-[8px] bg-[#5E6AD2] px-5 text-[13px] font-medium text-white shadow-[0_1px_2px_rgba(23,24,28,0.1)] transition-colors hover:bg-[#505BC0]"
                    >
                      <span>Open Dashboard</span>
                      <ArrowUpRight className="h-4 w-4" />
                    </Link>
                  ) : (
                    <ContinueWithGoogleButton
                      size="lg"
                      label={
                        startingGoogle
                          ? 'Redirecting to Google...'
                          : 'Continue with Google'
                      }
                      isLoading={startingGoogle}
                      onClick={() => void handleContinueWithGoogle()}
                      className="border-[#5E6AD2] bg-[#5E6AD2] text-white hover:bg-[#505BC0]"
                    />
                  )}
                  <a
                    href="#features"
                    className="inline-flex h-10 items-center justify-center rounded-[8px] border border-[#E5E7EB] bg-white px-5 text-[13px] font-medium text-[#17181C] shadow-[0_1px_2px_rgba(16,24,40,0.03)] transition-colors hover:bg-[#F0F1F4]"
                  >
                    Explore Features
                  </a>
                </div>

                <div className="mt-4 text-xs text-[#6B7280]">
                  Internal employee?{' '}
                  <Link
                    to="/team-login"
                    className="font-medium text-[#5E6AD2] hover:underline"
                  >
                    Sign in with team credentials
                  </Link>
                </div>

                <div className="mt-8 grid gap-3 border-t border-[#E5E7EB] pt-6 sm:grid-cols-3">
                  <div className="flex items-center gap-2 text-xs font-medium text-[#4B5563]">
                    <Lock className="h-3.5 w-3.5 shrink-0 text-[#5E6AD2]" />
                    <span>OAuth 2.0 Encrypted</span>
                  </div>
                  <div className="flex items-center gap-2 text-xs font-medium text-[#4B5563]">
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#5E6AD2]" />
                    <span>Multi-Account Sync</span>
                  </div>
                  <div className="flex items-center gap-2 text-xs font-medium text-[#4B5563]">
                    <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[#5E6AD2]" />
                    <span>Granular RBAC</span>
                  </div>
                </div>
              </div>

              <div className="lg:col-span-7">
                <ProductPreviewVisual
                  compact
                  onRequestGoogleLogin={() => void handleContinueWithGoogle()}
                />
              </div>
            </div>
          </div>
        </section>

        <FeaturesAndSolutionsSection />
        <WorkflowAndPreviewSection
          onRequestGoogleLogin={() => void handleContinueWithGoogle()}
        />
        <PricingFaqFooterSection />
      </main>
    </div>
  );
}
