import { useEffect, useState } from 'react';
import type { Priority } from './types';

/** `assignees` may contain the sentinel UNASSIGNED to match tasks with no assignee. */
export type Filters = { q: string; priorities: Priority[]; assignees: string[] };
export const UNASSIGNED = '__none__';
export const EMPTY_FILTERS: Filters = { q: '', priorities: [], assignees: [] };

const PRIORITIES = ['low', 'medium', 'high'];
const uniq = <T,>(a: T[]) => [...new Set(a)];

function fromUrl(): Filters {
  const p = new URLSearchParams(window.location.search);
  return {
    q: p.get('q') ?? '',
    priorities: uniq(p.getAll('priority').filter((x) => PRIORITIES.includes(x))) as Priority[],
    assignees: uniq(p.getAll('assignee').filter(Boolean)),
  };
}

/** Filter state mirrored into ?q=...&priority=high&priority=low&assignee=Maya&assignee=Dev (repeated params). */
export function useFilters() {
  const [filters, setFilters] = useState<Filters>(fromUrl);

  useEffect(() => {
    const p = new URLSearchParams();
    if (filters.q) p.set('q', filters.q);
    filters.priorities.forEach((x) => p.append('priority', x));
    filters.assignees.forEach((x) => p.append('assignee', x));
    const qs = p.toString();
    window.history.replaceState(null, '', window.location.pathname + (qs ? `?${qs}` : '') + window.location.hash);
  }, [filters]);

  useEffect(() => {
    const onPop = () => setFilters(fromUrl());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  return [filters, setFilters] as const;
}
