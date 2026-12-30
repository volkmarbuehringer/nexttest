import { jsonError } from "@/lib/http";
import { LIST_NOT_FOUND_ERROR } from "@/lib/list-http";
import { handleListMutation, type RouteContext } from "@/lib/list-route";
import { restoreList } from "@/lib/lists";

export function POST(request: Request, context: RouteContext): Promise<Response> {
  return handleListMutation(
    { request, context, logLabel: "POST /api/lists/[id]/restore", parseBody: false },
    async ({ scopeUserId, id }) => {
      const result = await restoreList(id, scopeUserId);
      if (result === "not_found") {
        return jsonError(LIST_NOT_FOUND_ERROR, 404);
      }
      return Response.json({ restored: true, status: result });
    },
  );
}
