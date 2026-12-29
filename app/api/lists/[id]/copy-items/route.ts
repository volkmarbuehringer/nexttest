import { apiErrorResponse, jsonError, readJsonObject } from "@/lib/http";
import {
  INVALID_ID_ERROR,
  LIST_NOT_FOUND_ERROR,
  listConflictResponse,
  parseRequiredIfMatch,
  requireListRequestAuth,
  scopeUserIdFor,
} from "@/lib/list-http";
import { parsePositiveListId } from "@/lib/list-params";
import { parseItemIdsField } from "@/lib/list-validation";
import { toListState } from "@/lib/list-types";
import { copyItemsToList } from "@/lib/lists";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function POST(request: Request, context: RouteContext): Promise<Response> {
  try {
    const auth = await requireListRequestAuth(request, { mutation: true });
    if (!auth.ok) return auth.response;

    const { id } = await context.params;
    const sourceId = parsePositiveListId(id);
    if (sourceId === null) {
      return jsonError(INVALID_ID_ERROR, 400);
    }
    const parsed = await readJsonObject(request);
    if (!parsed.ok) {
      return jsonError(parsed.error, 400);
    }
    const body = parsed.body;
    const targetId =
      typeof body.targetId === "number" ? parsePositiveListId(body.targetId) : null;
    if (targetId === null) {
      return jsonError("Invalid target ID.", 400);
    }
    const itemIds = parseItemIdsField(body.itemIds);
    if (!itemIds.ok) {
      return jsonError(itemIds.error, 400);
    }
    const ifMatch = parseRequiredIfMatch(request, body);
    if (!ifMatch.ok || ifMatch.value === undefined) {
      return jsonError(ifMatch.error ?? "If-Match precondition is required.", 400);
    }

    const result = await copyItemsToList(
      sourceId,
      targetId,
      itemIds.value,
      scopeUserIdFor(auth.user),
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
  } catch (error) {
    return apiErrorResponse(error, "POST /api/lists/[id]/copy-items");
  }
}
