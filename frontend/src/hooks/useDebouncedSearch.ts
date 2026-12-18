import { useEffect, useState } from 'react';

export function useDebouncedSearch(input: string) {
  const normalized = input.trim();
  const [search, setSearch] = useState(normalized);
  useEffect(() => {
    if (normalized === search) return;
    const timer = window.setTimeout(() => setSearch(normalized), 220);
    return () => window.clearTimeout(timer);
  }, [normalized, search]);
  return search;
}
