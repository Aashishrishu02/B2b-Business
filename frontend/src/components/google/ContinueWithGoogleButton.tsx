import { cn } from '../../lib/cn';
import { Button, type ButtonProps } from '../ui/Button';

export function GoogleMark({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      className={cn('h-4 w-4 shrink-0', className)}
      viewBox="0 0 24 24"
    >
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.3 0 6.08-1.09 8.1-2.96l-3.88-3.05c-1.09.73-2.48 1.16-4.22 1.16-3.24 0-5.99-2.19-6.97-5.13H1.03v3.14C3.04 21.14 7.21 24 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.03 14.02A7.18 7.18 0 0 1 4.65 12c0-.7.13-1.38.38-2.02V6.84H1.03A11.98 11.98 0 0 0 0 12c0 1.94.46 3.77 1.03 5.16l4-3.14Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.85c1.8 0 3.41.62 4.68 1.84l3.51-3.51C18.07 1.19 15.3 0 12 0 7.21 0 3.04 2.86 1.03 6.84l4 3.14c.98-2.94 3.73-5.13 6.97-5.13Z"
      />
    </svg>
  );
}

interface ContinueWithGoogleButtonProps
  extends Omit<ButtonProps, 'children'> {
  label?: string;
}

export function ContinueWithGoogleButton({
  label = 'Continue with Google',
  variant = 'secondary',
  className,
  ...props
}: ContinueWithGoogleButtonProps) {
  return (
    <Button
      type="button"
      variant={variant}
      className={cn(
        variant === 'secondary' &&
          'border-[#E5E7EB] bg-white font-medium text-[#17181C] shadow-[0_1px_2px_rgba(16,24,40,0.04)] hover:bg-[#F5F6F8]',
        'gap-2',
        className,
      )}
      {...props}
    >
      <GoogleMark />
      <span>{label}</span>
    </Button>
  );
}
