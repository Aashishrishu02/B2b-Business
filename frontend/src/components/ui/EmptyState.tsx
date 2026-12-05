import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '../../lib/cn';
import { Badge } from './Badge';

export function EmptyState({
  icon: Icon,
  title,
  description,
  badge,
  action,
  className,
}: {
  icon: LucideIcon;
  title: string;
  description: string;
  badge?: string;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center rounded-xl border border-dashed border-[#D9D5CC] bg-[#FAF9F6] px-6 py-10 text-center',
        className,
      )}
    >
      <div className="flex h-11 w-11 items-center justify-center rounded-lg border border-[#E6E4DE] bg-white text-[#4B5563] shadow-2xs">
        <Icon className="h-5 w-5" />
      </div>
      {badge && (
        <Badge tone="warning" className="mt-3">
          {badge}
        </Badge>
      )}
      <h4 className="mt-3 text-sm font-semibold text-[#17191E]">{title}</h4>
      <p className="mt-1 max-w-md text-xs leading-relaxed text-[#646973]">
        {description}
      </p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
