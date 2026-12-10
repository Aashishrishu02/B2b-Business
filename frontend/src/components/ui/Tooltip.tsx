import type { ReactNode } from 'react';
import { cn } from '../../lib/cn';

export function Tooltip({
  label,
  side = 'right',
  disabled = false,
  children,
}: {
  label: string;
  side?: 'top' | 'right' | 'bottom';
  disabled?: boolean;
  children: ReactNode;
}) {
  if (disabled) return <>{children}</>;

  const posClass =
    side === 'right'
      ? 'left-full top-1/2 -translate-y-1/2 ml-2'
      : side === 'bottom'
        ? 'top-full left-1/2 -translate-x-1/2 mt-1.5'
        : 'bottom-full left-1/2 -translate-x-1/2 mb-1.5';

  return (
    <span className="group/tip relative inline-flex">
      {children}
      <span
        role="tooltip"
        className={cn(
          'pointer-events-none absolute z-50 whitespace-nowrap rounded-[6px] bg-[#17181C] px-2 py-1 text-[11px] font-medium text-white opacity-0 shadow-md transition-opacity duration-100 group-hover/tip:opacity-100 group-focus-within/tip:opacity-100',
          posClass,
        )}
      >
        {label}
      </span>
    </span>
  );
}
