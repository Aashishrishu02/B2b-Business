import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '../../lib/cn';

export function PageHeader({
  title,
  description,
  badge,
  actions,
  className,
  icon: Icon,
  eyebrow,
}: {
  title: string;
  /** Module icon shown in a tinted tile beside the title. */
  icon?: LucideIcon;
  /** Small section label above the title (e.g. "Reputation"). */
  eyebrow?: string;
  description?: string;
  badge?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between',
        className,
      )}
    >
      <div className="flex min-w-0 items-start gap-3">
        {Icon && (
          <span
            aria-hidden="true"
            className="mt-0.5 hidden h-9 w-9 shrink-0 items-center justify-center rounded-[9px] border border-primary-tint-border bg-primary-tint text-primary-ink sm:flex"
          >
            <Icon className="h-[18px] w-[18px]" />
          </span>
        )}
      <div className="min-w-0 space-y-0.5">
        {eyebrow && (
          <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-primary-ink">
            {eyebrow}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-xl font-semibold tracking-tight text-ink">
            {title}
          </h1>
          {badge}
        </div>
        {description && (
          <p className="max-w-3xl text-[13px] leading-5 text-muted">{description}</p>
        )}
      </div>
      </div>
      {actions && (
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {actions}
        </div>
      )}
    </div>
  );
}
