import type { ReactNode } from 'react';
import { cn } from '../../lib/cn';

/**
 * Consistent filter toolbar: optional quick-filter chips, a responsive control row
 * (stacks on phones, wraps on tablets, single row on desktop) and an optional
 * trailing slot for result counts or reset actions.
 */
export function FilterBar({
  chips,
  children,
  trailing,
  className,
  label = 'Filters',
}: {
  chips?: ReactNode;
  children?: ReactNode;
  trailing?: ReactNode;
  className?: string;
  label?: string;
}) {
  return (
    <section
      aria-label={label}
      className={cn(
        'rounded-[10px] border border-border bg-surface p-3 shadow-[var(--shadow-xs)] sm:p-3.5',
        className,
      )}
    >
      {chips && (
        <div className="-mx-0.5 mb-3 flex flex-wrap items-center gap-1.5 px-0.5">
          {chips}
        </div>
      )}
      {(children || trailing) && (
        <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center">
          <div className="grid flex-1 grid-cols-1 gap-2.5 sm:grid-cols-2 lg:flex lg:flex-wrap lg:items-center [&>*]:min-w-0 lg:[&>*]:min-w-[10rem] lg:[&>*]:flex-1">
            {children}
          </div>
          {trailing && (
            <div className="flex shrink-0 flex-wrap items-center gap-2 text-xs text-muted">
              {trailing}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

export function FilterChip({
  active,
  onClick,
  children,
  count,
}: {
  active: boolean;
  onClick: () => void;
  children: ReactNode;
  count?: number;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        'ui-press inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40',
        active
          ? 'border-primary-tint-border bg-primary-tint text-primary-ink'
          : 'border-border bg-surface text-ink-secondary hover:border-border-input hover:text-ink',
      )}
    >
      {children}
      {count != null && (
        <span
          className={cn(
            'rounded-full px-1.5 text-[10px] tabular-nums',
            active ? 'bg-primary/15' : 'bg-surface-muted',
          )}
        >
          {count}
        </span>
      )}
    </button>
  );
}
