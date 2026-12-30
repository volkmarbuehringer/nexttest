import { jsonError } from "@/lib/http";
import {
  LIST_NOT_FOUND_ERROR,
  listConflictResponse,
  listStateResponse,
} from "@/lib/list-http";
import {
  handleListMutation,
  handleListRead,
  type RouteContext,
} from "@/lib/list-route";
import { parseListPatchInput } from "@/lib/list-validation";
import { getListById, patchList, softDeleteList } from "@/lib/lists";
import { toListState } from "@/lib/list-types";

export function GET(request: Request, context: RouteContext): Promise<Response> {
  return handleListRead(request, context, "GET /api/lists/[id]", async ({ scopeUserId, id }) => {
    const row = await getListById(id, scopeUserId);
    if (!row) {
      return jsonError(LIST_NOT_FOUND_ERROR, 404);
    }
    return Response.json(toListState(row), {
      headers: { ETag: String(row.updated_at) },
    });
  });
}

export function PATCH(request: Request, context: RouteContext): Promise<Response> {
  return handleListMutation(
    { request, context, logLabel: "PATCH /api/lists/[id]" },
    async ({ scopeUserId, id, body, optionalIfMatch }) => {
      const input = parseListPatchInput(body);
      if (!input.ok) {
        return jsonError(input.error, 400);
      }
      const ifMatch = optionalIfMatch();
      if (!ifMatch.ok) return ifMatch.response;

      const result = await patchList(
        id,
        input.value,
        scopeUserId,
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
    },
  );
}

export function DELETE(request: Request, context: RouteContext): Promise<Response> {
  return handleListMutation(
    { request, context, logLabel: "DELETE /api/lists/[id]", parseBody: false },
    async ({ scopeUserId, id }) => {
      const deleted = await softDeleteList(id, scopeUserId);
      if (!deleted) {
        return jsonError(LIST_NOT_FOUND_ERROR, 404);
      }
      return Response.json({ deleted });
    },
  );
}
