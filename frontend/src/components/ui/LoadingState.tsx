import { Loader2 } from 'lucide-react';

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
          ? 'flex min-h-screen flex-col items-center justify-center gap-3 bg-[#F7F6F2]'
          : 'flex flex-col items-center justify-center gap-2 py-12'
      }
    >
      <Loader2 className="h-5 w-5 animate-spin text-[#1D4ED8]" />
      <p className="text-xs font-medium text-[#646973]">{label}</p>
    </div>
  );
}
