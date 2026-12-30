import { getUserFromRequest } from "@/lib/auth";
import { AUTH_REQUIRED_ERROR, apiErrorResponse, jsonError, readJsonObject } from "@/lib/http";
import { isSameOriginRequest, ORIGIN_REJECTED_ERROR } from "@/lib/list-http";
import { deleteTodo, getTodo, updateTodo } from "@/lib/todos";
import type { UpdateTodoPatch } from "@/lib/types";
import { parseTodoId } from "@/lib/validation";

interface RouteContext {
  params: Promise<{ id: string }>;
}

const INVALID_ID_ERROR = "Invalid todo id.";
const NOT_FOUND_ERROR = "Todo not found.";

export async function GET(request: Request, context: RouteContext): Promise<Response> {
  try {
    const user = await getUserFromRequest(request);
    if (!user) {
      return jsonError(AUTH_REQUIRED_ERROR, 401);
    }

    const { id } = await context.params;
    const todoId = parseTodoId(id);
    if (todoId === null) {
      return jsonError(INVALID_ID_ERROR, 400);
    }

    const todo = await getTodo(user.id, todoId);
    if (!todo) {
      return jsonError(NOT_FOUND_ERROR, 404);
    }
    return Response.json({ todo });
  } catch (error) {
    return apiErrorResponse(error, "GET /api/todos/[id]");
  }
}

export async function PATCH(request: Request, context: RouteContext): Promise<Response> {
  try {
    const user = await getUserFromRequest(request);
    if (!user) {
      return jsonError(AUTH_REQUIRED_ERROR, 401);
    }
    if (!isSameOriginRequest(request)) {
      return jsonError(ORIGIN_REJECTED_ERROR, 403);
    }

    const { id } = await context.params;
    const todoId = parseTodoId(id);
    if (todoId === null) {
      return jsonError(INVALID_ID_ERROR, 400);
    }

    const parsed = await readJsonObject(request);
    if (!parsed.ok) {
      return jsonError(parsed.error, 400);
    }

    const body = parsed.body;
    const hasTitle = Object.hasOwn(body, "title");
    const hasCompleted = Object.hasOwn(body, "completed");
    if (!hasTitle && !hasCompleted) {
      return jsonError("Provide at least one of title or completed.", 400);
    }
    if (hasTitle && typeof body.title !== "string") {
      return jsonError("Title must be a string.", 400);
    }
    if (hasCompleted && typeof body.completed !== "boolean") {
      return jsonError("Completed must be true or false.", 400);
    }

    const patch: UpdateTodoPatch = {
      ...(typeof body.title === "string" ? { title: body.title } : {}),
      ...(typeof body.completed === "boolean" ? { completed: body.completed } : {}),
    };

    const todo = await updateTodo(user.id, todoId, patch);
    if (!todo) {
      return jsonError(NOT_FOUND_ERROR, 404);
    }
    return Response.json({ todo });
  } catch (error) {
    return apiErrorResponse(error, "PATCH /api/todos/[id]");
  }
}

export async function DELETE(request: Request, context: RouteContext): Promise<Response> {
  try {
    const user = await getUserFromRequest(request);
    if (!user) {
      return jsonError(AUTH_REQUIRED_ERROR, 401);
    }
    if (!isSameOriginRequest(request)) {
      return jsonError(ORIGIN_REJECTED_ERROR, 403);
    }

    const { id } = await context.params;
    const todoId = parseTodoId(id);
    if (todoId === null) {
      return jsonError(INVALID_ID_ERROR, 400);
    }

    const deleted = await deleteTodo(user.id, todoId);
    if (!deleted) {
      return jsonError(NOT_FOUND_ERROR, 404);
    }
    return new Response(null, { status: 204 });
  } catch (error) {
    return apiErrorResponse(error, "DELETE /api/todos/[id]");
  }
}
