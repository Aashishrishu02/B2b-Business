import { AlertTriangle, RotateCcw } from 'lucide-react';
import { Button } from './Button';

export function ErrorState({
  title = 'Unable to load data',
  description,
  onRetry,
}: {
  title?: string;
  description: string;
  onRetry?: () => void;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-[10px] border border-danger-border bg-danger-bg px-6 py-10 text-center">
      <div className="flex h-10 w-10 items-center justify-center rounded-[8px] border border-danger-border bg-surface text-danger-ink">
        <AlertTriangle className="h-4.5 w-4.5" />
      </div>
      <h4 className="mt-3 text-[13px] font-semibold text-ink">{title}</h4>
      <p className="mt-1 max-w-md text-xs leading-relaxed text-muted">
        {description}
      </p>
      {onRetry && (
        <Button
          variant="secondary"
          size="sm"
          className="mt-4"
          onClick={onRetry}
        >
          <RotateCcw className="h-3.5 w-3.5" />
          Retry
        </Button>
      )}
    </div>
  );
}
