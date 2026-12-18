import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowRight, Command, Search, X } from 'lucide-react';
import { cn } from '../../lib/cn';

export interface CommandItem {
  id: string;
  label: string;
  subtitle?: string;
  group: string;
  icon?: ReactNode;
  shortcut?: string;
  keywords?: string;
  onIntent?: () => void;
  onSelect: () => void;
}

function CommandPaletteDialog({
  onClose,
  items,
  placeholder,
}: {
  onClose: () => void;
  items: CommandItem[];
  placeholder: string;
}) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const itemRefs = useRef<Record<number, HTMLButtonElement | null>>({});

  useEffect(() => {
    const id = window.setTimeout(() => inputRef.current?.focus(), 10);
    return () => window.clearTimeout(id);
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter((item) => {
      const hay = `${item.label} ${item.subtitle ?? ''} ${item.group} ${item.keywords ?? ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [items, query]);

  useEffect(() => {
    const el = itemRefs.current[activeIndex];
    if (el) {
      el.scrollIntoView({ block: 'nearest' });
    }
  }, [activeIndex]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((prev) => {
          const next = filtered.length === 0 ? 0 : (prev + 1) % filtered.length;
          filtered[next]?.onIntent?.();
          return next;
        });
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((prev) => {
          const next =
            filtered.length === 0 ? 0 : (prev - 1 + filtered.length) % filtered.length;
          filtered[next]?.onIntent?.();
          return next;
        });
      } else if (e.key === 'Enter' && filtered[activeIndex]) {
        e.preventDefault();
        filtered[activeIndex].onSelect();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [filtered, activeIndex, onClose]);

  const grouped: Array<{ group: string; entries: Array<{ item: CommandItem; index: number }> }> = [];
  const groupMap = new Map<string, Array<{ item: CommandItem; index: number }>>();
  filtered.forEach((item, index) => {
    let list = groupMap.get(item.group);
    if (!list) {
      list = [];
      groupMap.set(item.group, list);
      grouped.push({ group: item.group, entries: list });
    }
    list.push({ item, index });
  });

  return (
    <div
      className="ui-scrim fixed inset-0 z-[60] flex items-start justify-center bg-[var(--backdrop-scrim)] backdrop-blur-[2px] px-4 pt-[12vh]"
      role="dialog"
      aria-modal="true"
      aria-label="Command palette"
      onClick={onClose}
    >
      <div
        className="ui-modal-in w-full max-w-lg overflow-hidden rounded-[12px] border border-border bg-surface-elevated text-ink shadow-[var(--shadow-lg)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2.5 border-b border-border-subtle px-3.5 py-2.5">
          <Search className="h-4 w-4 shrink-0 text-muted-light" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            placeholder={placeholder}
            aria-label="Command search"
            className="w-full bg-transparent text-[13px] text-ink placeholder:text-muted-light focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                setActiveIndex(0);
                inputRef.current?.focus();
              }}
              aria-label="Clear command search"
              className="rounded-[5px] p-1 text-muted hover:bg-surface-muted hover:text-ink cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
          <kbd className="hidden rounded-[5px] border border-border bg-surface-subtle px-1.5 py-0.5 text-[10px] font-medium text-muted sm:inline-block">
            ESC
          </kbd>
        </div>

        <div className="max-h-[360px] overflow-y-auto p-1.5">
          {grouped.length === 0 ? (
            <div className="py-10 text-center text-xs text-muted">
              No matching commands found.
            </div>
          ) : (
            grouped.map((section) => (
              <div key={section.group} className="mb-1.5 last:mb-0">
                <p className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted-light">
                  {section.group}
                </p>
                <div className="space-y-0.5">
                  {section.entries.map(({ item, index }) => {
                    const selected = index === activeIndex;
                    return (
                      <button
                        key={item.id}
                        ref={(el) => {
                          itemRefs.current[index] = el;
                        }}
                        type="button"
                        onMouseEnter={() => {
                          setActiveIndex(index);
                          item.onIntent?.();
                        }}
                        onFocus={item.onIntent}
                        onClick={() => {
                          item.onSelect();
                          onClose();
                        }}
                        className={cn(
                          'flex w-full items-center justify-between gap-2.5 rounded-[7px] px-2.5 py-2 text-left transition-colors duration-120 cursor-pointer',
                          selected
                            ? 'bg-primary-tint text-ink'
                            : 'text-ink-secondary hover:bg-surface-subtle',
                        )}
                      >
                        <span className="flex min-w-0 items-center gap-2.5">
                          {item.icon && (
                            <span
                              className={cn(
                                'shrink-0',
                                selected ? 'text-primary-ink' : 'text-muted-light',
                              )}
                            >
                              {item.icon}
                            </span>
                          )}
                          <span className="min-w-0">
                            <span className="block truncate text-[13px] font-medium text-ink">
                              {item.label}
                            </span>
                            {item.subtitle && (
                              <span className="block truncate text-[11px] text-muted">
                                {item.subtitle}
                              </span>
                            )}
                          </span>
                        </span>
                        <span className="flex shrink-0 items-center gap-1.5">
                          {item.shortcut && (
                            <kbd className="rounded-[5px] border border-border bg-surface px-1.5 py-0.5 text-[10px] text-muted">
                              {item.shortcut}
                            </kbd>
                          )}
                          {selected && <ArrowRight className="h-3.5 w-3.5 text-primary-ink" />}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))
          )}
        </div>

        <div className="flex items-center justify-between border-t border-border-subtle bg-surface-subtle px-3.5 py-2 text-[11px] text-muted">
          <span className="inline-flex items-center gap-1.5">
            <Command className="h-3 w-3 text-muted-light" />
            <span>Use ↑ ↓ to navigate, Enter to select</span>
          </span>
          <span className="tabular-nums">{filtered.length} results</span>
        </div>
      </div>
    </div>
  );
}

export function CommandPalette({
  open,
  onClose,
  items,
  placeholder = 'Jump to page, business, location, or action...',
}: {
  open: boolean;
  onClose: () => void;
  items: CommandItem[];
  placeholder?: string;
}) {
  if (!open) return null;
  return (
    <CommandPaletteDialog
      onClose={onClose}
      items={items}
      placeholder={placeholder}
    />
  );
}
