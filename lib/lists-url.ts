import {
  LIST_FILTER_MAX_LENGTH,
  isSidebarSort,
  type SidebarSort,
} from "@/lib/list-types";
import {
  parseListFilter,
  parseOffsetParam,
  parsePositiveListId,
  parseSidebarSort,
} from "@/lib/list-params";

export const LISTS_PATH = "/lists";
export const LISTS_DEFAULT_PAGE_SIZE = 15;
export const LISTS_MIN_PAGE_SIZE = 5;
export const LISTS_MAX_PAGE_SIZE = 100;
export const LISTS_IDS_MAX = 100;
export const LISTS_SIDEBAR_UNDO_WINDOW_MS = 5000;

/** Sidebar page-size URL value: a whole 5..100 or "all" (capped at 100). */
export type ListsSize = number | "all";

export type ListsSearchParams = Record<string, string | string[] | undefined>;

/** Parsed /lists URL query state shared by the server loader and the client store. */
export interface ListsUrlState {
  load: number | null;
  isNew: boolean;
  filter: string;
  sort: SidebarSort;
  offset: number;
  size: ListsSize | null;
  ids: number[] | null;
  undo: number | null;
}

export function parseListsSize(raw: string | null | undefined): ListsSize | null {
  if (raw == null) return null;
  const value = raw.trim();
  if (value === "all") return "all";
  if (!/^\d+$/.test(value)) return null;
  const parsed = Number(value);
  if (
    !Number.isSafeInteger(parsed) ||
    parsed < LISTS_MIN_PAGE_SIZE ||
    parsed > LISTS_MAX_PAGE_SIZE
  ) {
    return null;
  }
  return parsed;
}

/** Effective SQL row limit for a parsed sidebar size value. */
export function listsPageLimit(size: ListsSize | null | undefined): number {
  if (size === "all") return LISTS_MAX_PAGE_SIZE;
  if (typeof size === "number") return size;
  return LISTS_DEFAULT_PAGE_SIZE;
}

export function parseListsIds(raw: string | null | undefined): number[] | null {
  const value = raw?.trim();
  if (!value) return null;
  const ids: number[] = [];
  const seen = new Set<number>();
  for (const part of value.split(",")) {
    const id = parsePositiveListId(part);
    if (id === null || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
    if (ids.length >= LISTS_IDS_MAX) break;
  }
  return ids.length > 0 ? ids : null;
}

export function normalizeListsFilter(raw: string | null | undefined): string {
  return parseListFilter(raw) ?? "";
}

export function parseListsSearchParams(params: URLSearchParams): ListsUrlState {
  return {
    load: parsePositiveListId(params.get("load")) ?? null,
    isNew: params.has("new"),
    filter: normalizeListsFilter(params.get("filter")),
    sort: parseSidebarSort(params.get("sort")),
    offset: parseOffsetParam(params.get("offset")),
    size: parseListsSize(params.get("size")),
    ids: parseListsIds(params.get("ids")),
    undo: parsePositiveListId(params.get("undo")) ?? null,
  };
}

/** Convert Next's searchParams record into the shared URL state. */
export function parseListsUrlState(raw: ListsSearchParams): ListsUrlState {
  const params = new URLSearchParams();
  for (const key of ["load", "new", "filter", "sort", "offset", "size", "ids", "undo"]) {
    if (!Object.hasOwn(raw, key)) continue;
    const value = raw[key];
    if (Array.isArray(value)) {
      params.set(key, value[0] ?? "");
    } else if (typeof value === "string") {
      params.set(key, value);
    } else {
      params.set(key, "");
    }
  }
  return parseListsSearchParams(params);
}

export function buildListsHref(state: ListsUrlState): string {
  const params = new URLSearchParams();
  if (state.load !== null) {
    params.set("load", String(state.load));
  } else if (state.isNew) {
    params.set("new", "1");
  }
  const filter = state.filter.trim();
  if (filter) params.set("filter", filter.slice(0, LIST_FILTER_MAX_LENGTH));
  if (isSidebarSort(state.sort) && state.sort !== "recent") params.set("sort", state.sort);
  if (state.offset > 0) params.set("offset", String(Math.floor(state.offset)));
  if (state.size === "all") {
    params.set("size", "all");
  } else if (
    typeof state.size === "number" &&
    state.size !== LISTS_DEFAULT_PAGE_SIZE
  ) {
    params.set("size", String(state.size));
  }
  if (state.ids && state.ids.length > 0) params.set("ids", state.ids.join(","));
  if (state.undo !== null) params.set("undo", String(state.undo));
  const query = params.toString();
  return query ? LISTS_PATH + "?" + query : LISTS_PATH;
}

/**
 * Bare first page with no explicit selection opens the most recently updated
 * list, mirroring remix3test's resume behavior. Search, paging and ids keep the
 * current view instead.
 */
export function shouldDefaultOpenList(state: ListsUrlState, hasEntries: boolean): boolean {
  return (
    hasEntries &&
    state.load === null &&
    !state.isNew &&
    state.ids === null &&
    state.filter === "" &&
    state.offset === 0
  );
}

/** Parse a form-supplied /lists return target, rejecting anything off-origin or off-route. */
export function parseListsReturnTo(raw: unknown): ListsUrlState | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (
    trimmed !== LISTS_PATH &&
    !trimmed.startsWith(LISTS_PATH + "?") &&
    !trimmed.startsWith(LISTS_PATH + "#")
  ) {
    return null;
  }
  try {
    const url = new URL(trimmed, "http://localhost");
    if (url.origin !== "http://localhost" || url.pathname !== LISTS_PATH) return null;
    return parseListsSearchParams(url.searchParams);
  } catch {
    return null;
  }
}

/** URL state after a list is soft-deleted: active selection falls back to the new-list form. */
export function applyListDeletionToUrlState(
  state: ListsUrlState,
  deletedId: number,
): ListsUrlState {
  let ids = state.ids;
  if (ids) {
    const remaining = ids.filter((id) => id !== deletedId);
    ids = remaining.length > 0 ? remaining : null;
  }
  if (state.load === deletedId) {
    return { ...state, load: null, isNew: true, ids, undo: deletedId };
  }
  return { ...state, ids, undo: deletedId };
}

export function applyListRestoreToUrlState(state: ListsUrlState): ListsUrlState {
  return { ...state, undo: null };
}

export const EMPTY_LISTS_URL_STATE: ListsUrlState = {
  load: null,
  isNew: false,
  filter: "",
  sort: "recent",
  offset: 0,
  size: null,
  ids: null,
  undo: null,
};

export function buildListsHrefAfterDelete(returnTo: unknown, deletedId: number): string {
  const state = parseListsReturnTo(returnTo) ?? EMPTY_LISTS_URL_STATE;
  return buildListsHref(applyListDeletionToUrlState(state, deletedId));
}

export function buildListsHrefAfterRestore(returnTo: unknown): string {
  const state = parseListsReturnTo(returnTo) ?? EMPTY_LISTS_URL_STATE;
  return buildListsHref(applyListRestoreToUrlState(state));
}
