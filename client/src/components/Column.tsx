import { useRef } from 'react';
import type { Column as ColumnT, Task } from '../types';
import TaskCard from './TaskCard';

type Props = {
  column: ColumnT;
  tasks: Task[]; // visible (filtered), sorted by position
  totalCount: number;
  dragId: string | null;
  overIndex: number | null; // index among non-dragged visible cards, or null when not hovering this column
  onHover: (status: ColumnT['id'], index: number) => void;
  onDropHere: (status: ColumnT['id'], index: number) => void;
  onOpen: (id: string) => void;
  onAdd: (status: ColumnT['id']) => void;
  onMove: (id: string, status: ColumnT['id']) => void;
  prevStatus?: ColumnT['id'];
  nextStatus?: ColumnT['id'];
  onDragStart: (id: string) => void;
  onDragEnd: () => void;
};

export default function Column(p: Props) {
  const listRef = useRef<HTMLDivElement>(null);

  const indexFromPointer = (clientY: number): number => {
    const cards = Array.from(listRef.current?.querySelectorAll<HTMLElement>('.card') ?? []).filter(
      (el) => el.dataset.id !== p.dragId
    );
    let idx = 0;
    for (const el of cards) {
      const r = el.getBoundingClientRect();
      if (clientY > r.top + r.height / 2) idx++;
    }
    return idx;
  };

  const rendered: JSX.Element[] = [];
  let nonDragged = 0;
  const indicator = (k: string) => <div key={k} className="drop-indicator" />;
  for (const t of p.tasks) {
    const isDragged = t.id === p.dragId;
    if (!isDragged && p.overIndex === nonDragged) rendered.push(indicator(`ind-${t.id}`));
    rendered.push(
      <TaskCard key={t.id} task={t} dragging={isDragged} prevStatus={p.prevStatus} nextStatus={p.nextStatus}
        onOpen={p.onOpen} onMove={p.onMove} onDragStart={p.onDragStart} onDragEnd={p.onDragEnd} />
    );
    if (!isDragged) nonDragged++;
  }
  if (p.overIndex !== null && p.overIndex >= nonDragged) rendered.push(indicator('ind-end'));

  const filtered = p.tasks.length !== p.totalCount;

  return (
    <section className={`column col-${p.column.id}${p.overIndex !== null ? ' over' : ''}`} aria-label={p.column.title}>
      <header className="column-head">
        <h2>{p.column.title}</h2>
        <span className="count">{filtered ? `${p.tasks.length}/${p.totalCount}` : p.totalCount}</span>
        <button className="icon-btn" aria-label={`Add task to ${p.column.title}`} title={`Add task to ${p.column.title}`} onClick={() => p.onAdd(p.column.id)}>+</button>
      </header>
      <div
        ref={listRef}
        className="column-list"
        onDragOver={(e) => {
          if (!p.dragId) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = 'move';
          p.onHover(p.column.id, indexFromPointer(e.clientY));
        }}
        onDrop={(e) => {
          if (!p.dragId) return;
          e.preventDefault();
          p.onDropHere(p.column.id, indexFromPointer(e.clientY));
        }}
      >
        {rendered}
        {p.tasks.length === 0 && p.overIndex === null && (
          <div className="empty">{filtered || p.totalCount > 0 ? 'No matching tasks' : 'No tasks yet'}</div>
        )}
      </div>
    </section>
  );
}
