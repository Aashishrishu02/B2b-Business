import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { AlertCircle, CheckCircle2, Info, TriangleAlert, X } from 'lucide-react';
import { cn } from '../../lib/cn';
import {
  ToastContext,
  type ToastContextValue,
  type ToastItem,
  type ToastTone,
} from './toast-context';

const toneStyles: Record<ToastTone, { box: string; icon: typeof Info; iconColor: string }> = {
  success: {
    box: 'border-success-border bg-surface-elevated text-ink',
    icon: CheckCircle2,
    iconColor: 'text-success-ink',
  },
  error: {
    box: 'border-danger-border bg-surface-elevated text-ink',
    icon: AlertCircle,
    iconColor: 'text-danger-ink',
  },
  warning: {
    box: 'border-warning-border bg-surface-elevated text-ink',
    icon: TriangleAlert,
    iconColor: 'text-warning-ink',
  },
  info: {
    box: 'border-primary-tint-border bg-surface-elevated text-ink',
    icon: Info,
    iconColor: 'text-primary-ink',
  },
};

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);

  const dismiss = useCallback((id: string) => {
    setItems((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const toast = useCallback(
    ({
      durationMs = 4000,
      ...item
    }: Omit<ToastItem, 'id'> & { durationMs?: number }) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      setItems((prev) => [...prev.slice(-3), { ...item, id }]);
      if (durationMs > 0) {
        window.setTimeout(() => dismiss(id), durationMs);
      }
    },
    [dismiss],
  );

  const value = useMemo<ToastContextValue>(
    () => ({
      toast,
      success: (title, description) => toast({ title, description, tone: 'success' }),
      error: (title, description) => toast({ title, description, tone: 'error', durationMs: 5500 }),
      info: (title, description) => toast({ title, description, tone: 'info' }),
      warning: (title, description) => toast({ title, description, tone: 'warning' }),
    }),
    [toast],
  );

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        aria-live="polite"
        aria-label="Notifications"
        className="pointer-events-none fixed right-4 bottom-4 z-[70] flex w-full max-w-sm flex-col gap-2 px-4 sm:px-0"
      >
        {items.map((item) => {
          const style = toneStyles[item.tone];
          const Icon = style.icon;
          return (
            <div
              key={item.id}
              role="status"
              className={cn(
                'ui-toast-in pointer-events-auto flex items-start gap-2.5 rounded-[10px] border px-3.5 py-3 shadow-[var(--shadow-md)]',
                style.box,
              )}
            >
              <Icon className={cn('mt-0.5 h-4 w-4 shrink-0', style.iconColor)} />
              <div className="min-w-0 flex-1">
                <p className="text-[13px] font-medium text-ink">{item.title}</p>
                {item.description && (
                  <p className="mt-0.5 text-xs text-muted">{item.description}</p>
                )}
              </div>
              <button
                type="button"
                onClick={() => dismiss(item.id)}
                aria-label="Dismiss notification"
                className="ui-press rounded-[5px] p-0.5 text-muted-light hover:bg-surface-muted hover:text-ink cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}
