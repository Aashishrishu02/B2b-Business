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
        className="block text-xs font-medium text-[#2C313A]"
      >
        {label}
      </label>
      {children}
      {error ? (
        <p className="text-xs text-[#DC2626]" role="alert">
          {error}
        </p>
      ) : hint ? (
        <p className="text-xs text-[#646973]">{hint}</p>
      ) : null}
    </div>
  );
}

const controlBaseClass =
  'w-full rounded-lg border border-[#DCD8CF] bg-white px-3 py-2 text-sm text-[#17191E] placeholder:text-[#9CA3AF] transition-colors focus:border-[#1D4ED8] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/15 disabled:bg-[#F7F6F2] disabled:text-[#646973]';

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
        className={cn(controlBaseClass, 'min-h-24 resize-y', className)}
        {...props}
      />
    </FieldWrapper>
  );
}
