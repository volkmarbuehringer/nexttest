import "server-only";
import { getUserFromRequest } from "@/lib/auth";
import { AUTH_REQUIRED_ERROR, jsonError } from "@/lib/http";
import {
  LIST_SUMMARY_DEFAULT_LIMIT,
  LIST_SUMMARY_MAX_LIMIT,
  LIST_TARGETS_DEFAULT_LIMIT,
  parseLimitParam,
  parseOffsetParam,
  parseSidebarSort,
} from "@/lib/list-params";
import {
  parseIfMatchValue,
  readIfMatchValue,
} from "@/lib/list-validation";
import { getListSummaries } from "@/lib/lists";
import { toListState, type ListRow } from "@/lib/list-types";
import type { AuthUser } from "@/lib/types";

export const ORIGIN_REJECTED_ERROR = "Cross-origin request rejected.";
export const INVALID_ID_ERROR = "Invalid list ID.";
export const LIST_NOT_FOUND_ERROR = "List not found.";

/** Non-admins are scoped to their own lists; admins see and write all lists. */
export function scopeUserIdFor(user: AuthUser): number | undefined {
  return user.role === "admin" ? undefined : user.id;
}

/**
 * Reject cross-site state-changing browser requests. SameSite=Lax already
 * withholds the session cookie from cross-site POSTs; this adds an explicit
 * Origin/Sec-Fetch-Site guard. Requests without browser headers (server-side
 * callers/tests) are allowed.
 */
export function isSameOriginRequest(request: Request): boolean {
  const fetchSite = request.headers.get("Sec-Fetch-Site");
  if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") {
    return false;
  }
  const origin = request.headers.get("Origin");
  if (origin) {
    let originOrigin: string;
    try {
      originOrigin = new URL(origin).origin;
    } catch {
      return false;
    }
    const configuredOrigin = process.env.APP_ORIGIN;
    if (configuredOrigin) {
      try {
        return originOrigin === new URL(configuredOrigin).origin;
      } catch {
        return false;
      }
    }
    let requestOrigin: string | null = null;
    try {
      requestOrigin = new URL(request.url).origin;
    } catch {
      requestOrigin = null;
    }
    if (originOrigin === requestOrigin) {
      return true;
    }
    // Next normalizes request.url from its configured hostname, so an app
    // opened via 127.0.0.1 (while the server reports localhost) would fail the
    // strict origin comparison. Also accept the browser-visible host (proxy
    // forwarded headers first, then Host) as a same-origin match.
    const host = request.headers.get("X-Forwarded-Host") ?? request.headers.get("Host");
    if (!host) {
      return false;
    }
    const forwardedProto = request.headers.get("X-Forwarded-Proto");
    let protocol = forwardedProto;
    if (!protocol && requestOrigin) {
      try {
        protocol = new URL(requestOrigin).protocol.replace(/:$/, "");
      } catch {
        protocol = null;
      }
    }
    return originOrigin === `${protocol ?? "http"}://${host}`;
  }
  return true;
}

type AuthResult =
  | { ok: true; user: AuthUser }
  | { ok: false; response: Response };

export async function requireListRequestAuth(
  request: Request,
  options: { mutation?: boolean } = {},
): Promise<AuthResult> {
  const user = await getUserFromRequest(request);
  if (!user) {
    return { ok: false, response: jsonError(AUTH_REQUIRED_ERROR, 401) };
  }
  if (options.mutation && !isSameOriginRequest(request)) {
    return { ok: false, response: jsonError(ORIGIN_REJECTED_ERROR, 403) };
  }
  return { ok: true, user };
}

interface ParsedIfMatch {
  ok: boolean;
  value?: number;
  error?: string;
}

/** PATCH precondition is optional, but an explicitly supplied one must parse. */
export function parseOptionalIfMatch(
  request: Request,
  body: Record<string, unknown>,
): ParsedIfMatch {
  const raw = readIfMatchValue(request.headers, body);
  const value = parseIfMatchValue(raw);
  if (raw !== null && value === undefined) {
    return { ok: false, error: "Invalid If-Match precondition." };
  }
  return { ok: true, ...(value !== undefined ? { value } : {}) };
}

/** Move/merge/copy/insert preconditions are required. */
export function parseRequiredIfMatch(
  request: Request,
  body: Record<string, unknown>,
): ParsedIfMatch & { value?: number } {
  const raw = readIfMatchValue(request.headers, body);
  if (!raw) {
    return { ok: false, error: "If-Match precondition is required." };
  }
  const value = parseIfMatchValue(raw);
  if (value === undefined) {
    return { ok: false, error: "Invalid If-Match precondition." };
  }
  return { ok: true, value };
}

function listStateJson(row: ListRow, status: number): Response {
  return Response.json(toListState(row), {
    status,
    headers: { ETag: String(row.updated_at) },
  });
}

/** Serialize a list with its optimistic-concurrency ETag. */
export function listStateResponse(row: ListRow, status = 200): Response {
  return listStateJson(row, status);
}

/** 409 payload carrying the current row (and its ETag) for conflict retries. */
export function listConflictResponse(row: ListRow): Response {
  return listStateJson(row, 409);
}

/** Shared GET handler for `/api/lists` and `/api/lists/targets`. */
export async function listSummariesGet(
  request: Request,
  options: { targets?: boolean } = {},
): Promise<Response> {
  const auth = await requireListRequestAuth(request);
  if (!auth.ok) return auth.response;

  const url = new URL(request.url);
  const offset = parseOffsetParam(url.searchParams.get("offset"));
  const defaultLimit = options.targets
    ? LIST_TARGETS_DEFAULT_LIMIT
    : LIST_SUMMARY_DEFAULT_LIMIT;
  const limit = parseLimitParam(
    url.searchParams.get("limit"),
    defaultLimit,
    LIST_SUMMARY_MAX_LIMIT,
  );
  const filter = url.searchParams.get("filter") ?? undefined;
  const sort = parseSidebarSort(url.searchParams.get("sort"));
  const result = await getListSummaries(
    { offset, limit, ...(filter !== undefined ? { filter } : {}), sort },
    scopeUserIdFor(auth.user),
  );
  return Response.json(result);
}
