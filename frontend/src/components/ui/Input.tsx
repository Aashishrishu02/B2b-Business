import type {
  InputHTMLAttributes,
  ReactNode,
  SelectHTMLAttributes,
  TextareaHTMLAttributes,
} from 'react';
import { cn } from '../../lib/cn';

interface FieldWrapperProps {
  id: string;
  label: string;
  error?: string;
  hint?: string;
  children: ReactNode;
}

function FieldWrapper({ id, label, error, hint, children }: FieldWrapperProps) {
  return (
    <div className="space-y-1.5">
      <label
        htmlFor={id}
        className="block text-xs font-medium text-[#17181C]"
      >
        {label}
      </label>
      {children}
      {error ? (
        <p className="text-xs text-[#DC2626]" role="alert">
          {error}
        </p>
      ) : hint ? (
        <p className="text-xs text-[#6B7280]">{hint}</p>
      ) : null}
    </div>
  );
}

const controlBaseClass =
  'min-h-9 w-full rounded-[8px] border border-[#D1D5DB] bg-white px-3 py-2 text-base text-[#17181C] placeholder:text-[#9CA3AF] transition-colors duration-150 focus:border-[#5E6AD2] focus:outline-none focus:ring-2 focus:ring-[#5E6AD2]/15 disabled:bg-[#F5F6F8] disabled:text-[#6B7280] sm:text-[13px]';

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  id: string;
  label: string;
  error?: string;
  hint?: string;
}

export function Input({
  id,
  label,
  error,
  hint,
  className,
  ...props
}: InputProps) {
  return (
    <FieldWrapper id={id} label={label} error={error} hint={hint}>
      <input
        id={id}
        aria-invalid={Boolean(error)}
        className={cn(
          controlBaseClass,
          error && 'border-[#DC2626] focus:border-[#DC2626] focus:ring-[#DC2626]/15',
          className,
        )}
        {...props}
      />
    </FieldWrapper>
  );
}

export interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  id: string;
  label: string;
  error?: string;
  hint?: string;
  children: ReactNode;
}

export function Select({
  id,
  label,
  error,
  hint,
  className,
  children,
  ...props
}: SelectProps) {
  return (
    <FieldWrapper id={id} label={label} error={error} hint={hint}>
      <select
        id={id}
        aria-invalid={Boolean(error)}
        className={cn(controlBaseClass, className)}
        {...props}
      >
        {children}
      </select>
    </FieldWrapper>
  );
}

export interface TextareaProps
  extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  id: string;
  label: string;
  error?: string;
  hint?: string;
}

export function Textarea({
  id,
  label,
  error,
  hint,
  className,
  ...props
}: TextareaProps) {
  return (
    <FieldWrapper id={id} label={label} error={error} hint={hint}>
      <textarea
        id={id}
        aria-invalid={Boolean(error)}
        className={cn(
          controlBaseClass,
          'min-h-[88px] resize-y',
          error && 'border-[#DC2626] focus:border-[#DC2626] focus:ring-[#DC2626]/15',
          className,
        )}
        {...props}
      />
    </FieldWrapper>
  );
}
