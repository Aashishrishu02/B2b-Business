import type { ReactNode } from 'react';
import { AlertCircle, CheckCircle2, Info, TriangleAlert } from 'lucide-react';
import { cn } from '../../lib/cn';

type AlertTone = 'info' | 'success' | 'warning' | 'error';

const toneMap: Record<
  AlertTone,
  { box: string; icon: typeof Info; iconColor: string }
> = {
  info: {
    box: 'border-[#BFDBFE] bg-[#EFF6FF] text-[#1E3A8A]',
    icon: Info,
    iconColor: 'text-[#1D4ED8]',
  },
  success: {
    box: 'border-[#A7F3D0] bg-[#ECFDF5] text-[#065F46]',
    icon: CheckCircle2,
    iconColor: 'text-[#059669]',
  },
  warning: {
    box: 'border-[#FDE68A] bg-[#FFFBEB] text-[#92400E]',
    icon: TriangleAlert,
    iconColor: 'text-[#D97706]',
  },
  error: {
    box: 'border-[#FECACA] bg-[#FEF2F2] text-[#991B1B]',
    icon: AlertCircle,
    iconColor: 'text-[#DC2626]',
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
        'flex items-start gap-3 rounded-lg border px-4 py-3 text-sm',
        cfg.box,
        className,
      )}
    >
      <Icon className={cn('mt-0.5 h-4 w-4 shrink-0', cfg.iconColor)} />
      <div className="min-w-0 flex-1 space-y-0.5">
        {title && <p className="font-medium">{title}</p>}
        <div className="text-xs leading-relaxed opacity-90">{children}</div>
      </div>
    </div>
  );
}
