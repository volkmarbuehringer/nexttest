import { getUserFromRequest } from "@/lib/auth";
import { AUTH_REQUIRED_ERROR, apiErrorResponse, jsonError, readJsonObject } from "@/lib/http";
import { isSameOriginRequest, ORIGIN_REJECTED_ERROR } from "@/lib/list-http";
import { createTodo, getTodoCounts, listTodos } from "@/lib/todos";
import { TODO_FILTERS } from "@/lib/types";
import { isTodoFilter } from "@/lib/validation";

const INVALID_FILTER_ERROR = `Filter must be one of: ${TODO_FILTERS.join(", ")}.`;

export async function GET(request: Request): Promise<Response> {
  try {
    const user = await getUserFromRequest(request);
    if (!user) {
      return jsonError(AUTH_REQUIRED_ERROR, 401);
    }

    const filterParam = new URL(request.url).searchParams.get("filter");
    const filter = filterParam ?? "all";
    if (!isTodoFilter(filter)) {
      return jsonError(INVALID_FILTER_ERROR, 400);
    }

    const [todos, counts] = await Promise.all([
      listTodos(user.id, filter),
      getTodoCounts(user.id),
    ]);
    return Response.json({ todos, counts });
  } catch (error) {
    return apiErrorResponse(error, "GET /api/todos");
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    const user = await getUserFromRequest(request);
    if (!user) {
      return jsonError(AUTH_REQUIRED_ERROR, 401);
    }
    if (!isSameOriginRequest(request)) {
      return jsonError(ORIGIN_REJECTED_ERROR, 403);
    }

    const parsed = await readJsonObject(request);
    if (!parsed.ok) {
      return jsonError(parsed.error, 400);
    }

    const title = parsed.body.title;
    if (typeof title !== "string") {
      return jsonError("Title is required.", 400);
    }

    const todo = await createTodo(user.id, title);
    return Response.json({ todo }, { status: 201 });
  } catch (error) {
    return apiErrorResponse(error, "POST /api/todos");
  }
}
