import "server-only";
import type { ListsInitialData } from "@/lib/lists-client-types";
import type { AuthUser } from "@/lib/types";
import {
  parseListsUrlState,
  shouldDefaultOpenList,
  listsPageLimit,
  LISTS_DEFAULT_PAGE_SIZE,
  type ListsSearchParams,
} from "@/lib/lists-url";
import { toListState, type ListState, type ListSummary } from "@/lib/list-types";
import {
  getDeletedListInfoById,
  getListById,
  getListSummaries,
  getListSummariesByIds,
} from "@/lib/lists";

/**
 * Resolve the /lists URL state into the serializable snapshot the page hands
 * to the client workspace. Mirrors remix3test's index loader: admins see every
 * list, everyone else only their own; a bare first page resumes the most
 * recently touched list unless ?new, a filter, paging or ?ids opts out.
 */
export async function loadListsPageData(
  user: AuthUser,
  params: ListsSearchParams,
): Promise<ListsInitialData> {
  const urlState = parseListsUrlState(params);
  const scopeUserId = user.role === "admin" ? undefined : user.id;
  const size = urlState.size ?? LISTS_DEFAULT_PAGE_SIZE;
  const limit = listsPageLimit(size);

  let entries: ListSummary[];
  let offset: number;
  let hasMore: boolean;
  let total: number;

  if (urlState.ids) {
    entries = await getListSummariesByIds(urlState.ids, scopeUserId);
    offset = 0;
    hasMore = false;
    total = entries.length;
  } else {
    const query = {
      limit,
      ...(urlState.filter ? { filter: urlState.filter } : {}),
      sort: urlState.sort,
    };
    let result = await getListSummaries({ ...query, offset: urlState.offset }, scopeUserId);
    if (result.data.length === 0 && result.offset > 0 && result.total > 0) {
      const lastOffset = Math.floor((result.total - 1) / limit) * limit;
      if (lastOffset !== result.offset) {
        result = await getListSummaries({ ...query, offset: lastOffset }, scopeUserId);
      }
    }
    entries = result.data;
    offset = result.offset;
    hasMore = result.hasMore;
    total = result.total;
  }

  let loadId = urlState.load;
  if (
    loadId === null &&
    !urlState.isNew &&
    shouldDefaultOpenList(urlState, entries.length > 0)
  ) {
    loadId = entries[0]!.id;
  }

  let activeList: ListState | null = null;
  if (loadId !== null) {
    const row = await getListById(loadId, scopeUserId);
    if (row) activeList = toListState(row);
  }

  let pendingUndo: ListsInitialData["pendingUndo"] = null;
  if (urlState.undo !== null) {
    pendingUndo = await getDeletedListInfoById(urlState.undo, scopeUserId);
  }

  return {
    sidebar: {
      entries,
      filter: urlState.filter,
      sort: urlState.sort,
      size,
      offset,
      limit,
      hasMore,
      total,
      idsMode: urlState.ids !== null,
      ids: urlState.ids,
      loading: false,
      error: "",
    },
    activeList,
    pendingUndo,
    serverNow: Date.now(),
  };
}
