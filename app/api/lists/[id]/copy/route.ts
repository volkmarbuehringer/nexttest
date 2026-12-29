import { apiErrorResponse, jsonError } from "@/lib/http";
import {
  INVALID_ID_ERROR,
  LIST_NOT_FOUND_ERROR,
  listStateResponse,
  requireListRequestAuth,
  scopeUserIdFor,
} from "@/lib/list-http";
import { parsePositiveListId } from "@/lib/list-params";
import { copyList } from "@/lib/lists";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function POST(request: Request, context: RouteContext): Promise<Response> {
  try {
    const auth = await requireListRequestAuth(request, { mutation: true });
    if (!auth.ok) return auth.response;

    const { id } = await context.params;
    const listId = parsePositiveListId(id);
    if (listId === null) {
      return jsonError(INVALID_ID_ERROR, 400);
    }
    const row = await copyList(listId, scopeUserIdFor(auth.user), auth.user.id);
    if (!row) {
      return jsonError(LIST_NOT_FOUND_ERROR, 404);
    }
    const response = listStateResponse(row, 201);
    response.headers.set("Location", `/api/lists/${row.id}`);
    return response;
  } catch (error) {
    return apiErrorResponse(error, "POST /api/lists/[id]/copy");
  }
}
