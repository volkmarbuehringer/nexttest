import { jsonError } from "@/lib/http";
import { LIST_NOT_FOUND_ERROR, listStateResponse } from "@/lib/list-http";
import { handleListMutation, type RouteContext } from "@/lib/list-route";
import { copyList } from "@/lib/lists";

export function POST(request: Request, context: RouteContext): Promise<Response> {
  return handleListMutation(
    { request, context, logLabel: "POST /api/lists/[id]/copy", parseBody: false },
    async ({ user, scopeUserId, id }) => {
      const row = await copyList(id, scopeUserId, user.id);
      if (!row) {
        return jsonError(LIST_NOT_FOUND_ERROR, 404);
      }
      const response = listStateResponse(row, 201);
      response.headers.set("Location", `/api/lists/${row.id}`);
      return response;
    },
  );
}
