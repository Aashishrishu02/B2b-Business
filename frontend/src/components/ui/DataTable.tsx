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
        'overflow-hidden rounded-[10px] border border-[#E5E7EB] bg-white shadow-[0_1px_2px_rgba(16,24,40,0.03)]',
        className,
      )}
    >
      <div className="overflow-x-auto overscroll-x-contain">{children}</div>
    </div>
  );
}
