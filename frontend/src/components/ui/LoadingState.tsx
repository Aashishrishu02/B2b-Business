import { Loader2 } from 'lucide-react';
import { cn } from '../../lib/cn';

export function LoadingState({
  label = 'Loading...',
  fullScreen = false,
}: {
  label?: string;
  fullScreen?: boolean;
}) {
  return (
    <div
      className={
        fullScreen
          ? 'flex min-h-screen flex-col items-center justify-center gap-3 bg-[#F7F8FA]'
          : 'flex flex-col items-center justify-center gap-2 py-12'
      }
    >
      <Loader2 className="h-5 w-5 animate-spin text-[#5E6AD2]" />
      <p className="text-xs font-medium text-[#6B7280]">{label}</p>
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return (
    <div
      className={cn(
        'animate-pulse rounded-[6px] bg-[#ECEEF1]',
        className,
      )}
    />
  );
}

export function SkeletonCard() {
  return (
    <div className="rounded-[10px] border border-[#E5E7EB] bg-white p-4 space-y-3">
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
    <div className="rounded-[10px] border border-[#E5E7EB] bg-white overflow-hidden">
      <div className="border-b border-[#ECEEF1] bg-[#FAFBFC] px-4 py-3 flex gap-4">
        <Skeleton className="h-3.5 w-32" />
        <Skeleton className="h-3.5 w-24" />
        <Skeleton className="h-3.5 w-20" />
      </div>
      <div className="divide-y divide-[#ECEEF1]">
        {Array.from({ length: rows }).map((_, i) => (
          <div key={i} className="px-4 py-3.5 flex items-center justify-between gap-4">
            <div className="space-y-1.5 flex-1">
              <Skeleton className="h-3.5 w-44" />
              <Skeleton className="h-3 w-28" />
            </div>
            <Skeleton className="h-5 w-16" />
            <Skeleton className="h-7 w-20" />
          </div>
        ))}
      </div>
    </div>
  );
}
