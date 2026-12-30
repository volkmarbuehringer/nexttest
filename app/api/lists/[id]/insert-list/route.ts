import { jsonError } from "@/lib/http";
import {
  LIST_NOT_FOUND_ERROR,
  listConflictResponse,
  listStateResponse,
} from "@/lib/list-http";
import { handleListMutation, type RouteContext } from "@/lib/list-route";
import { parsePositiveListId } from "@/lib/list-params";
import { insertListIntoList } from "@/lib/lists";

export function POST(request: Request, context: RouteContext): Promise<Response> {
  return handleListMutation(
    { request, context, logLabel: "POST /api/lists/[id]/insert-list" },
    async ({ scopeUserId, id: targetId, body, requireIfMatch }) => {
      const sourceId =
        typeof body.sourceId === "number" ? parsePositiveListId(body.sourceId) : null;
      if (sourceId === null) {
        return jsonError("Invalid source list ID.", 400);
      }
      const ifMatch = requireIfMatch();
      if (!ifMatch.ok) return ifMatch.response;

      const result = await insertListIntoList(
        targetId,
        sourceId,
        scopeUserId,
        { expectedUpdatedAt: ifMatch.value },
      );
      if (!result.ok) {
        switch (result.reason) {
          case "not_found":
            return jsonError(LIST_NOT_FOUND_ERROR, 404);
          case "conflict":
            return listConflictResponse(result.current);
          case "same_list":
            return jsonError("Cannot insert a list into itself.", 400);
          case "empty_source":
            return jsonError("Source list is empty.", 400);
        }
      }
      return listStateResponse(result.target);
    },
  );
}
