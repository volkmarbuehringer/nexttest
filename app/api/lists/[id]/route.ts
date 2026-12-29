import { apiErrorResponse, jsonError, readJsonObject } from "@/lib/http";
import {
  INVALID_ID_ERROR,
  LIST_NOT_FOUND_ERROR,
  listConflictResponse,
  listStateResponse,
  parseOptionalIfMatch,
  requireListRequestAuth,
  scopeUserIdFor,
} from "@/lib/list-http";
import { parsePositiveListId } from "@/lib/list-params";
import { parseListPatchInput } from "@/lib/list-validation";
import { getListById, patchList, softDeleteList } from "@/lib/lists";
import { toListState } from "@/lib/list-types";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(request: Request, context: RouteContext): Promise<Response> {
  try {
    const auth = await requireListRequestAuth(request);
    if (!auth.ok) return auth.response;

    const { id } = await context.params;
    const listId = parsePositiveListId(id);
    if (listId === null) {
      return jsonError(INVALID_ID_ERROR, 400);
    }
    const row = await getListById(listId, scopeUserIdFor(auth.user));
    if (!row) {
      return jsonError(LIST_NOT_FOUND_ERROR, 404);
    }
    return Response.json(toListState(row), {
      headers: { ETag: String(row.updated_at) },
    });
  } catch (error) {
    return apiErrorResponse(error, "GET /api/lists/[id]");
  }
}

export async function PATCH(request: Request, context: RouteContext): Promise<Response> {
  try {
    const auth = await requireListRequestAuth(request, { mutation: true });
    if (!auth.ok) return auth.response;

    const { id } = await context.params;
    const listId = parsePositiveListId(id);
    if (listId === null) {
      return jsonError(INVALID_ID_ERROR, 400);
    }
    const parsed = await readJsonObject(request);
    if (!parsed.ok) {
      return jsonError(parsed.error, 400);
    }
    const input = parseListPatchInput(parsed.body);
    if (!input.ok) {
      return jsonError(input.error, 400);
    }
    const ifMatch = parseOptionalIfMatch(request, parsed.body);
    if (!ifMatch.ok) {
      return jsonError(ifMatch.error ?? "Invalid If-Match precondition.", 400);
    }

    const result = await patchList(
      listId,
      input.value,
      scopeUserIdFor(auth.user),
      ifMatch.value !== undefined ? { expectedUpdatedAt: ifMatch.value } : {},
    );
    if (!result.ok && result.reason === "not_found") {
      return jsonError(LIST_NOT_FOUND_ERROR, 404);
    }
    if (!result.ok && result.reason === "conflict") {
      return listConflictResponse(result.current);
    }
    if (!result.ok) {
      return jsonError(LIST_NOT_FOUND_ERROR, 404);
    }
    return listStateResponse(result.row);
  } catch (error) {
    return apiErrorResponse(error, "PATCH /api/lists/[id]");
  }
}

export async function DELETE(request: Request, context: RouteContext): Promise<Response> {
  try {
    const auth = await requireListRequestAuth(request, { mutation: true });
    if (!auth.ok) return auth.response;

    const { id } = await context.params;
    const listId = parsePositiveListId(id);
    if (listId === null) {
      return jsonError(INVALID_ID_ERROR, 400);
    }
    const deleted = await softDeleteList(listId, scopeUserIdFor(auth.user));
    if (!deleted) {
      return jsonError(LIST_NOT_FOUND_ERROR, 404);
    }
    return Response.json({ deleted });
  } catch (error) {
    return apiErrorResponse(error, "DELETE /api/lists/[id]");
  }
}
