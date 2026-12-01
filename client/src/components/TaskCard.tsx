import type { Status, Task } from '../types';
import Avatar from './Avatar';

type Props = {
  task: Task;
  dragging: boolean;
  prevStatus?: Status;
  nextStatus?: Status;
  onOpen: (id: string) => void;
  onMove: (id: string, status: Status) => void;
  onDragStart: (id: string) => void;
  onDragEnd: () => void;
};

export default function TaskCard({ task, dragging, prevStatus, nextStatus, onOpen, onMove, onDragStart, onDragEnd }: Props) {
  return (
    <div
      className={`card p-${task.priority}${dragging ? ' dragging' : ''}`}
      data-id={task.id}
      draggable
      role="button"
      tabIndex={0}
      onClick={() => onOpen(task.id)}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(task.id); }
      }}
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', task.id); // required by Firefox
        onDragStart(task.id);
      }}
      onDragEnd={onDragEnd}
    >
      <div className="card-title">{task.title}</div>
      <div className="card-meta">
        <span className={`badge badge-${task.priority}`}>{task.priority}</span>
        {task.assignee && (
          <span className="assignee" title={task.assignee}>
            <Avatar name={task.assignee} />
            <span className="assignee-name">{task.assignee}</span>
          </span>
        )}
        {/* Touch devices can't use native drag and drop, so they get move buttons (shown via CSS). */}
        <span className="card-move">
          <button type="button" aria-label="Move to previous column" disabled={!prevStatus}
            onClick={(e) => { e.stopPropagation(); if (prevStatus) onMove(task.id, prevStatus); }}>◀</button>
          <button type="button" aria-label="Move to next column" disabled={!nextStatus}
            onClick={(e) => { e.stopPropagation(); if (nextStatus) onMove(task.id, nextStatus); }}>▶</button>
        </span>
      </div>
    </div>
  );
}
