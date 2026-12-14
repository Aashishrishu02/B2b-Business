import { Suspense, lazy } from 'react';

const LazyDashboardInteractivePreview = lazy(
  () => import('./DashboardInteractivePreview'),
);

export function ProductPreviewVisual({
  compact = false,
  onRequestGoogleLogin,
}: {
  compact?: boolean;
  onRequestGoogleLogin?: () => void;
}) {
  return (
    <Suspense
      fallback={
        <div
          className={`flex items-center justify-center rounded-2xl border border-[#DFDCD4] bg-white text-xs text-[#6B7280] shadow-xl shadow-[#17181C]/6 ${
            compact ? 'min-h-[420px]' : 'min-h-[600px]'
          }`}
        >
          Loading interactive dashboard preview…
        </div>
      }
    >
      <LazyDashboardInteractivePreview
        compact={compact}
        onRequestGoogleLogin={onRequestGoogleLogin}
      />
    </Suspense>
  );
}
