import type { ListsSnapshot } from "@/lib/lists-store-types";

export type ListsSliceName = "document" | "sidebar" | "transfer" | "interaction";

export type ListsDocumentSlice = Pick<
  ListsSnapshot,
  | "activeListId"
  | "title"
  | "description"
  | "items"
  | "itemsFingerprint"
  | "loadedUpdatedAt"
  | "cleanTitle"
  | "cleanDescription"
  | "cleanItemsJSON"
  | "saveStatus"
  | "saveError"
  | "conflict"
  | "offline"
  | "draftRestored"
  | "loadingList"
  | "loadError"
  | "failedLoadId"
  | "descriptionOpen"
  | "newItemLabel"
  | "editDraft"
  | "editingNestedId"
  | "nestedEditText"
  | "undoItem"
>;

export type ListsSidebarSlice = Pick<
  ListsSnapshot,
  | "sidebar"
  | "pendingUndo"
  | "restoringUndo"
  | "undoKey"
  | "renameListId"
  | "renameValue"
  | "focusListId"
  | "activeListId"
  | "transferBusy"
> & {
  activeItemCount: number;
  clockMinute: number;
};

export type ListsTransferSlice = Pick<
  ListsSnapshot,
  | "picker"
  | "pickerQuery"
  | "pickerResults"
  | "pickerHasMore"
  | "pickerLoading"
  | "pickerError"
  | "transferBusy"
  | "transferError"
  | "transferNotice"
  | "confirmDialog"
>;

export type ListsInteractionSlice = Pick<
  ListsSnapshot,
  | "selectedItemIds"
  | "view"
  | "draggedItemId"
  | "draggedListId"
  | "grabbedId"
  | "focusedItemId"
  | "openItemMenuId"
  | "helpOpen"
  | "announcement"
  | "announcementSeq"
  | "clock"
>;

export interface ListsSliceSnapshots {
  document: ListsDocumentSlice;
  sidebar: ListsSidebarSlice;
  transfer: ListsTransferSlice;
  interaction: ListsInteractionSlice;
}

export type ListsEditorSnapshot = ListsDocumentSlice &
  ListsInteractionSlice &
  ListsTransferSlice;

export const LISTS_SLICE_NAMES: readonly ListsSliceName[] = [
  "document",
  "sidebar",
  "transfer",
  "interaction",
];

const MINUTE_MS = 60_000;

export function clockMinuteOf(clock: number): number {
  return Math.floor(clock / MINUTE_MS);
}

export function buildSliceSnapshots(state: ListsSnapshot): ListsSliceSnapshots {
  return {
    document: {
      activeListId: state.activeListId,
      title: state.title,
      description: state.description,
      items: state.items,
      itemsFingerprint: state.itemsFingerprint,
      loadedUpdatedAt: state.loadedUpdatedAt,
      cleanTitle: state.cleanTitle,
      cleanDescription: state.cleanDescription,
      cleanItemsJSON: state.cleanItemsJSON,
      saveStatus: state.saveStatus,
      saveError: state.saveError,
      conflict: state.conflict,
      offline: state.offline,
      draftRestored: state.draftRestored,
      loadingList: state.loadingList,
      loadError: state.loadError,
      failedLoadId: state.failedLoadId,
      descriptionOpen: state.descriptionOpen,
      newItemLabel: state.newItemLabel,
      editDraft: state.editDraft,
      editingNestedId: state.editingNestedId,
      nestedEditText: state.nestedEditText,
      undoItem: state.undoItem,
    },
    sidebar: {
      sidebar: state.sidebar,
      pendingUndo: state.pendingUndo,
      restoringUndo: state.restoringUndo,
      undoKey: state.undoKey,
      renameListId: state.renameListId,
      renameValue: state.renameValue,
      focusListId: state.focusListId,
      activeListId: state.activeListId,
      transferBusy: state.transferBusy,
      activeItemCount: state.items.length,
      clockMinute: clockMinuteOf(state.clock),
    },
    transfer: {
      picker: state.picker,
      pickerQuery: state.pickerQuery,
      pickerResults: state.pickerResults,
      pickerHasMore: state.pickerHasMore,
      pickerLoading: state.pickerLoading,
      pickerError: state.pickerError,
      transferBusy: state.transferBusy,
      transferError: state.transferError,
      transferNotice: state.transferNotice,
      confirmDialog: state.confirmDialog,
    },
    interaction: {
      selectedItemIds: state.selectedItemIds,
      view: state.view,
      draggedItemId: state.draggedItemId,
      draggedListId: state.draggedListId,
      grabbedId: state.grabbedId,
      focusedItemId: state.focusedItemId,
      openItemMenuId: state.openItemMenuId,
      helpOpen: state.helpOpen,
      announcement: state.announcement,
      announcementSeq: state.announcementSeq,
      clock: state.clock,
    },
  };
}

export function buildEditorSnapshot(slices: ListsSliceSnapshots): ListsEditorSnapshot {
  return {
    ...slices.document,
    ...slices.interaction,
    ...slices.transfer,
  };
}

function fieldsEqual(
  previous: Record<string, unknown>,
  next: Record<string, unknown>,
  ignoredKeys: ReadonlySet<string>,
): boolean {
  for (const key of Object.keys(next)) {
    if (ignoredKeys.has(key)) continue;
    if (!Object.is(previous[key], next[key])) return false;
  }
  return true;
}

const CLOCK_KEY_ONLY = new Set(["clock"]);
const EMPTY_IGNORED_KEYS: ReadonlySet<string> = new Set();

export function sliceChanged(
  name: ListsSliceName,
  previous: ListsSliceSnapshots[typeof name],
  next: ListsSliceSnapshots[typeof name],
): boolean {
  if (name === "interaction") {
    const prev = previous as ListsInteractionSlice;
    const candidate = next as ListsInteractionSlice;
    if (clockMinuteOf(prev.clock) !== clockMinuteOf(candidate.clock)) return true;
    return !fieldsEqual(
      prev as unknown as Record<string, unknown>,
      candidate as unknown as Record<string, unknown>,
      CLOCK_KEY_ONLY,
    );
  }
  return !fieldsEqual(
    previous as unknown as Record<string, unknown>,
    next as unknown as Record<string, unknown>,
    EMPTY_IGNORED_KEYS,
  );
}
