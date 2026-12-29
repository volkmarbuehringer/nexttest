import { apiErrorResponse, jsonError } from "@/lib/http";
import {
  INVALID_ID_ERROR,
  LIST_NOT_FOUND_ERROR,
  requireListRequestAuth,
  scopeUserIdFor,
} from "@/lib/list-http";
import { parsePositiveListId } from "@/lib/list-params";
import { restoreList } from "@/lib/lists";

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
    const result = await restoreList(listId, scopeUserIdFor(auth.user));
    if (result === "not_found") {
      return jsonError(LIST_NOT_FOUND_ERROR, 404);
    }
    return Response.json({ restored: true, status: result });
  } catch (error) {
    return apiErrorResponse(error, "POST /api/lists/[id]/restore");
  }
}
