import { apiErrorResponse, jsonError } from "@/lib/http";
import { listSummariesGet } from "@/lib/list-http";
import { handleListMutation } from "@/lib/list-route";
import { parseListCreateInput } from "@/lib/list-validation";
import { toListState } from "@/lib/list-types";
import { createList } from "@/lib/lists";

export async function GET(request: Request): Promise<Response> {
  try {
    return await listSummariesGet(request);
  } catch (error) {
    return apiErrorResponse(error, "GET /api/lists");
  }
}

export function POST(request: Request): Promise<Response> {
  return handleListMutation(
    { request, logLabel: "POST /api/lists" },
    async ({ user, body }) => {
      const input = parseListCreateInput(body);
      if (!input.ok) {
        return jsonError(input.error, 400);
      }

      const row = await createList(input.value, user.id);
      return Response.json(toListState(row), {
        status: 201,
        headers: {
          Location: `/api/lists/${row.id}`,
          ETag: String(row.updated_at),
        },
      });
    },
  );
}
