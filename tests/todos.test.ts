import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  clearCompleted,
  createTodo,
  deleteTodo,
  getTodo,
  getTodoCounts,
  listTodos,
  updateTodo,
  ValidationError,
} from "@/lib/todos";
import type { AuthUser, TodoFilter } from "@/lib/types";
import { MAX_TITLE_LENGTH, MAX_TODO_ID } from "@/lib/validation";
import { closeTestPool, getSeededUser, resetTodosTable } from "./helpers/database";

let user: AuthUser;
let admin: AuthUser;

beforeEach(async () => {
  await resetTodosTable();
  user = await getSeededUser("user");
  admin = await getSeededUser("admin");
});

afterAll(async () => {
  await closeTestPool();
});

describe("createTodo", () => {
  it("creates a todo for its owner with a trimmed title and defaults", async () => {
    const todo = await createTodo(user.id, "  Buy milk  ");

    expect(todo.id).toBe(1);
    expect(todo.title).toBe("Buy milk");
    expect(todo.completed).toBe(false);
    expect(Number.isNaN(Date.parse(todo.createdAt))).toBe(false);
    expect(await getTodo(user.id, todo.id)).toEqual(todo);
  });

  it("assigns increasing ids", async () => {
    const first = await createTodo(user.id, "First");
    const second = await createTodo(user.id, "Second");
    expect([first.id, second.id]).toEqual([1, 2]);
  });

  it("rejects empty and whitespace-only titles", async () => {
    await expect(createTodo(user.id, "")).rejects.toThrow("Title cannot be empty.");
    await expect(createTodo(user.id, "   ")).rejects.toThrow(ValidationError);
  });

  it("rejects titles longer than 200 characters and accepts exactly 200", async () => {
    await expect(createTodo(user.id, "a".repeat(MAX_TITLE_LENGTH + 1))).rejects.toThrow(
      `Title must be ${MAX_TITLE_LENGTH} characters or fewer.`,
    );
    expect(await getTodoCounts(user.id)).toEqual({ total: 0, active: 0, completed: 0 });

    const longest = await createTodo(user.id, "a".repeat(MAX_TITLE_LENGTH));
    expect(longest.title).toHaveLength(MAX_TITLE_LENGTH);
  });
});

describe("getTodo", () => {
  it("returns a todo by id for its owner", async () => {
    const created = await createTodo(user.id, "Read a book");
    expect(await getTodo(user.id, created.id)).toEqual(created);
  });

  it("returns null for missing or invalid ids", async () => {
    expect(await getTodo(user.id, 999)).toBeNull();
    expect(await getTodo(user.id, 0)).toBeNull();
    expect(await getTodo(user.id, -5)).toBeNull();
    expect(await getTodo(user.id, 1.5)).toBeNull();
    expect(await getTodo(user.id, MAX_TODO_ID + 1)).toBeNull();
  });
});

describe("listTodos", () => {
  it("returns the owner's todos newest first", async () => {
    const first = await createTodo(user.id, "First");
    const second = await createTodo(user.id, "Second");
    const third = await createTodo(user.id, "Third");

    const todos = await listTodos(user.id);
    expect(todos.map((todo) => todo.id)).toEqual([third.id, second.id, first.id]);
  });

  it("filters by active and completed", async () => {
    const active = await createTodo(user.id, "Active");
    const done = await createTodo(user.id, "Done");
    const alsoActive = await createTodo(user.id, "Also active");
    await updateTodo(user.id, done.id, { completed: true });

    expect((await listTodos(user.id, "active")).map((todo) => todo.id)).toEqual([
      alsoActive.id,
      active.id,
    ]);
    expect((await listTodos(user.id, "completed")).map((todo) => todo.id)).toEqual([done.id]);
    expect(await listTodos(user.id, "all")).toHaveLength(3);
  });

  it("rejects an unsupported filter at runtime", async () => {
    await expect(listTodos(user.id, "archived" as TodoFilter)).rejects.toThrow(ValidationError);
  });
});

describe("getTodoCounts", () => {
  it("returns zero counts for an empty table", async () => {
    expect(await getTodoCounts(user.id)).toEqual({ total: 0, active: 0, completed: 0 });
  });

  it("counts total, active, and completed todos", async () => {
    const first = await createTodo(user.id, "One");
    await createTodo(user.id, "Two");
    await createTodo(user.id, "Three");
    await updateTodo(user.id, first.id, { completed: true });

    expect(await getTodoCounts(user.id)).toEqual({ total: 3, active: 2, completed: 1 });
  });
});

describe("updateTodo", () => {
  it("updates the title and trims it", async () => {
    const todo = await createTodo(user.id, "Old title");
    const updated = await updateTodo(user.id, todo.id, { title: "  New title  " });

    expect(updated).toMatchObject({ id: todo.id, title: "New title", completed: false });
    expect(await getTodo(user.id, todo.id)).toEqual(updated);
  });

  it("toggles completion and updates both fields in one call", async () => {
    const todo = await createTodo(user.id, "Task");

    const completed = await updateTodo(user.id, todo.id, { completed: true });
    expect(completed?.completed).toBe(true);

    const both = await updateTodo(user.id, todo.id, { title: "Renamed", completed: false });
    expect(both).toMatchObject({ title: "Renamed", completed: false });
  });

  it("returns null for missing or invalid ids", async () => {
    expect(await updateTodo(user.id, 999, { completed: true })).toBeNull();
    expect(await updateTodo(user.id, 0, { title: "Nope" })).toBeNull();
    expect(await updateTodo(user.id, -1, { title: "Nope" })).toBeNull();
  });

  it("rejects empty patches and invalid field values", async () => {
    const todo = await createTodo(user.id, "Task");

    await expect(updateTodo(user.id, todo.id, {})).rejects.toThrow(
      "Provide at least one of title or completed.",
    );
    await expect(updateTodo(user.id, todo.id, { title: "   " })).rejects.toThrow(
      "Title cannot be empty.",
    );
    await expect(
      updateTodo(user.id, todo.id, { title: "a".repeat(MAX_TITLE_LENGTH + 1) }),
    ).rejects.toThrow(ValidationError);
    await expect(
      updateTodo(user.id, todo.id, { completed: "yes" as unknown as boolean }),
    ).rejects.toThrow("Completed must be true or false.");

    expect(await getTodo(user.id, todo.id)).toEqual(todo);
  });
});

describe("deleteTodo", () => {
  it("deletes an existing todo and reports whether it existed", async () => {
    const todo = await createTodo(user.id, "Temporary");

    expect(await deleteTodo(user.id, todo.id)).toBe(true);
    expect(await getTodo(user.id, todo.id)).toBeNull();
    expect(await deleteTodo(user.id, todo.id)).toBe(false);
  });

  it("returns false for invalid ids", async () => {
    expect(await deleteTodo(user.id, 0)).toBe(false);
    expect(await deleteTodo(user.id, -3)).toBe(false);
    expect(await deleteTodo(user.id, 999)).toBe(false);
  });
});

describe("clearCompleted", () => {
  it("removes only the owner's completed todos and returns the count", async () => {
    const one = await createTodo(user.id, "One");
    const two = await createTodo(user.id, "Two");
    const three = await createTodo(user.id, "Three");
    await updateTodo(user.id, one.id, { completed: true });
    await updateTodo(user.id, three.id, { completed: true });

    expect(await clearCompleted(user.id)).toBe(2);
    expect(await clearCompleted(user.id)).toBe(0);
    expect((await listTodos(user.id)).map((todo) => todo.id)).toEqual([two.id]);
  });
});

describe("per-user isolation", () => {
  it("lists and counts only the given owner's todos", async () => {
    const userTodo = await createTodo(user.id, "User task");
    const adminTodo = await createTodo(admin.id, "Admin task");

    expect((await listTodos(user.id)).map((todo) => todo.id)).toEqual([userTodo.id]);
    expect((await listTodos(admin.id)).map((todo) => todo.id)).toEqual([adminTodo.id]);
    expect(await getTodoCounts(user.id)).toEqual({ total: 1, active: 1, completed: 0 });
    expect(await getTodoCounts(admin.id)).toEqual({ total: 1, active: 1, completed: 0 });
  });

  it("hides, cannot update, and cannot delete another owner's todo", async () => {
    const userTodo = await createTodo(user.id, "User task");

    expect(await getTodo(admin.id, userTodo.id)).toBeNull();
    expect(await updateTodo(admin.id, userTodo.id, { completed: true })).toBeNull();
    expect(await updateTodo(admin.id, userTodo.id, { title: "Hijacked" })).toBeNull();
    expect(await deleteTodo(admin.id, userTodo.id)).toBe(false);
    expect(await getTodo(user.id, userTodo.id)).toEqual(userTodo);
  });

  it("clears completed todos only for the given owner", async () => {
    const userDone = await createTodo(user.id, "User done");
    const adminDone = await createTodo(admin.id, "Admin done");
    await updateTodo(user.id, userDone.id, { completed: true });
    await updateTodo(admin.id, adminDone.id, { completed: true });

    expect(await clearCompleted(user.id)).toBe(1);
    expect(await listTodos(user.id)).toEqual([]);
    expect((await listTodos(admin.id)).map((todo) => todo.id)).toEqual([adminDone.id]);
    expect(await listTodos(admin.id, "completed")).toHaveLength(1);
  });
});
