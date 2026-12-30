import { ValidationError } from "@/lib/validation";

type JsonObject = Record<string, unknown>;

export const AUTH_REQUIRED_ERROR = "Authentication required.";

type ParsedJsonBody = { ok: true; body: JsonObject } | { ok: false; error: string };

export function jsonError(message: string, status: number): Response {
  return Response.json({ error: message }, { status });
}

function isPrerenderInterrupt(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "digest" in error &&
    (error as { digest?: unknown }).digest === "NEXT_PRERENDER_INTERRUPTED"
  );
}

export function apiErrorResponse(error: unknown, logLabel: string): Response {
  // Let Next's cacheComponents prerender bail out cleanly instead of logging a
  // 500 and swallowing the interrupt.
  if (isPrerenderInterrupt(error)) {
    throw error;
  }
  if (error instanceof ValidationError) {
    return jsonError(error.message, 400);
  }
  console.error(`${logLabel} failed:`, error);
  return jsonError("Internal server error.", 500);
}

function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export async function readJsonObject(request: Request): Promise<ParsedJsonBody> {
  let value: unknown;
  try {
    value = await request.json();
  } catch {
    return { ok: false, error: "Request body must be valid JSON." };
  }

  if (!isJsonObject(value)) {
    return { ok: false, error: "Request body must be a JSON object." };
  }
  return { ok: true, body: value };
}
