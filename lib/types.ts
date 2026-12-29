export const TODO_FILTERS = ["all", "active", "completed"] as const;

export type TodoFilter = (typeof TODO_FILTERS)[number];

export const USER_ROLES = ["user", "admin"] as const;

export type UserRole = (typeof USER_ROLES)[number];

export interface Todo {
  id: number;
  title: string;
  completed: boolean;
  createdAt: string;
}

export interface TodoCounts {
  total: number;
  active: number;
  completed: number;
}

export interface UpdateTodoPatch {
  title?: string;
  completed?: boolean;
}

export interface AuthUser {
  id: number;
  email: string;
  role: UserRole;
}

export interface UserSummary extends AuthUser {
  createdAt: string;
  counts: TodoCounts;
}

export interface ClientRow {
  id: number;
  name: string;
  email: string;
  role: string;
  status: string;
  registered: number;
}

export interface Client extends ClientRow {
  deletedAt: number | null;
}

export interface ClientListResult {
  rows: Client[];
  total: number;
  hasMore: boolean;
}
