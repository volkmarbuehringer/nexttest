import type { ListState, ListSummary, SidebarSort } from "@/lib/list-types";
import type { ListsSize } from "@/lib/lists-url";

export type SaveStatus = "saved" | "dirty" | "saving" | "error";

/** Sidebar state serialized by the server loader and owned by the client store. */
export interface ListsSidebarState {
  entries: ListSummary[];
  filter: string;
  sort: SidebarSort;
  size: ListsSize;
  offset: number;
  limit: number;
  hasMore: boolean;
  total: number;
  idsMode: boolean;
  ids: number[] | null;
  loading: boolean;
  error: string;
}

export interface PendingListUndo {
  id: number;
  title: string;
  description: string;
}

/** Serializable data the server page hands to the client workspace. */
export interface ListsInitialData {
  sidebar: ListsSidebarState;
  activeList: ListState | null;
  pendingUndo: PendingListUndo | null;
  serverNow: number;
}
