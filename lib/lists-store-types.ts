import type { ListsApi, ListTarget } from "@/lib/lists-api";
import type {
  ListsInitialData,
  ListsSidebarState,
  PendingListUndo,
  SaveStatus,
} from "@/lib/lists-client-types";
import {
  cloneItems,
  isNestedListItem,
  itemsFingerprint,
  type ItemEdit,
  type SortMode,
  type StatusFilter,
  type UndoKind,
} from "@/lib/lists-state";
import type { ListItem, ListState, ListSummary, SidebarSort } from "@/lib/list-types";
import type { ListsSize } from "@/lib/lists-url";

export const LISTS_DRAFT_KEY = "lists:draft:new";

export interface DraftStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface ListDraft {
  title: string;
  description: string;
  items: ListItem[];
}

export interface ListsItemUndo {
  kind: UndoKind;
  items: ListItem[];
}

/** Inline row editor draft: the item id plus every editable field. */
export interface ListsItemEditDraft extends ItemEdit {
  id: string;
}

export type TargetPickerPurpose = "copy" | "move" | "insert";

export interface ListsTargetPickerState {
  purpose: TargetPickerPurpose;
  itemIds: string[];
}

export interface ListsViewState {
  query: string;
  status: StatusFilter;
  hideDone: boolean;
  sort: SortMode;
  reverse: boolean;
  shuffleOrder: string[] | null;
}

export function defaultView(): ListsViewState {
  return {
    query: "",
    status: "all",
    hideDone: false,
    sort: "manual",
    reverse: false,
    shuffleOrder: null,
  };
}

export type ListsConfirmAction =
  | { kind: "clearAll" }
  | { kind: "copyInto"; targetId: number; targetName: string }
  | {
      kind: "mergeLists";
      sourceId: number;
      targetId: number;
      sourceName: string;
      targetName: string;
      count: number;
    };

export interface ListsConfirmDialog {
  title: string;
  message: string;
  confirmLabel: string;
  action: ListsConfirmAction;
}

export interface ListsSnapshot {
  sidebar: ListsSidebarState;
  activeListId: number | null;
  title: string;
  description: string;
  items: ListItem[];
  itemsFingerprint: string;
  loadedUpdatedAt: number | null;
  cleanTitle: string;
  cleanDescription: string;
  cleanItemsJSON: string;
  saveStatus: SaveStatus;
  saveError: string;
  conflict: ListState | null;
  offline: boolean;
  draftRestored: boolean;
  loadingList: boolean;
  loadError: string;
  failedLoadId: number | null;
  descriptionOpen: boolean;
  newItemLabel: string;
  editDraft: ListsItemEditDraft | null;
  editingNestedId: string | null;
  nestedEditText: string;
  picker: ListsTargetPickerState | null;
  pickerQuery: string;
  pickerResults: ListTarget[];
  pickerHasMore: boolean;
  pickerLoading: boolean;
  pickerError: string;
  transferBusy: boolean;
  transferError: string;
  transferNotice: string;
  selectedItemIds: Set<string>;
  confirmDialog: ListsConfirmDialog | null;
  view: ListsViewState;
  draggedItemId: string | null;
  draggedListId: number | null;
  grabbedId: string | null;
  focusedItemId: string | null;
  openItemMenuId: string | null;
  helpOpen: boolean;
  undoItem: ListsItemUndo | null;
  pendingUndo: PendingListUndo | null;
  restoringUndo: boolean;
  undoKey: number;
  renameListId: number | null;
  renameValue: string;
  focusListId: number | null;
  announcement: string;
  announcementSeq: number;
  clock: number;
}

export interface ListsStoreOptions {
  api?: ListsApi;
  /** undefined resolves window.sessionStorage lazily; null disables drafts. */
  storage?: DraftStorage | null;
  now?: () => number;
  onUrlChange?: (href: string, mode: "push" | "replace") => void;
}

export interface SidebarQueryPatch {
  filter?: string;
  sort?: SidebarSort;
  size?: ListsSize;
}

export interface EditorChangeOptions {
  fast?: boolean;
  undo?: ListsItemUndo | null;
  announce?: string;
}

export interface KeepaliveSnapshot {
  listId: number;
  title: string;
  description: string;
  itemsFingerprint: string;
}

export function isListsDirty(
  snapshot: Pick<
    ListsSnapshot,
    | "title"
    | "description"
    | "itemsFingerprint"
    | "cleanTitle"
    | "cleanDescription"
    | "cleanItemsJSON"
  >,
): boolean {
  return (
    snapshot.title !== snapshot.cleanTitle ||
    snapshot.description !== snapshot.cleanDescription ||
    snapshot.itemsFingerprint !== snapshot.cleanItemsJSON
  );
}

export function summaryFromState(state: ListState): ListSummary {
  return {
    id: state.id,
    title: state.title,
    description: state.description,
    updated_at: state.updated_at,
    count: state.items.length,
    doneCount: state.items.filter((item) => item.done === true).length,
  };
}

export function applySummaryToSidebar(
  sidebar: ListsSidebarState,
  summary: ListSummary,
): ListsSidebarState {
  const index = sidebar.entries.findIndex((entry) => entry.id === summary.id);
  if (index === -1) return sidebar;
  const entry = sidebar.entries[index]!;
  if (
    entry.title === summary.title &&
    entry.description === summary.description &&
    entry.count === summary.count &&
    entry.doneCount === summary.doneCount &&
    entry.updated_at === summary.updated_at
  ) {
    return sidebar;
  }
  const entries = sidebar.entries.slice();
  entries[index] = summary;
  return { ...sidebar, entries };
}

export function syncSidebarEntryLive(
  sidebar: ListsSidebarState,
  snapshot: ListsSnapshot,
): ListsSidebarState {
  const id = snapshot.activeListId;
  if (id === null) return sidebar;
  const index = sidebar.entries.findIndex((entry) => entry.id === id);
  if (index === -1) return sidebar;
  const entry = sidebar.entries[index]!;
  const count = snapshot.items.length;
  const doneCount = snapshot.items.filter((item) => item.done === true).length;
  if (
    entry.title === snapshot.title &&
    entry.description === snapshot.description &&
    entry.count === count &&
    entry.doneCount === doneCount
  ) {
    return sidebar;
  }
  const entries = sidebar.entries.slice();
  entries[index] = {
    ...entry,
    title: snapshot.title,
    description: snapshot.description,
    count,
    doneCount,
  };
  return { ...sidebar, entries };
}

export function draftHasContent(draft: ListDraft): boolean {
  return draft.title.trim() !== "" || draft.description.trim() !== "" || draft.items.length > 0;
}

export function findNestedContainerDepth(
  items: ListItem[],
  parentId: string,
  depth = 0,
): number | null {
  for (const item of items) {
    if (!isNestedListItem(item)) continue;
    if (item.id === parentId) return depth;
    const found = findNestedContainerDepth(item.items ?? [], parentId, depth + 1);
    if (found !== null) return found;
  }
  return null;
}

export function idsKey(ids: number[] | null): string {
  return ids ? ids.join(",") : "";
}

export function emptyPickerFields(): Pick<
  ListsSnapshot,
  "picker" | "pickerQuery" | "pickerResults" | "pickerHasMore" | "pickerLoading" | "pickerError"
> {
  return {
    picker: null,
    pickerQuery: "",
    pickerResults: [],
    pickerHasMore: false,
    pickerLoading: false,
    pickerError: "",
  };
}

export function createInitialSnapshot(initial: ListsInitialData): ListsSnapshot {
  const active = initial.activeList;
  const items = active ? cloneItems(active.items) : [];
  const fingerprint = itemsFingerprint(items);
  return {
    sidebar: {
      ...initial.sidebar,
      entries: initial.sidebar.entries.slice(),
      ids: initial.sidebar.ids ? [...initial.sidebar.ids] : null,
      loading: false,
      error: "",
    },
    activeListId: active?.id ?? null,
    title: active?.title ?? "",
    description: active?.description ?? "",
    items,
    itemsFingerprint: fingerprint,
    loadedUpdatedAt: active?.updated_at ?? null,
    cleanTitle: active?.title ?? "",
    cleanDescription: active?.description ?? "",
    cleanItemsJSON: fingerprint,
    saveStatus: "saved",
    saveError: "",
    conflict: null,
    offline: false,
    draftRestored: false,
    loadingList: false,
    loadError: "",
    failedLoadId: null,
    descriptionOpen: false,
    newItemLabel: "",
    editDraft: null,
    editingNestedId: null,
    nestedEditText: "",
    ...emptyPickerFields(),
    transferBusy: false,
    transferError: "",
    transferNotice: "",
    selectedItemIds: new Set(),
    confirmDialog: null,
    view: defaultView(),
    draggedItemId: null,
    draggedListId: null,
    grabbedId: null,
    focusedItemId: null,
    openItemMenuId: null,
    helpOpen: false,
    undoItem: null,
    pendingUndo: initial.pendingUndo,
    restoringUndo: false,
    undoKey: 0,
    renameListId: null,
    renameValue: "",
    focusListId: null,
    announcement: "",
    announcementSeq: 0,
    clock: initial.serverNow,
  };
}
