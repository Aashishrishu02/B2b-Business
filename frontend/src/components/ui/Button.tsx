import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { Link, type LinkProps } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { cn } from '../../lib/cn';

type ButtonVariant = 'primary' | 'secondary' | 'soft' | 'ghost' | 'danger';
type ButtonSize = 'xs' | 'sm' | 'md' | 'lg';

const variantClasses: Record<ButtonVariant, string> = {
  primary:
    'bg-primary text-white hover:bg-primary-hover border border-primary shadow-[var(--shadow-xs)]',
  secondary:
    'bg-surface text-ink border border-border hover:bg-surface-muted hover:border-border-input shadow-[var(--shadow-xs)]',
  soft:
    'bg-primary-tint text-primary-ink border border-primary-tint-border hover:brightness-95',
  ghost:
    'bg-transparent text-ink-secondary border border-transparent hover:bg-surface-muted hover:text-ink',
  danger:
    'bg-danger text-white border border-danger hover:brightness-90 shadow-[var(--shadow-xs)]',
};

const sizeClasses: Record<ButtonSize, string> = {
  xs: 'h-7 px-2 text-xs gap-1 rounded-[6px]',
  sm: 'h-8 px-2.5 text-xs gap-1.5 rounded-[7px]',
  md: 'h-9 px-3.5 text-[13px] gap-2 rounded-[8px]',
  lg: 'h-10 px-4 text-sm gap-2 rounded-[8px]',
};

const baseClass =
  'ui-press inline-flex items-center justify-center font-medium whitespace-nowrap select-none transition-[background-color,border-color,color,box-shadow,filter] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:ring-offset-1 focus-visible:ring-offset-canvas cursor-pointer';

function buttonClassName({
  variant = 'primary',
  size = 'md',
  className,
}: {
  variant?: ButtonVariant;
  size?: ButtonSize;
  className?: string;
} = {}) {
  return cn(baseClass, variantClasses[variant], sizeClasses[size], className);
}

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
  type = 'button',
  ...props
}: ButtonProps) {
  return (
    <button
      // Default to a plain button: an untyped <button> inside a <form> submits it,
      // which made modal "Cancel" actions save the form. Submit buttons opt in.
      type={type}
      disabled={disabled || isLoading}
      aria-busy={isLoading || undefined}
      className={cn(
        baseClass,
        'disabled:cursor-not-allowed disabled:opacity-50 disabled:shadow-none',
        variantClasses[variant],
        sizeClasses[size],
        className,
      )}
      {...props}
    >
      {isLoading && <Loader2 aria-hidden="true" className="h-3.5 w-3.5 animate-spin" />}
      {children}
    </button>
  );
}

export interface ButtonLinkProps extends LinkProps {
  variant?: ButtonVariant;
  size?: ButtonSize;
  children: ReactNode;
}

/**
 * Router link styled as a button. Use instead of nesting <Button> inside <Link>,
 * which produces invalid interactive nesting and two tab stops per action.
 */
export function ButtonLink({
  variant = 'primary',
  size = 'md',
  className,
  children,
  ...props
}: ButtonLinkProps) {
  return (
    <Link
      className={buttonClassName({
        variant,
        size,
        className: typeof className === 'string' ? className : undefined,
      })}
      {...props}
    >
      {children}
    </Link>
  );
}
