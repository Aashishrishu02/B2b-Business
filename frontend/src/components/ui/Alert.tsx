import type { ReactNode } from 'react';
import { AlertCircle, CheckCircle2, Info, TriangleAlert } from 'lucide-react';
import { cn } from '../../lib/cn';

type AlertTone = 'info' | 'success' | 'warning' | 'error';

const toneMap: Record<
  AlertTone,
  { box: string; icon: typeof Info; iconColor: string }
> = {
  info: {
    box: 'border-primary-tint-border bg-primary-tint text-primary-ink',
    icon: Info,
    iconColor: 'text-primary-ink',
  },
  success: {
    box: 'border-success-border bg-success-bg text-success-ink',
    icon: CheckCircle2,
    iconColor: 'text-success-ink',
  },
  warning: {
    box: 'border-warning-border bg-warning-bg text-warning-ink',
    icon: TriangleAlert,
    iconColor: 'text-warning-ink',
  },
  error: {
    box: 'border-danger-border bg-danger-bg text-danger-ink',
    icon: AlertCircle,
    iconColor: 'text-danger-ink',
  },
};

export function Alert({
  tone = 'info',
  title,
  children,
  className,
}: {
  tone?: AlertTone;
  title?: string;
  children: ReactNode;
  className?: string;
}) {
  const cfg = toneMap[tone];
  const Icon = cfg.icon;

  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={cn(
        'flex items-start gap-2.5 rounded-[8px] border px-3.5 py-2.5 text-[13px]',
        cfg.box,
        className,
      )}
    >
      <Icon className={cn('mt-0.5 h-4 w-4 shrink-0', cfg.iconColor)} />
      <div className="min-w-0 flex-1 space-y-0.5">
        {title && <p className="text-xs font-semibold">{title}</p>}
        <div className="text-xs leading-relaxed opacity-95">{children}</div>
      </div>
    </div>
  );
}
