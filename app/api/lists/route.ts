import { apiErrorResponse, jsonError, readJsonObject } from "@/lib/http";
import { listSummariesGet, requireListRequestAuth } from "@/lib/list-http";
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

export async function POST(request: Request): Promise<Response> {
  try {
    const auth = await requireListRequestAuth(request, { mutation: true });
    if (!auth.ok) return auth.response;

    const parsed = await readJsonObject(request);
    if (!parsed.ok) {
      return jsonError(parsed.error, 400);
    }
    const input = parseListCreateInput(parsed.body);
    if (!input.ok) {
      return jsonError(input.error, 400);
    }

    const row = await createList(input.value, auth.user.id);
    return Response.json(toListState(row), {
      status: 201,
      headers: {
        Location: `/api/lists/${row.id}`,
        ETag: String(row.updated_at),
      },
    });
  } catch (error) {
    return apiErrorResponse(error, "POST /api/lists");
  }
}
