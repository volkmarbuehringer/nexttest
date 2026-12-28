import "server-only";
import { getPool } from "@/lib/db";
import { ensureSchema } from "@/lib/schema";
import type { Todo, TodoCounts, TodoFilter, UpdateTodoPatch } from "@/lib/types";
import {
  isTodoFilter,
  normalizeTitle,
  parseTodoId,
  ValidationError,
} from "@/lib/validation";

export type { Todo, TodoCounts, TodoFilter, UpdateTodoPatch } from "@/lib/types";
export { MAX_TITLE_LENGTH, ValidationError } from "@/lib/validation";

type TodoRow = {
  id: number;
  title: string;
  completed: boolean;
  created_at: Date;
};

type TodoCountsRow = {
  total: number;
  active: number;
  completed: number;
};

type UpdateField = {
  column: "title" | "completed";
  value: string | boolean;
};

const TODO_COLUMNS = "id, title, completed, created_at";

const FILTER_CLAUSES: Record<TodoFilter, string> = {
  all: "",
  active: " AND completed = FALSE",
  completed: " AND completed = TRUE",
};

function toTodo(row: TodoRow): Todo {
  return {
    id: row.id,
    title: row.title,
    completed: row.completed,
    createdAt: row.created_at.toISOString(),
  };
}

function normalizeCompleted(value: unknown): boolean {
  if (typeof value !== "boolean") {
    throw new ValidationError("Completed must be true or false.");
  }
  return value;
}

/** Every function below scopes reads and writes to the authenticated owner (`userId`). */
export async function listTodos(userId: number, filter: TodoFilter = "all"): Promise<Todo[]> {
  if (!isTodoFilter(filter)) {
    throw new ValidationError("Filter must be one of: all, active, completed.");
  }

  await ensureSchema();
  const result = await getPool().query<TodoRow>(
    `SELECT ${TODO_COLUMNS}
     FROM todos
     WHERE user_id = $1${FILTER_CLAUSES[filter]}
     ORDER BY created_at DESC, id DESC`,
    [userId],
  );
  return result.rows.map(toTodo);
}

export async function getTodoCounts(userId: number): Promise<TodoCounts> {
  await ensureSchema();
  const result = await getPool().query<TodoCountsRow>(
    `SELECT
       COUNT(*)::int AS total,
       COUNT(*) FILTER (WHERE completed = FALSE)::int AS active,
       COUNT(*) FILTER (WHERE completed = TRUE)::int AS completed
     FROM todos
     WHERE user_id = $1`,
    [userId],
  );
  const row = result.rows[0];
  return {
    total: row?.total ?? 0,
    active: row?.active ?? 0,
    completed: row?.completed ?? 0,
  };
}

export async function getTodo(userId: number, id: number): Promise<Todo | null> {
  const todoId = parseTodoId(id);
  if (todoId === null) {
    return null;
  }

  await ensureSchema();
  const result = await getPool().query<TodoRow>(
    `SELECT ${TODO_COLUMNS} FROM todos WHERE id = $1 AND user_id = $2`,
    [todoId, userId],
  );
  const row = result.rows[0];
  return row ? toTodo(row) : null;
}

export async function createTodo(userId: number, title: string): Promise<Todo> {
  const normalizedTitle = normalizeTitle(title);

  await ensureSchema();
  const result = await getPool().query<TodoRow>(
    `INSERT INTO todos (user_id, title) VALUES ($1, $2) RETURNING ${TODO_COLUMNS}`,
    [userId, normalizedTitle],
  );
  const row = result.rows[0];
  if (!row) {
    throw new Error("The todo could not be created.");
  }
  return toTodo(row);
}

export async function updateTodo(
  userId: number,
  id: number,
  patch: UpdateTodoPatch,
): Promise<Todo | null> {
  const todoId = parseTodoId(id);
  if (todoId === null) {
    return null;
  }

  // Column names come only from the fixed literals below; values are parameterized.
  const fields: UpdateField[] = [
    ...(patch.title !== undefined
      ? [{ column: "title" as const, value: normalizeTitle(patch.title) }]
      : []),
    ...(patch.completed !== undefined
      ? [{ column: "completed" as const, value: normalizeCompleted(patch.completed) }]
      : []),
  ];
  if (fields.length === 0) {
    throw new ValidationError("Provide at least one of title or completed.");
  }

  const assignments = fields.map((field, index) => `${field.column} = $${index + 1}`);
  const idPlaceholder = fields.length + 1;
  const userPlaceholder = fields.length + 2;
  const values = [...fields.map((field) => field.value), todoId, userId];

  await ensureSchema();
  const result = await getPool().query<TodoRow>(
    `UPDATE todos
     SET ${assignments.join(", ")}
     WHERE id = $${idPlaceholder} AND user_id = $${userPlaceholder}
     RETURNING ${TODO_COLUMNS}`,
    values,
  );
  const row = result.rows[0];
  return row ? toTodo(row) : null;
}

export async function deleteTodo(userId: number, id: number): Promise<boolean> {
  const todoId = parseTodoId(id);
  if (todoId === null) {
    return false;
  }

  await ensureSchema();
  const result = await getPool().query("DELETE FROM todos WHERE id = $1 AND user_id = $2", [
    todoId,
    userId,
  ]);
  return (result.rowCount ?? 0) > 0;
}

export async function clearCompleted(userId: number): Promise<number> {
  await ensureSchema();
  const result = await getPool().query(
    "DELETE FROM todos WHERE user_id = $1 AND completed = TRUE",
    [userId],
  );
  return result.rowCount ?? 0;
}
