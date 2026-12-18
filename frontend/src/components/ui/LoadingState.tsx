import { Loader2 } from 'lucide-react';
import { cn } from '../../lib/cn';

export function LoadingState({
  label = 'Loading...',
  fullScreen = false,
}: {
  label?: string;
  fullScreen?: boolean;
}) {
  if (!fullScreen) {
    return (
      <div role="status" className="min-w-0 py-2">
        <span className="sr-only">{label}</span>
        <SkeletonTable rows={3} />
      </div>
    );
  }
  return (
    <div
      role="status"
      className="flex min-h-screen flex-col items-center justify-center gap-3 bg-canvas"
    >
      <Loader2 className="h-5 w-5 animate-spin text-primary-ink" />
      <p className="text-xs font-medium text-muted">{label}</p>
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return (
    <div
      className={cn(
        'max-w-full motion-safe:animate-pulse rounded-[6px] bg-border-subtle',
        className,
      )}
    />
  );
}

export function SkeletonCard() {
  return (
    <div className="rounded-[10px] border border-border bg-surface p-4 space-y-3">
      <div className="flex items-center justify-between">
        <Skeleton className="h-3.5 w-28" />
        <Skeleton className="h-5 w-14 rounded-[6px]" />
      </div>
      <Skeleton className="h-7 w-20" />
      <Skeleton className="h-3 w-36" />
    </div>
  );
}

export function SkeletonTable({ rows = 5 }: { rows?: number }) {
  return (
    <div className="rounded-[10px] border border-border bg-surface overflow-hidden">
      <div className="border-b border-border-subtle bg-surface-subtle px-4 py-3 flex gap-4">
        <Skeleton className="h-3.5 w-32" />
        <Skeleton className="h-3.5 w-24" />
        <Skeleton className="h-3.5 w-20" />
      </div>
      <div className="divide-y divide-border-subtle">
        {Array.from({ length: rows }).map((_, i) => (
          <div key={i} className="px-4 py-3.5 flex items-center justify-between gap-4">
            <div className="min-w-0 space-y-1.5 flex-1">
              <Skeleton className="h-3.5 w-44" />
              <Skeleton className="h-3 w-28" />
            </div>
            <Skeleton className="h-5 w-16" />
            <Skeleton className="hidden h-7 w-20 sm:block" />
          </div>
        ))}
      </div>
    </div>
  );
}

export function PageSkeleton({ label = 'Loading page…' }: { label?: string }) {
  return (
    <div role="status" className="min-w-0 space-y-5">
      <span className="sr-only">{label}</span>
      <div className="space-y-2">
        <Skeleton className="h-6 w-48" />
        <Skeleton className="h-3 w-80" />
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => <SkeletonCard key={i} />)}
      </div>
      <SkeletonTable />
    </div>
  );
}
