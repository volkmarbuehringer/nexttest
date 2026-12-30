import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  DELETE as deleteTodoRoute,
  GET as getTodoRoute,
  PATCH as patchTodoRoute,
} from "@/app/api/todos/[id]/route";
import { GET as getTodosRoute, POST as createTodoRoute } from "@/app/api/todos/route";
import { SESSION_COOKIE_NAME } from "@/lib/auth-constants";
import type { AuthUser, Todo, TodoCounts, UserRole } from "@/lib/types";
import { MAX_TITLE_LENGTH } from "@/lib/validation";
import {
  closeTestPool,
  createSessionCookie,
  getSeededUser,
  resetTodosTable,
} from "./helpers/database";

interface TodoEnvelope {
  todo: Todo;
}

interface TodoListEnvelope {
  todos: Todo[];
  counts: TodoCounts;
}

interface ErrorEnvelope {
  error: string;
}

interface Actor {
  user: AuthUser;
  cookie: string;
}

const BASE_URL = "http://localhost/api/todos";
const AUTH_REQUIRED = "Authentication required.";

let userActor: Actor;
let adminActor: Actor;

async function createActor(role: UserRole): Promise<Actor> {
  const user = await getSeededUser(role);
  return { user, cookie: await createSessionCookie(user.id) };
}

function headersFor(
  cookie: string | undefined,
  extra: Record<string, string> = {},
): Record<string, string> {
  return cookie ? { ...extra, Cookie: cookie } : extra;
}

function jsonRequest(url: string, method: string, body: unknown, cookie?: string): Request {
  return new Request(url, {
    method,
    headers: headersFor(cookie, { "Content-Type": "application/json" }),
    body: JSON.stringify(body),
  });
}

function rawRequest(url: string, method: string, body: string, cookie?: string): Request {
  return new Request(url, {
    method,
    headers: headersFor(cookie, { "Content-Type": "application/json" }),
    body,
  });
}

function getRequest(url: string, cookie?: string): Request {
  return new Request(url, { headers: headersFor(cookie) });
}

function deleteRequest(url: string, cookie?: string): Request {
  return new Request(url, { method: "DELETE", headers: headersFor(cookie) });
}

function idContext(id: string): { params: Promise<{ id: string }> } {
  return { params: Promise.resolve({ id }) };
}

async function createViaApi(title: string, actor: Actor = userActor): Promise<Todo> {
  const response = await createTodoRoute(jsonRequest(BASE_URL, "POST", { title }, actor.cookie));
  expect(response.status).toBe(201);
  const data: TodoEnvelope = await response.json();
  return data.todo;
}

async function expectError(response: Response, status: number): Promise<string> {
  expect(response.status).toBe(status);
  const data: ErrorEnvelope = await response.json();
  expect(typeof data.error).toBe("string");
  expect(data.error.length).toBeGreaterThan(0);
  return data.error;
}

async function readList(response: Response): Promise<TodoListEnvelope> {
  expect(response.status).toBe(200);
  return response.json();
}

beforeEach(async () => {
  await resetTodosTable();
  userActor = await createActor("user");
  adminActor = await createActor("admin");
});

afterAll(async () => {
  await closeTestPool();
});

describe("authentication", () => {
  it("rejects unauthenticated requests to every endpoint with 401", async () => {
    const created = await createViaApi("Owned todo");
    const url = `${BASE_URL}/${created.id}`;
    const context = idContext(String(created.id));

    const responses = [
      await getTodosRoute(getRequest(`${BASE_URL}?filter=bogus`)),
      await createTodoRoute(jsonRequest(BASE_URL, "POST", { title: "Nope" })),
      await getTodoRoute(getRequest(url), context),
      await patchTodoRoute(jsonRequest(url, "PATCH", { completed: true }), context),
      await deleteTodoRoute(deleteRequest(url), context),
    ];

    for (const response of responses) {
      expect(await expectError(response, 401)).toBe(AUTH_REQUIRED);
    }
  });

  it("rejects unknown or malformed session cookies with 401", async () => {
    const unknown = await getTodosRoute(
      getRequest(BASE_URL, `${SESSION_COOKIE_NAME}=not-a-real-token`),
    );
    expect(await expectError(unknown, 401)).toBe(AUTH_REQUIRED);

    const malformed = await getTodosRoute(
      getRequest(BASE_URL, `${SESSION_COOKIE_NAME}=%E0%A4%A`),
    );
    expect(await expectError(malformed, 401)).toBe(AUTH_REQUIRED);
  });
});

describe("GET /api/todos", () => {
  it("returns an empty list and zero counts when the user has no todos", async () => {
    const data = await readList(await getTodosRoute(getRequest(BASE_URL, userActor.cookie)));

    expect(data).toEqual({
      todos: [],
      counts: { total: 0, active: 0, completed: 0 },
    });
  });

  it("lists the user's todos newest first and supports filters", async () => {
    const first = await createViaApi("First");
    const second = await createViaApi("Second");
    const third = await createViaApi("Third");

    const toggled = await patchTodoRoute(
      jsonRequest(`${BASE_URL}/${second.id}`, "PATCH", { completed: true }, userActor.cookie),
      idContext(String(second.id)),
    );
    expect(toggled.status).toBe(200);

    const all = await readList(await getTodosRoute(getRequest(BASE_URL, userActor.cookie)));
    expect(all.todos.map((todo) => todo.id)).toEqual([third.id, second.id, first.id]);
    expect(all.counts).toEqual({ total: 3, active: 2, completed: 1 });

    const active = await readList(
      await getTodosRoute(getRequest(`${BASE_URL}?filter=active`, userActor.cookie)),
    );
    expect(active.todos.map((todo) => todo.id)).toEqual([third.id, first.id]);
    expect(active.counts).toEqual({ total: 3, active: 2, completed: 1 });

    const completed = await readList(
      await getTodosRoute(getRequest(`${BASE_URL}?filter=completed`, userActor.cookie)),
    );
    expect(completed.todos.map((todo) => todo.id)).toEqual([second.id]);
    expect(completed.counts).toEqual({ total: 3, active: 2, completed: 1 });
  });

  it("rejects an unknown or empty filter with 400", async () => {
    const unknown = await getTodosRoute(
      getRequest(`${BASE_URL}?filter=archived`, userActor.cookie),
    );
    expect(await expectError(unknown, 400)).toBe("Filter must be one of: all, active, completed.");

    const empty = await getTodosRoute(getRequest(`${BASE_URL}?filter=`, userActor.cookie));
    expect(await expectError(empty, 400)).toBe("Filter must be one of: all, active, completed.");
  });
});

describe("POST /api/todos", () => {
  it("creates a todo for the signed-in user with a trimmed title and returns 201", async () => {
    const response = await createTodoRoute(
      jsonRequest(BASE_URL, "POST", { title: "  Write tests  " }, userActor.cookie),
    );

    expect(response.status).toBe(201);
    const data: TodoEnvelope = await response.json();
    expect(data.todo).toMatchObject({ id: 1, title: "Write tests", completed: false });
    expect(Number.isNaN(Date.parse(data.todo.createdAt))).toBe(false);

    const list = await readList(await getTodosRoute(getRequest(BASE_URL, userActor.cookie)));
    expect(list.todos).toEqual([data.todo]);
  });

  it("accepts a title of exactly 200 characters", async () => {
    const title = "a".repeat(MAX_TITLE_LENGTH);
    const response = await createTodoRoute(
      jsonRequest(BASE_URL, "POST", { title }, userActor.cookie),
    );

    expect(response.status).toBe(201);
    const data: TodoEnvelope = await response.json();
    expect(data.todo.title).toBe(title);
  });

  it("rejects an empty, whitespace-only, or too-long title with 400", async () => {
    const empty = await createTodoRoute(
      jsonRequest(BASE_URL, "POST", { title: "" }, userActor.cookie),
    );
    expect(await expectError(empty, 400)).toBe("Title cannot be empty.");

    const whitespace = await createTodoRoute(
      jsonRequest(BASE_URL, "POST", { title: "   " }, userActor.cookie),
    );
    expect(await expectError(whitespace, 400)).toBe("Title cannot be empty.");

    const tooLong = await createTodoRoute(
      jsonRequest(
        BASE_URL,
        "POST",
        { title: "a".repeat(MAX_TITLE_LENGTH + 1) },
        userActor.cookie,
      ),
    );
    expect(await expectError(tooLong, 400)).toBe(
      `Title must be ${MAX_TITLE_LENGTH} characters or fewer.`,
    );

    const list = await readList(await getTodosRoute(getRequest(BASE_URL, userActor.cookie)));
    expect(list.todos).toEqual([]);
  });

  it("rejects a missing or non-string title with 400", async () => {
    const missing = await createTodoRoute(
      jsonRequest(BASE_URL, "POST", {}, userActor.cookie),
    );
    expect(await expectError(missing, 400)).toBe("Title is required.");

    const numeric = await createTodoRoute(
      jsonRequest(BASE_URL, "POST", { title: 123 }, userActor.cookie),
    );
    expect(await expectError(numeric, 400)).toBe("Title is required.");

    const nullTitle = await createTodoRoute(
      jsonRequest(BASE_URL, "POST", { title: null }, userActor.cookie),
    );
    expect(await expectError(nullTitle, 400)).toBe("Title is required.");
  });

  it("rejects malformed JSON and non-object bodies with 400", async () => {
    const malformed = await createTodoRoute(
      rawRequest(BASE_URL, "POST", "{not json", userActor.cookie),
    );
    expect(await expectError(malformed, 400)).toBe("Request body must be valid JSON.");

    const arrayBody = await createTodoRoute(
      jsonRequest(BASE_URL, "POST", ["Buy milk"], userActor.cookie),
    );
    expect(await expectError(arrayBody, 400)).toBe("Request body must be a JSON object.");

    const nullBody = await createTodoRoute(
      jsonRequest(BASE_URL, "POST", null, userActor.cookie),
    );
    expect(await expectError(nullBody, 400)).toBe("Request body must be a JSON object.");
  });
});

describe("GET /api/todos/[id]", () => {
  it("returns a todo by id for its owner", async () => {
    const created = await createViaApi("Read me");
    const response = await getTodoRoute(
      getRequest(`${BASE_URL}/${created.id}`, userActor.cookie),
      idContext(String(created.id)),
    );

    expect(response.status).toBe(200);
    const data: TodoEnvelope = await response.json();
    expect(data.todo).toEqual(created);
  });

  it("returns 404 for a missing id", async () => {
    const response = await getTodoRoute(
      getRequest(`${BASE_URL}/999`, userActor.cookie),
      idContext("999"),
    );
    expect(await expectError(response, 404)).toBe("Todo not found.");
  });

  it("returns 400 for invalid ids", async () => {
    for (const id of ["abc", "0", "-1", "1.5", "01", "2147483648"]) {
      const response = await getTodoRoute(
        getRequest(`${BASE_URL}/${id}`, userActor.cookie),
        idContext(id),
      );
      expect(await expectError(response, 400)).toBe("Invalid todo id.");
    }
  });
});

describe("PATCH /api/todos/[id]", () => {
  it("updates title, completed, and both fields", async () => {
    const created = await createViaApi("Original");
    const url = `${BASE_URL}/${created.id}`;
    const context = idContext(String(created.id));

    const renamedResponse = await patchTodoRoute(
      jsonRequest(url, "PATCH", { title: "  Renamed  " }, userActor.cookie),
      context,
    );
    expect(renamedResponse.status).toBe(200);
    const renamed: TodoEnvelope = await renamedResponse.json();
    expect(renamed.todo).toMatchObject({ id: created.id, title: "Renamed", completed: false });

    const completedResponse = await patchTodoRoute(
      jsonRequest(url, "PATCH", { completed: true }, userActor.cookie),
      context,
    );
    expect(completedResponse.status).toBe(200);
    const completed: TodoEnvelope = await completedResponse.json();
    expect(completed.todo).toMatchObject({ id: created.id, title: "Renamed", completed: true });

    const bothResponse = await patchTodoRoute(
      jsonRequest(url, "PATCH", { title: "Final", completed: false }, userActor.cookie),
      context,
    );
    expect(bothResponse.status).toBe(200);
    const both: TodoEnvelope = await bothResponse.json();
    expect(both.todo).toMatchObject({ id: created.id, title: "Final", completed: false });

    const persisted = await getTodoRoute(getRequest(url, userActor.cookie), context);
    const persistedData: TodoEnvelope = await persisted.json();
    expect(persistedData.todo).toEqual(both.todo);
  });

  it("returns 404 for a missing todo and 400 for an invalid id", async () => {
    const missing = await patchTodoRoute(
      jsonRequest(`${BASE_URL}/999`, "PATCH", { completed: true }, userActor.cookie),
      idContext("999"),
    );
    expect(await expectError(missing, 404)).toBe("Todo not found.");

    const invalid = await patchTodoRoute(
      jsonRequest(`${BASE_URL}/abc`, "PATCH", { completed: true }, userActor.cookie),
      idContext("abc"),
    );
    expect(await expectError(invalid, 400)).toBe("Invalid todo id.");
  });

  it("rejects malformed bodies and invalid field values with 400", async () => {
    const created = await createViaApi("Task");
    const url = `${BASE_URL}/${created.id}`;
    const context = idContext(String(created.id));
    const cookie = userActor.cookie;

    const malformed = await patchTodoRoute(rawRequest(url, "PATCH", "{oops", cookie), context);
    expect(await expectError(malformed, 400)).toBe("Request body must be valid JSON.");

    const arrayBody = await patchTodoRoute(jsonRequest(url, "PATCH", [], cookie), context);
    expect(await expectError(arrayBody, 400)).toBe("Request body must be a JSON object.");

    const empty = await patchTodoRoute(jsonRequest(url, "PATCH", {}, cookie), context);
    expect(await expectError(empty, 400)).toBe("Provide at least one of title or completed.");

    const numericTitle = await patchTodoRoute(
      jsonRequest(url, "PATCH", { title: 42 }, cookie),
      context,
    );
    expect(await expectError(numericTitle, 400)).toBe("Title must be a string.");

    const wrongCompleted = await patchTodoRoute(
      jsonRequest(url, "PATCH", { completed: "yes" }, cookie),
      context,
    );
    expect(await expectError(wrongCompleted, 400)).toBe("Completed must be true or false.");

    const blankTitle = await patchTodoRoute(
      jsonRequest(url, "PATCH", { title: "   " }, cookie),
      context,
    );
    expect(await expectError(blankTitle, 400)).toBe("Title cannot be empty.");

    const longTitle = await patchTodoRoute(
      jsonRequest(url, "PATCH", { title: "a".repeat(MAX_TITLE_LENGTH + 1) }, cookie),
      context,
    );
    expect(await expectError(longTitle, 400)).toBe(
      `Title must be ${MAX_TITLE_LENGTH} characters or fewer.`,
    );

    const getResponse = await getTodoRoute(getRequest(url, cookie), context);
    const data: TodoEnvelope = await getResponse.json();
    expect(data.todo).toEqual(created);
  });
});

describe("DELETE /api/todos/[id]", () => {
  it("deletes a todo and returns 204 with no body", async () => {
    const created = await createViaApi("Delete me");
    const url = `${BASE_URL}/${created.id}`;
    const context = idContext(String(created.id));

    const response = await deleteTodoRoute(deleteRequest(url, userActor.cookie), context);
    expect(response.status).toBe(204);
    expect(await response.text()).toBe("");

    const getResponse = await getTodoRoute(getRequest(url, userActor.cookie), context);
    expect(await expectError(getResponse, 404)).toBe("Todo not found.");
  });

  it("returns 404 when deleting a missing todo", async () => {
    const response = await deleteTodoRoute(
      deleteRequest(`${BASE_URL}/999`, userActor.cookie),
      idContext("999"),
    );
    expect(await expectError(response, 404)).toBe("Todo not found.");
  });

  it("returns 400 for invalid ids", async () => {
    for (const id of ["abc", "0", "-1", "1.5", "2147483648"]) {
      const response = await deleteTodoRoute(
        deleteRequest(`${BASE_URL}/${id}`, userActor.cookie),
        idContext(id),
      );
      expect(await expectError(response, 400)).toBe("Invalid todo id.");
    }
  });
});

describe("per-user isolation", () => {
  it("keeps lists and counts scoped to the session's user", async () => {
    const userTodo = await createViaApi("User todo");
    const adminTodo = await createViaApi("Admin todo", adminActor);

    const userList = await readList(
      await getTodosRoute(getRequest(BASE_URL, userActor.cookie)),
    );
    expect(userList.todos).toEqual([userTodo]);
    expect(userList.counts).toEqual({ total: 1, active: 1, completed: 0 });

    const adminList = await readList(
      await getTodosRoute(getRequest(BASE_URL, adminActor.cookie)),
    );
    expect(adminList.todos).toEqual([adminTodo]);
    expect(adminList.counts).toEqual({ total: 1, active: 1, completed: 0 });
  });

  it("returns 404 when one user tries to read, patch, or delete another user's todo", async () => {
    const adminTodo = await createViaApi("Admin todo", adminActor);
    const url = `${BASE_URL}/${adminTodo.id}`;
    const context = idContext(String(adminTodo.id));

    expect(
      await expectError(
        await getTodoRoute(getRequest(url, userActor.cookie), context),
        404,
      ),
    ).toBe("Todo not found.");

    expect(
      await expectError(
        await patchTodoRoute(
          jsonRequest(url, "PATCH", { completed: true }, userActor.cookie),
          context,
        ),
        404,
      ),
    ).toBe("Todo not found.");

    expect(
      await expectError(
        await deleteTodoRoute(deleteRequest(url, userActor.cookie), context),
        404,
      ),
    ).toBe("Todo not found.");

    const adminResponse = await getTodoRoute(getRequest(url, adminActor.cookie), context);
    expect(adminResponse.status).toBe(200);
    const data: TodoEnvelope = await adminResponse.json();
    expect(data.todo).toEqual(adminTodo);
  });
});

describe("todo mutation guards", () => {
  it("rejects non-JSON content types and oversized bodies", async () => {
    const textPlain = await createTodoRoute(
      new Request(BASE_URL, {
        method: "POST",
        headers: headersFor(userActor.cookie, { "Content-Type": "text/plain" }),
        body: JSON.stringify({ title: "x" }),
      }),
    );
    expect(await expectError(textPlain, 400)).toBe("Content-Type must be application/json.");

    const tooLarge = await createTodoRoute(
      jsonRequest(BASE_URL, "POST", { title: "x".repeat(300_000) }, userActor.cookie),
    );
    expect(await expectError(tooLarge, 400)).toBe("Request body is too large.");
  });

  it("rejects cross-origin create, patch, and delete requests", async () => {
    const crossSiteHeaders = {
      "Content-Type": "application/json",
      Origin: "https://evil.example",
      "Sec-Fetch-Site": "cross-site",
    };
    const create = await createTodoRoute(
      new Request(BASE_URL, {
        method: "POST",
        headers: headersFor(userActor.cookie, crossSiteHeaders),
        body: JSON.stringify({ title: "Forged" }),
      }),
    );
    expect(await expectError(create, 403)).toBe("Cross-origin request rejected.");

    const todo = await createViaApi("Legit");
    const context = idContext(String(todo.id));
    const patch = await patchTodoRoute(
      new Request(`${BASE_URL}/${todo.id}`, {
        method: "PATCH",
        headers: headersFor(userActor.cookie, crossSiteHeaders),
        body: JSON.stringify({ completed: true }),
      }),
      context,
    );
    expect(await expectError(patch, 403)).toBe("Cross-origin request rejected.");

    const deleteResponse = await deleteTodoRoute(
      new Request(`${BASE_URL}/${todo.id}`, {
        method: "DELETE",
        headers: headersFor(userActor.cookie, {
          Origin: "https://evil.example",
          "Sec-Fetch-Site": "cross-site",
        }),
      }),
      context,
    );
    expect(await expectError(deleteResponse, 403)).toBe("Cross-origin request rejected.");
  });
});
