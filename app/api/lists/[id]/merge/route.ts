import { apiErrorResponse, jsonError, readJsonObject } from "@/lib/http";
import {
  INVALID_ID_ERROR,
  LIST_NOT_FOUND_ERROR,
  listConflictResponse,
  listStateResponse,
  parseRequiredIfMatch,
  requireListRequestAuth,
  scopeUserIdFor,
} from "@/lib/list-http";
import { parsePositiveListId } from "@/lib/list-params";
import { mergeListIntoList } from "@/lib/lists";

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
    const ifMatch = parseRequiredIfMatch(request, body);
    if (!ifMatch.ok || ifMatch.value === undefined) {
      return jsonError(ifMatch.error ?? "If-Match precondition is required.", 400);
    }

    const result = await mergeListIntoList(
      sourceId,
      targetId,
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
          return jsonError("Cannot merge a list into itself.", 400);
        case "empty_source":
          return jsonError("Source list is empty.", 400);
      }
    }
    return listStateResponse(result.target);
  } catch (error) {
    return apiErrorResponse(error, "POST /api/lists/[id]/merge");
  }
}
