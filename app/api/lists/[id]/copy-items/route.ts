import { jsonError } from "@/lib/http";
import {
  LIST_NOT_FOUND_ERROR,
  listConflictResponse,
} from "@/lib/list-http";
import { handleListMutation, type RouteContext } from "@/lib/list-route";
import { parsePositiveListId } from "@/lib/list-params";
import { parseItemIdsField } from "@/lib/list-validation";
import { toListState } from "@/lib/list-types";
import { copyItemsToList } from "@/lib/lists";

export function POST(request: Request, context: RouteContext): Promise<Response> {
  return handleListMutation(
    { request, context, logLabel: "POST /api/lists/[id]/copy-items" },
    async ({ scopeUserId, id: sourceId, body, requireIfMatch }) => {
      const targetId =
        typeof body.targetId === "number" ? parsePositiveListId(body.targetId) : null;
      if (targetId === null) {
        return jsonError("Invalid target ID.", 400);
      }
      const itemIds = parseItemIdsField(body.itemIds);
      if (!itemIds.ok) {
        return jsonError(itemIds.error, 400);
      }
      const ifMatch = requireIfMatch();
      if (!ifMatch.ok) return ifMatch.response;

      const result = await copyItemsToList(
        sourceId,
        targetId,
        itemIds.value,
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
            return jsonError("Cannot copy items into the same list.", 400);
          case "item_not_found":
            return jsonError("Selected items not found in source list.", 400);
        }
      }
      const state = toListState(result.target);
      return Response.json(
        { ...state, copied: result.copied },
        { headers: { ETag: String(result.target.updated_at) } },
      );
    },
  );
}
