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
        'flex flex-col items-center justify-center rounded-[10px] border border-dashed border-[#E5E7EB] bg-[#FAFBFC] px-6 py-10 text-center',
        className,
      )}
    >
      <div className="flex h-10 w-10 items-center justify-center rounded-[8px] border border-[#E5E7EB] bg-white text-[#4B5563] shadow-[0_1px_2px_rgba(16,24,40,0.03)]">
        <Icon className="h-4.5 w-4.5" />
      </div>
      {badge && (
        <Badge tone="warning" className="mt-3">
          {badge}
        </Badge>
      )}
      <h4 className="mt-3 text-[13px] font-semibold text-[#17181C]">{title}</h4>
      <p className="mt-1 max-w-md text-xs leading-relaxed text-[#6B7280]">
        {description}
      </p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
