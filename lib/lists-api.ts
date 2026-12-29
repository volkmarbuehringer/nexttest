import { toListItems } from "@/lib/list-json";
import type {
  ListItem,
  ListPatchInput,
  ListState,
  ListSummary,
  SidebarSort,
} from "@/lib/list-types";

export interface ListsSummariesQuery {
  offset: number;
  limit: number;
  filter?: string;
  sort?: SidebarSort;
}

export interface ListsStateInput {
  title: string;
  description: string;
  items: ListItem[];
}

export type GetListOutcome =
  | { status: "ok"; state: ListState }
  | { status: "not_found" }
  | { status: "error"; network: boolean };

export type SummariesOutcome =
  | {
      status: "ok";
      data: ListSummary[];
      hasMore: boolean;
      offset: number;
      total: number;
    }
  | { status: "error"; network: boolean };

export type CreateOutcome =
  | { status: "ok"; state: ListState }
  | { status: "error"; network: boolean };

export type PatchOutcome =
  | { status: "ok"; state: ListState }
  | { status: "conflict"; state: ListState }
  | { status: "not_found" }
  | { status: "error"; network: boolean };

export type DeleteOutcome =
  | { status: "ok"; deleted: { id: number; title: string; description: string } }
  | { status: "not_found" }
  | { status: "error"; network: boolean };

export type RestoreOutcome =
  | { status: "ok"; statusText: "restored" | "already_active" }
  | { status: "not_found" }
  | { status: "error"; network: boolean };

/** Client-side adapter over the session-cookie /api/lists JSON contract. */
export interface ListsApi {
  getList(id: number, signal?: AbortSignal): Promise<GetListOutcome>;
  getSummaries(query: ListsSummariesQuery, signal?: AbortSignal): Promise<SummariesOutcome>;
  createList(input: ListsStateInput, signal?: AbortSignal): Promise<CreateOutcome>;
  patchList(
    id: number,
    partial: ListPatchInput,
    ifMatch?: number,
    signal?: AbortSignal,
  ): Promise<PatchOutcome>;
  deleteList(id: number, signal?: AbortSignal): Promise<DeleteOutcome>;
  restoreList(id: number, signal?: AbortSignal): Promise<RestoreOutcome>;
  sendKeepalivePatch(id: number, partial: ListPatchInput, ifMatch?: number): void;
}

const API_BASE = "/api/lists";

function asRecord(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  return raw as Record<string, unknown>;
}

function toFiniteNumber(raw: unknown): number {
  const value = Number(raw);
  return Number.isFinite(value) ? value : 0;
}

export function toClientListState(raw: unknown): ListState | null {
  const record = asRecord(raw);
  const id = Number(record.id);
  if (!Number.isSafeInteger(id) || id < 1) return null;
  return {
    id,
    title: typeof record.title === "string" ? record.title : "",
    description: typeof record.description === "string" ? record.description : "",
    items: toListItems(record.items),
    updated_at: toFiniteNumber(record.updated_at),
  };
}

export function toClientListSummary(raw: unknown): ListSummary | null {
  const record = asRecord(raw);
  const id = Number(record.id);
  if (!Number.isSafeInteger(id) || id < 1) return null;
  return {
    id,
    title: typeof record.title === "string" ? record.title : "",
    description: typeof record.description === "string" ? record.description : "",
    updated_at: toFiniteNumber(record.updated_at),
    count: toFiniteNumber(record.count),
    doneCount: toFiniteNumber(record.doneCount),
  };
}

function requestHeaders(options: { accept?: boolean; body?: boolean; ifMatch?: number }): Record<string, string> {
  const headers: Record<string, string> = {};
  if (options.accept) headers.Accept = "application/json";
  if (options.body) headers["Content-Type"] = "application/json";
  if (options.ifMatch !== undefined) headers["If-Match"] = String(options.ifMatch);
  return headers;
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

async function getList(id: number, signal?: AbortSignal): Promise<GetListOutcome> {
  try {
    const response = await fetch(`${API_BASE}/${id}`, {
      method: "GET",
      headers: requestHeaders({ accept: true }),
      cache: "no-store",
      ...(signal !== undefined ? { signal } : {}),
    });
    if (response.status === 404) return { status: "not_found" };
    if (!response.ok) return { status: "error", network: false };
    const state = toClientListState(await readJson(response));
    if (!state) return { status: "error", network: false };
    return { status: "ok", state };
  } catch {
    return { status: "error", network: true };
  }
}

async function getSummaries(
  query: ListsSummariesQuery,
  signal?: AbortSignal,
): Promise<SummariesOutcome> {
  try {
    const params = new URLSearchParams();
    params.set("offset", String(query.offset));
    params.set("limit", String(query.limit));
    params.set("sort", query.sort ?? "recent");
    const filter = query.filter?.trim();
    if (filter) params.set("filter", filter);
    const response = await fetch(`${API_BASE}?${params.toString()}`, {
      method: "GET",
      headers: requestHeaders({ accept: true }),
      cache: "no-store",
      ...(signal !== undefined ? { signal } : {}),
    });
    if (!response.ok) return { status: "error", network: false };
    const record = asRecord(await readJson(response));
    const rows = Array.isArray(record.data) ? record.data : [];
    const data: ListSummary[] = [];
    for (const row of rows) {
      const summary = toClientListSummary(row);
      if (summary) data.push(summary);
    }
    return {
      status: "ok",
      data,
      hasMore: record.hasMore === true,
      offset: toFiniteNumber(record.offset),
      total: toFiniteNumber(record.total),
    };
  } catch {
    return { status: "error", network: true };
  }
}

async function createList(
  input: ListsStateInput,
  signal?: AbortSignal,
): Promise<CreateOutcome> {
  try {
    const response = await fetch(API_BASE, {
      method: "POST",
      headers: requestHeaders({ accept: true, body: true }),
      body: JSON.stringify(input),
      ...(signal !== undefined ? { signal } : {}),
    });
    if (!response.ok) return { status: "error", network: false };
    const state = toClientListState(await readJson(response));
    if (!state) return { status: "error", network: false };
    return { status: "ok", state };
  } catch {
    return { status: "error", network: true };
  }
}

async function patchList(
  id: number,
  partial: ListPatchInput,
  ifMatch?: number,
  signal?: AbortSignal,
): Promise<PatchOutcome> {
  try {
    const response = await fetch(`${API_BASE}/${id}`, {
      method: "PATCH",
      headers: requestHeaders({ accept: true, body: true, ...(ifMatch !== undefined ? { ifMatch } : {}) }),
      body: JSON.stringify(partial),
      ...(signal !== undefined ? { signal } : {}),
    });
    if (response.status === 404) return { status: "not_found" };
    if (response.status === 409) {
      const state = toClientListState(await readJson(response));
      if (!state) return { status: "error", network: false };
      return { status: "conflict", state };
    }
    if (!response.ok) return { status: "error", network: false };
    const state = toClientListState(await readJson(response));
    if (!state) return { status: "error", network: false };
    return { status: "ok", state };
  } catch {
    return { status: "error", network: true };
  }
}

async function deleteList(id: number, signal?: AbortSignal): Promise<DeleteOutcome> {
  try {
    const response = await fetch(`${API_BASE}/${id}`, {
      method: "DELETE",
      headers: requestHeaders({ accept: true }),
      ...(signal !== undefined ? { signal } : {}),
    });
    if (response.status === 404) return { status: "not_found" };
    if (!response.ok) return { status: "error", network: false };
    const record = asRecord(await readJson(response));
    const deleted = asRecord(record.deleted);
    const deletedId = Number(deleted.id);
    if (!Number.isSafeInteger(deletedId) || deletedId < 1) {
      return { status: "error", network: false };
    }
    return {
      status: "ok",
      deleted: {
        id: deletedId,
        title: typeof deleted.title === "string" ? deleted.title : "",
        description: typeof deleted.description === "string" ? deleted.description : "",
      },
    };
  } catch {
    return { status: "error", network: true };
  }
}

async function restoreList(id: number, signal?: AbortSignal): Promise<RestoreOutcome> {
  try {
    const response = await fetch(`${API_BASE}/${id}/restore`, {
      method: "POST",
      headers: requestHeaders({ accept: true }),
      ...(signal !== undefined ? { signal } : {}),
    });
    if (response.status === 404) return { status: "not_found" };
    if (!response.ok) return { status: "error", network: false };
    const record = asRecord(await readJson(response));
    return {
      status: "ok",
      statusText: record.status === "already_active" ? "already_active" : "restored",
    };
  } catch {
    return { status: "error", network: true };
  }
}

/**
 * Best-effort keepalive flush for pagehide/unload. PATCH cannot use
 * navigator.sendBeacon, so use fetch with keepalive: true.
 */
function sendKeepalivePatch(id: number, partial: ListPatchInput, ifMatch?: number): void {
  try {
    const headers = requestHeaders({
      body: true,
      ...(ifMatch !== undefined ? { ifMatch } : {}),
    });
    void fetch(`${API_BASE}/${id}`, {
      method: "PATCH",
      keepalive: true,
      headers,
      body: JSON.stringify(partial),
    }).catch(() => {});
  } catch {
    // Best-effort flush — ignore failures surfacing during unload.
  }
}

export const listsApi: ListsApi = {
  getList,
  getSummaries,
  createList,
  patchList,
  deleteList,
  restoreList,
  sendKeepalivePatch,
};
