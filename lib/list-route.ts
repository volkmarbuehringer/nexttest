import "server-only";
import {
  INVALID_ID_ERROR,
  parseOptionalIfMatch,
  parseRequiredIfMatch,
  requireListRequestAuth,
  scopeUserIdFor,
} from "@/lib/list-http";
import { parsePositiveListId } from "@/lib/list-params";
import { apiErrorResponse, jsonError, readJsonObject } from "@/lib/http";
import type { AuthUser } from "@/lib/types";

export interface RouteContext {
  params: Promise<{ id: string }>;
}

export type OptionalIfMatchResult =
  | { ok: true; value?: number }
  | { ok: false; response: Response };

export type RequiredIfMatchResult =
  | { ok: true; value: number }
  | { ok: false; response: Response };

interface ListMutationBaseInput {
  request: Request;
  user: AuthUser;
  scopeUserId: number | undefined;
  /** Parses an optional If-Match, returning a ready 400 response on failure. */
  optionalIfMatch: () => OptionalIfMatchResult;
  /** Parses a required If-Match, returning a ready 400 response on failure. */
  requireIfMatch: () => RequiredIfMatchResult;
}

export interface ListMutationBodyInput extends ListMutationBaseInput {
  body: Record<string, unknown>;
}

export interface ListMutationIdInput extends ListMutationBaseInput {
  id: number;
}

export interface ListMutationIdBodyInput extends ListMutationBodyInput {
  id: number;
}

interface ListMutationOptions {
  request: Request;
  logLabel: string;
  context?: RouteContext;
  parseBody?: boolean;
}

interface ListMutationImplementationInput extends ListMutationBaseInput {
  id: number;
  body: Record<string, unknown>;
}

interface ListReadInput {
  request: Request;
  user: AuthUser;
  scopeUserId: number | undefined;
  id: number;
}

function makeIfMatchReaders(request: Request, body: Record<string, unknown>): Pick<
  ListMutationBaseInput,
  "optionalIfMatch" | "requireIfMatch"
> {
  return {
    optionalIfMatch: () => {
      const parsed = parseOptionalIfMatch(request, body);
      if (!parsed.ok) {
        return {
          ok: false,
          response: jsonError(parsed.error ?? "Invalid If-Match precondition.", 400),
        };
      }
      return parsed.value !== undefined
        ? { ok: true, value: parsed.value }
        : { ok: true };
    },
    requireIfMatch: () => {
      const parsed = parseRequiredIfMatch(request, body);
      if (!parsed.ok || parsed.value === undefined) {
        return {
          ok: false,
          response: jsonError(parsed.error ?? "If-Match precondition is required.", 400),
        };
      }
      return { ok: true, value: parsed.value };
    },
  };
}

/**
 * Shared mutation wrapper for `/api/lists/**`: session auth, same-origin check,
 * optional route-id parsing, JSON body parsing, If-Match readers, and uniform
 * error-to-response mapping. Handlers receive the authenticated user and
 * scope, then validate domain fields in the same order as before.
 */
export function handleListMutation(
  options: { request: Request; logLabel: string; context?: undefined; parseBody?: true },
  handler: (input: ListMutationBodyInput) => Promise<Response> | Response,
): Promise<Response>;
export function handleListMutation(
  options: { request: Request; logLabel: string; context: RouteContext; parseBody?: true },
  handler: (input: ListMutationIdBodyInput) => Promise<Response> | Response,
): Promise<Response>;
export function handleListMutation(
  options: { request: Request; logLabel: string; context: RouteContext; parseBody: false },
  handler: (input: ListMutationIdInput) => Promise<Response> | Response,
): Promise<Response>;
export async function handleListMutation(
  options: ListMutationOptions,
  handler: (input: ListMutationImplementationInput) => Promise<Response> | Response,
): Promise<Response> {
  const { request, logLabel, context, parseBody = true } = options;
  try {
    const auth = await requireListRequestAuth(request, { mutation: true });
    if (!auth.ok) return auth.response;

    let id: number | undefined;
    if (context) {
      const { id: rawId } = await context.params;
      const parsedId = parsePositiveListId(rawId);
      if (parsedId === null) {
        return jsonError(INVALID_ID_ERROR, 400);
      }
      id = parsedId;
    }

    let body: Record<string, unknown> = {};
    if (parseBody) {
      const parsed = await readJsonObject(request);
      if (!parsed.ok) return jsonError(parsed.error, 400);
      body = parsed.body;
    }

    const readers = makeIfMatchReaders(request, body);
    return await handler({
      request,
      user: auth.user,
      scopeUserId: scopeUserIdFor(auth.user),
      id: id ?? 0,
      body,
      ...readers,
    });
  } catch (error) {
    return apiErrorResponse(error, logLabel);
  }
}

/** Shared read wrapper for a single list: auth, id parsing, error mapping. */
export async function handleListRead(
  request: Request,
  context: RouteContext,
  logLabel: string,
  handler: (input: ListReadInput) => Promise<Response> | Response,
): Promise<Response> {
  try {
    const auth = await requireListRequestAuth(request);
    if (!auth.ok) return auth.response;
    const { id: rawId } = await context.params;
    const id = parsePositiveListId(rawId);
    if (id === null) {
      return jsonError(INVALID_ID_ERROR, 400);
    }
    return await handler({
      request,
      user: auth.user,
      scopeUserId: scopeUserIdFor(auth.user),
      id,
    });
  } catch (error) {
    return apiErrorResponse(error, logLabel);
  }
}
