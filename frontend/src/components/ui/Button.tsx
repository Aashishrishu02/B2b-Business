import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { Loader2 } from 'lucide-react';
import { cn } from '../../lib/cn';

type ButtonVariant = 'primary' | 'secondary' | 'soft' | 'ghost' | 'danger';
type ButtonSize = 'xs' | 'sm' | 'md' | 'lg';

const variantClasses: Record<ButtonVariant, string> = {
  primary:
    'bg-[#5E6AD2] text-white hover:bg-[#505BC0] border border-[#5E6AD2] shadow-[0_1px_2px_rgba(23,24,28,0.08)]',
  secondary:
    'bg-white text-[#17181C] border border-[#E5E7EB] hover:bg-[#F0F1F4] hover:border-[#D1D5DB] shadow-[0_1px_2px_rgba(16,24,40,0.03)]',
  soft:
    'bg-[#EEF0FF] text-[#3E48A8] border border-[#D4D8FA] hover:bg-[#E3E6FD]',
  ghost:
    'bg-transparent text-[#4B5563] border border-transparent hover:bg-[#F0F1F4] hover:text-[#17181C]',
  danger:
    'bg-[#DC2626] text-white border border-[#DC2626] hover:bg-[#B91C1C] shadow-[0_1px_2px_rgba(23,24,28,0.08)]',
};

const sizeClasses: Record<ButtonSize, string> = {
  xs: 'h-7 px-2 text-xs gap-1 rounded-[6px]',
  sm: 'h-8 px-2.5 text-xs gap-1.5 rounded-[7px]',
  md: 'h-9 px-3.5 text-[13px] gap-2 rounded-[8px]',
  lg: 'h-10 px-4 text-sm gap-2 rounded-[8px]',
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  isLoading?: boolean;
  children: ReactNode;
}

export function Button({
  variant = 'primary',
  size = 'md',
  isLoading = false,
  className,
  disabled,
  children,
  ...props
}: ButtonProps) {
  return (
    <button
      disabled={disabled || isLoading}
      className={cn(
        'inline-flex items-center justify-center font-medium whitespace-nowrap transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5E6AD2]/35 focus-visible:ring-offset-1 disabled:pointer-events-none disabled:opacity-50 cursor-pointer',
        variantClasses[variant],
        sizeClasses[size],
        className,
      )}
      {...props}
    >
      {isLoading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
      {children}
    </button>
  );
}
