export type Priority = 'low' | 'medium' | 'high';
export type Status = 'backlog' | 'todo' | 'in_progress' | 'done';

export type Task = {
  id: string;
  title: string;
  description: string;
  priority: Priority;
  assignee: string;
  status: Status;
  position: number;
  updatedAt: string;
};

export type Column = { id: Status; title: string };
export type TaskPatch = Partial<Pick<Task, 'title' | 'description' | 'priority' | 'assignee' | 'status' | 'position'>>;
export type NewTask = Pick<Task, 'id' | 'title' | 'status'> & Partial<Omit<Task, 'id' | 'title' | 'status' | 'updatedAt'>>;
