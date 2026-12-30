import { jsonError } from "@/lib/http";
import {
  LIST_NOT_FOUND_ERROR,
  listConflictResponse,
  listStateResponse,
} from "@/lib/list-http";
import { handleListMutation, type RouteContext } from "@/lib/list-route";
import { parsePositiveListId } from "@/lib/list-params";
import { mergeListIntoList } from "@/lib/lists";

export function POST(request: Request, context: RouteContext): Promise<Response> {
  return handleListMutation(
    { request, context, logLabel: "POST /api/lists/[id]/merge" },
    async ({ scopeUserId, id: sourceId, body, requireIfMatch }) => {
      const targetId =
        typeof body.targetId === "number" ? parsePositiveListId(body.targetId) : null;
      if (targetId === null) {
        return jsonError("Invalid target ID.", 400);
      }
      const ifMatch = requireIfMatch();
      if (!ifMatch.ok) return ifMatch.response;

      const result = await mergeListIntoList(
        sourceId,
        targetId,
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
            return jsonError("Cannot merge a list into itself.", 400);
          case "empty_source":
            return jsonError("Source list is empty.", 400);
        }
      }
      return listStateResponse(result.target);
    },
  );
}
