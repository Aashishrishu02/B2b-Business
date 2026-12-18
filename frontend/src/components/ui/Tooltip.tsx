import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '../../lib/cn';

interface TooltipCoords {
  top: number;
  left: number;
}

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
  const triggerRef = useRef<HTMLSpanElement>(null);
  const [coords, setCoords] = useState<TooltipCoords | null>(null);

  const updatePosition = useCallback(() => {
    const el = triggerRef.current;
    if (!el || disabled) {
      setCoords(null);
      return;
    }
    const rect = el.getBoundingClientRect();
    if (side === 'right') {
      setCoords({ top: rect.top + rect.height / 2, left: rect.right + 8 });
    } else if (side === 'bottom') {
      setCoords({ top: rect.bottom + 6, left: rect.left + rect.width / 2 });
    } else {
      setCoords({ top: rect.top - 6, left: rect.left + rect.width / 2 });
    }
  }, [disabled, side]);

  const hide = useCallback(() => setCoords(null), []);

  useEffect(() => {
    if (!coords) return;
    const onScrollOrResize = () => setCoords(null);
    window.addEventListener('resize', onScrollOrResize);
    window.addEventListener('scroll', onScrollOrResize, true);
    return () => {
      window.removeEventListener('resize', onScrollOrResize);
      window.removeEventListener('scroll', onScrollOrResize, true);
    };
  }, [coords]);

  if (disabled) return <>{children}</>;

  const transformClass =
    side === 'right'
      ? '-translate-y-1/2'
      : side === 'bottom'
        ? '-translate-x-1/2'
        : '-translate-x-1/2 -translate-y-full';

  return (
    <span
      ref={triggerRef}
      onMouseEnter={updatePosition}
      onMouseLeave={hide}
      onFocus={updatePosition}
      onBlur={hide}
      className="flex w-full"
    >
      {children}
      {coords &&
        typeof document !== 'undefined' &&
        createPortal(
          <span
            role="tooltip"
            style={{ top: coords.top, left: coords.left }}
            className={cn(
              'ui-pop pointer-events-none fixed z-50 whitespace-nowrap rounded-[6px] border border-charcoal-border bg-charcoal-bg px-2 py-1 text-[11px] font-medium text-charcoal-ink shadow-[var(--shadow-sm)]',
              transformClass,
            )}
          >
            {label}
          </span>,
          document.body,
        )}
    </span>
  );
}
