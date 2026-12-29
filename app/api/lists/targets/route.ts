import { apiErrorResponse } from "@/lib/http";
import { listSummariesGet } from "@/lib/list-http";

/** Lean, session-authenticated list search for the editor's target picker. */
export async function GET(request: Request): Promise<Response> {
  try {
    return await listSummariesGet(request, { targets: true });
  } catch (error) {
    return apiErrorResponse(error, "GET /api/lists/targets");
  }
}
