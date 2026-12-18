import type { ReactNode } from 'react';
import { cn } from '../../lib/cn';

export function DataTable({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'overflow-hidden rounded-[10px] border border-border bg-surface shadow-[var(--shadow-xs)]',
        className,
      )}
    >
      <div className="overflow-x-auto overscroll-x-contain">{children}</div>
    </div>
  );
}
