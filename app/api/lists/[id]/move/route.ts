import { jsonError } from "@/lib/http";
import {
  LIST_NOT_FOUND_ERROR,
  listConflictResponse,
} from "@/lib/list-http";
import { handleListMutation, type RouteContext } from "@/lib/list-route";
import { parsePositiveListId } from "@/lib/list-params";
import { toListState } from "@/lib/list-types";
import { moveItemBetweenLists } from "@/lib/lists";

export function POST(request: Request, context: RouteContext): Promise<Response> {
  return handleListMutation(
    { request, context, logLabel: "POST /api/lists/[id]/move" },
    async ({ scopeUserId, id: sourceId, body, requireIfMatch }) => {
      const targetId =
        typeof body.targetId === "number" ? parsePositiveListId(body.targetId) : null;
      if (targetId === null) {
        return jsonError("Invalid target ID.", 400);
      }
      if (typeof body.itemId !== "string") {
        return jsonError("Item id must be a string.", 400);
      }
      const ifMatch = requireIfMatch();
      if (!ifMatch.ok) return ifMatch.response;

      const result = await moveItemBetweenLists(
        sourceId,
        targetId,
        body.itemId,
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
            return jsonError("Cannot move an item into its own list.", 400);
          case "item_not_found":
            return jsonError("Item not found in source list.", 400);
        }
      }
      return Response.json({
        source: toListState(result.source),
        target: toListState(result.target),
      });
    },
  );
}
