import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '../../lib/cn';

export type StatTone = 'primary' | 'success' | 'warning' | 'danger' | 'info' | 'neutral';

const iconTone: Record<StatTone, string> = {
  primary: 'bg-primary-tint text-primary-ink ring-primary-tint-border',
  success: 'bg-success-bg text-success-ink ring-success-border',
  warning: 'bg-warning-bg text-warning-ink ring-warning-border',
  danger: 'bg-danger-bg text-danger-ink ring-danger-border',
  info: 'bg-info-bg text-info-ink ring-info-border',
  neutral: 'bg-surface-muted text-ink-secondary ring-border',
};

/**
 * Compact KPI tile. Shows only the values it is given: pass `suffix`/`hint`
 * from real data and leave them out when the API has nothing to compare against.
 */
export function StatCard({
  label,
  value,
  suffix,
  hint,
  icon: Icon,
  tone = 'primary',
  onClick,
  className,
}: {
  label: string;
  value: ReactNode;
  suffix?: ReactNode;
  hint?: ReactNode;
  icon?: LucideIcon;
  tone?: StatTone;
  onClick?: () => void;
  className?: string;
}) {
  const body = (
    <>
      <div className="flex items-start justify-between gap-3">
        <p className="text-[11px] font-medium uppercase tracking-[0.06em] text-muted">
          {label}
        </p>
        {Icon && (
          <span
            aria-hidden="true"
            className={cn(
              'flex h-7 w-7 shrink-0 items-center justify-center rounded-[7px] ring-1 ring-inset',
              iconTone[tone],
            )}
          >
            <Icon className="h-3.5 w-3.5" />
          </span>
        )}
      </div>
      <p className="mt-1.5 flex items-baseline gap-1 text-[22px] font-semibold leading-7 tracking-tight text-ink tabular-nums">
        <span className="truncate">{value}</span>
        {suffix != null && (
          <span className="text-xs font-normal text-muted">{suffix}</span>
        )}
      </p>
      {hint != null && <p className="mt-1 truncate text-xs text-muted">{hint}</p>}
    </>
  );
  const base =
    'min-w-0 rounded-[10px] border border-border bg-surface p-4 text-left shadow-[var(--shadow-xs)] transition-[border-color,box-shadow] duration-150';
  return onClick ? (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        base,
        'ui-press w-full cursor-pointer hover:border-border-input hover:shadow-[var(--shadow-sm)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40',
        className,
      )}
    >
      {body}
    </button>
  ) : (
    <div className={cn(base, className)}>{body}</div>
  );
}

export function StatGrid({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('grid grid-cols-2 gap-3 lg:grid-cols-4', className)}>
      {children}
    </div>
  );
}
