import MultiSelect from './MultiSelect';
import { EMPTY_FILTERS, UNASSIGNED, type Filters as F } from '../useFilters';
import type { Priority } from '../types';

type Props = { filters: F; assigneeOptions: string[]; onChange: (f: F) => void };

const PRIORITY_OPTIONS = [
  { value: 'high', label: 'High' },
  { value: 'medium', label: 'Medium' },
  { value: 'low', label: 'Low' },
];

export default function Filters({ filters, assigneeOptions, onChange }: Props) {
  const active = filters.q || filters.priorities.length || filters.assignees.length;
  const options = [
    { value: UNASSIGNED, label: 'Unassigned' },
    ...assigneeOptions.map((a) => ({ value: a, label: a })),
  ];
  return (
    <div className="filters" role="search">
      <input
        type="search"
        className="search"
        placeholder="Search by title…"
        aria-label="Search by title"
        value={filters.q}
        onChange={(e) => onChange({ ...filters, q: e.target.value })}
      />
      <MultiSelect
        label="Priority"
        options={PRIORITY_OPTIONS}
        selected={filters.priorities}
        onChange={(v) => onChange({ ...filters, priorities: v as Priority[] })}
      />
      <MultiSelect
        label="Assignee"
        options={options}
        selected={filters.assignees}
        onChange={(v) => onChange({ ...filters, assignees: v })}
      />
      {active ? <button className="link-btn" onClick={() => onChange(EMPTY_FILTERS)}>Clear all</button> : null}
    </div>
  );
}
