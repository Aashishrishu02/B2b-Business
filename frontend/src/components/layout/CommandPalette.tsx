import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowRight, Command, Search } from 'lucide-react';
import { cn } from '../../lib/cn';

export interface CommandItem {
  id: string;
  label: string;
  subtitle?: string;
  group: string;
  icon?: ReactNode;
  shortcut?: string;
  keywords?: string;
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
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((prev) => (filtered.length === 0 ? 0 : (prev + 1) % filtered.length));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((prev) =>
          filtered.length === 0 ? 0 : (prev - 1 + filtered.length) % filtered.length,
        );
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
      className="fixed inset-0 z-[60] flex items-start justify-center bg-[#17181C]/35 backdrop-blur-[2px] px-4 pt-[12vh]"
      role="dialog"
      aria-modal="true"
      aria-label="Command palette"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg overflow-hidden rounded-[12px] border border-[#E5E7EB] bg-white shadow-[0_20px_50px_rgba(23,24,28,0.16)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2.5 border-b border-[#ECEEF1] px-3.5 py-2.5">
          <Search className="h-4 w-4 shrink-0 text-[#9CA3AF]" />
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
            className="w-full bg-transparent text-[13px] text-[#17181C] placeholder:text-[#9CA3AF] focus:outline-none"
          />
          <kbd className="hidden rounded-[5px] border border-[#E5E7EB] bg-[#F5F6F8] px-1.5 py-0.5 text-[10px] font-medium text-[#6B7280] sm:inline-block">
            ESC
          </kbd>
        </div>

        <div className="max-h-[360px] overflow-y-auto p-1.5">
          {grouped.length === 0 ? (
            <div className="py-10 text-center text-xs text-[#6B7280]">
              No matching commands found.
            </div>
          ) : (
            grouped.map((section) => (
              <div key={section.group} className="mb-1.5 last:mb-0">
                <p className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-[#9CA3AF]">
                  {section.group}
                </p>
                <div className="space-y-0.5">
                  {section.entries.map(({ item, index }) => {
                    const selected = index === activeIndex;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onMouseEnter={() => setActiveIndex(index)}
                        onClick={() => {
                          item.onSelect();
                          onClose();
                        }}
                        className={cn(
                          'flex w-full items-center justify-between gap-2.5 rounded-[7px] px-2.5 py-2 text-left transition-colors cursor-pointer',
                          selected
                            ? 'bg-[#EEF0FF] text-[#17181C]'
                            : 'text-[#4B5563] hover:bg-[#F5F6F8]',
                        )}
                      >
                        <span className="flex min-w-0 items-center gap-2.5">
                          {item.icon && (
                            <span
                              className={cn(
                                'shrink-0',
                                selected ? 'text-[#5E6AD2]' : 'text-[#9CA3AF]',
                              )}
                            >
                              {item.icon}
                            </span>
                          )}
                          <span className="min-w-0">
                            <span className="block truncate text-[13px] font-medium text-[#17181C]">
                              {item.label}
                            </span>
                            {item.subtitle && (
                              <span className="block truncate text-[11px] text-[#6B7280]">
                                {item.subtitle}
                              </span>
                            )}
                          </span>
                        </span>
                        <span className="flex shrink-0 items-center gap-1.5">
                          {item.shortcut && (
                            <kbd className="rounded-[5px] border border-[#E5E7EB] bg-white px-1.5 py-0.5 text-[10px] text-[#6B7280]">
                              {item.shortcut}
                            </kbd>
                          )}
                          {selected && <ArrowRight className="h-3.5 w-3.5 text-[#5E6AD2]" />}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))
          )}
        </div>

        <div className="flex items-center justify-between border-t border-[#ECEEF1] bg-[#FAFBFC] px-3.5 py-2 text-[11px] text-[#6B7280]">
          <span className="inline-flex items-center gap-1.5">
            <Command className="h-3 w-3 text-[#9CA3AF]" />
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
