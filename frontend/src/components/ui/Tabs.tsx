import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { cn } from '../../lib/cn';

export interface TabOption<T extends string = string> {
  id: T;
  label: string;
  count?: number;
  icon?: ReactNode;
}

export function Tabs<T extends string>({
  items,
  value,
  onChange,
  className,
}: {
  items: Array<TabOption<T>>;
  value: T;
  onChange: (value: T) => void;
  className?: string;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const btnRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [indicator, setIndicator] = useState<{ left: number; width: number } | null>(null);

  useLayoutEffect(() => {
    const activeBtn = btnRefs.current[value];
    if (!activeBtn) {
      setIndicator(null);
      return;
    }
    setIndicator({
      left: activeBtn.offsetLeft,
      width: activeBtn.offsetWidth,
    });
  }, [value, items]);

  useEffect(() => {
    const onResize = () => {
      const activeBtn = btnRefs.current[value];
      if (activeBtn) {
        setIndicator({ left: activeBtn.offsetLeft, width: activeBtn.offsetWidth });
      }
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [value]);

  return (
    <div
      ref={listRef}
      role="tablist"
      className={cn(
        'relative flex items-center gap-1 overflow-x-auto border-b border-border',
        className,
      )}
    >
      {items.map((item) => {
        const active = item.id === value;
        return (
          <button
            key={item.id}
            ref={(el) => {
              btnRefs.current[item.id] = el;
            }}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(item.id)}
            className={cn(
              'relative inline-flex items-center gap-1.5 whitespace-nowrap px-3 py-2.5 text-[13px] font-medium transition-colors duration-150 cursor-pointer',
              active
                ? 'text-ink'
                : 'text-muted hover:text-ink',
            )}
          >
            {item.icon}
            <span>{item.label}</span>
            {typeof item.count === 'number' && (
              <span
                className={cn(
                  'rounded-full px-1.5 py-0.5 text-[10px] font-medium tabular-nums transition-colors duration-150',
                  active
                    ? 'bg-primary-tint text-primary-ink'
                    : 'bg-surface-muted text-muted',
                )}
              >
                {item.count}
              </span>
            )}
          </button>
        );
      })}
      {indicator && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute bottom-0 left-0 h-[2px] rounded-full bg-primary transition-[transform,width] duration-180 ease-out"
          style={{
            width: `${indicator.width}px`,
            transform: `translateX(${indicator.left}px)`,
          }}
        />
      )}
    </div>
  );
}

export function SegmentedControl<T extends string>({
  items,
  value,
  onChange,
  className,
}: {
  items: Array<TabOption<T>>;
  value: T;
  onChange: (value: T) => void;
  className?: string;
}) {
  return (
    <div
      role="tablist"
      className={cn(
        'inline-flex flex-wrap items-center gap-0.5 rounded-[8px] border border-border bg-surface-subtle p-0.5',
        className,
      )}
    >
      {items.map((item) => {
        const active = item.id === value;
        return (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(item.id)}
            className={cn(
              'ui-press inline-flex items-center gap-1.5 whitespace-nowrap rounded-[6px] px-2.5 py-1 text-xs font-medium transition-all duration-150 cursor-pointer',
              active
                ? 'bg-surface text-ink shadow-[var(--shadow-xs)]'
                : 'text-muted hover:text-ink',
            )}
          >
            {item.icon}
            <span>{item.label}</span>
            {typeof item.count === 'number' && (
              <span className="text-[10px] text-muted-light tabular-nums">
                {item.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
