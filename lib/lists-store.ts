import type { ListsInitialData } from "@/lib/lists-client-types";
import type { ListTarget } from "@/lib/lists-api";
import { itemsFingerprint } from "@/lib/lists-state";
import type { SidebarSort } from "@/lib/list-types";
import { ListsStoreCore } from "@/lib/lists-store-core";
import { DocumentSession } from "@/lib/lists-store-document";
import { InteractionSession } from "@/lib/lists-store-interaction";
import type {
  ListsEditorSnapshot,
  ListsSidebarSlice,
  ListsSliceName,
  ListsSliceSnapshots,
} from "@/lib/lists-store-slices";
import {
  createInitialSnapshot,
  isListsDirty,
  type EditorChangeOptions,
  type ListsSnapshot,
  type ListsStoreOptions,
  type SidebarQueryPatch,
  type TargetPickerPurpose,
} from "@/lib/lists-store-types";
import { SidebarSession } from "@/lib/lists-store-sidebar";
import { TransferSession } from "@/lib/lists-store-transfer";
import type { ListsSize } from "@/lib/lists-url";

export { LISTS_DRAFT_KEY, isListsDirty } from "@/lib/lists-store-types";
export type {
  DraftStorage,
  ListsItemEditDraft,
  ListsSnapshot,
  ListsViewState,
} from "@/lib/lists-store-types";
export type {
  ListsDocumentSlice,
  ListsEditorSnapshot,
  ListsInteractionSlice,
  ListsSidebarSlice,
  ListsSliceName,
  ListsSliceSnapshots,
  ListsTransferSlice,
} from "@/lib/lists-store-slices";

/**
 * Framework-agnostic /lists workspace facade. Owns lifecycle coordination and
 * delegates behavior to four slices:
 * - DocumentSession: title/description/items, drafts, autosave, ETag/conflict, navigation
 * - SidebarSession: sidebar paging/query, rename, delete/restore undo
 * - TransferSession: target picker, transfers, merge/copy/duplicate
 * - InteractionSession: selection, view-only state, keyboard/drag/dialogs
 *
 * `getSnapshot()` still returns the flat immutable snapshot for compatibility;
 * `subscribeSlice()` / `subscribeEditor()` expose cached slice snapshots for
 * selective useSyncExternalStore subscriptions.
 */
export class ListsStore {
  readonly #core: ListsStoreCore;
  readonly #document: DocumentSession;
  readonly #sidebar: SidebarSession;
  readonly #transfer: TransferSession;
  readonly #interaction: InteractionSession;

  #adoptedInitial: ListsInitialData;
  #initialized = false;

  constructor(initial: ListsInitialData, options: ListsStoreOptions = {}) {
    this.#adoptedInitial = initial;
    const core = new ListsStoreCore(initial, options);

    // The document session closes over sidebar/transfer helpers; those are
    // assigned before any method runs, so lazy lookups keep construction acyclic.
    let sidebar: SidebarSession | null = null;
    let transfer: TransferSession | null = null;
    const document = new DocumentSession(core, options.storage, {
      clearPickerSearch: () => transfer?.clearPickerSearch(),
      clearNoticeTimer: () => transfer?.clearNoticeTimer(),
      clearUndoTimer: () => sidebar?.clearUndoTimer(),
      getUndoEntry: (id) => sidebar?.getUndoEntry(id),
      scheduleUndoExpiry: () => sidebar?.scheduleUndoExpiry(),
      refreshSidebar: (refreshOptions) =>
        sidebar?.refreshSidebar(refreshOptions) ?? Promise.resolve(),
    });
    const sidebarSession = new SidebarSession(core, document);
    sidebar = sidebarSession;
    const transferSession = new TransferSession(core, document, sidebarSession);
    transfer = transferSession;
    const interactionSession = new InteractionSession(core, document, transferSession);

    this.#core = core;
    this.#document = document;
    this.#sidebar = sidebarSession;
    this.#transfer = transferSession;
    this.#interaction = interactionSession;
  }

  readonly subscribe = (listener: () => void): (() => void) => this.#core.subscribe(listener);

  readonly getSnapshot = (): ListsSnapshot => this.#core.getSnapshot();

  subscribeSlice<K extends ListsSliceName>(slice: K, listener: () => void): () => void {
    return this.#core.subscribeSlice(slice, listener);
  }

  getSliceSnapshot<K extends ListsSliceName>(slice: K): ListsSliceSnapshots[K] {
    return this.#core.getSliceSnapshot(slice);
  }

  readonly subscribeSidebar = (listener: () => void): (() => void) =>
    this.#core.subscribeSlice("sidebar", listener);

  readonly getSidebarSnapshot = (): ListsSidebarSlice =>
    this.#core.getSliceSnapshot("sidebar");

  readonly subscribeEditor = (listener: () => void): (() => void) =>
    this.#core.subscribeEditor(listener);

  readonly getEditorSnapshot = (): ListsEditorSnapshot => this.#core.getEditorSnapshot();

  // ── lifecycle ────────────────────────────────────────────────────────────

  init(): void {
    if (this.#initialized) return;
    this.#initialized = true;
    this.#document.refreshOnlineStatus();
    this.#document.restoreInitialDraft();
    if (this.#core.state.pendingUndo !== null) this.#sidebar.scheduleUndoExpiry();
  }

  activate(): void {
    this.#core.setUrlActive(true);
    this.#document.refreshOnlineStatus();
    if (this.#core.state.pendingUndo !== null) this.#sidebar.scheduleUndoExpiry();
  }

  deactivate(): void {
    this.#core.setUrlActive(false);
    this.#document.clearAutosave();
    this.#sidebar.clearUndoTimer();
    this.#transfer.clearNoticeTimer();
    this.#transfer.clearPickerSearch();
    this.#document.cancelListLoads();
    this.#sidebar.cancelRefresh();
    const state = this.#core.state;
    const patch: Partial<ListsSnapshot> = {};
    if (state.loadingList) patch.loadingList = false;
    if (state.sidebar.loading) {
      patch.sidebar = { ...state.sidebar, loading: false };
    }
    if (Object.keys(patch).length > 0) this.#core.update(patch);
  }

  async adoptServerState(initial: ListsInitialData): Promise<void> {
    if (initial === this.#adoptedInitial) return;
    const state = this.#core.state;
    if (state.activeListId !== null && isListsDirty(state)) {
      const flushed = await this.#document.flushNow();
      if (!flushed && isListsDirty(this.#core.state)) return;
    }
    this.#adoptedInitial = initial;
    this.#document.cancelPendingWork();
    this.#sidebar.cancelPendingWork();
    this.#transfer.cancelPendingWork();
    let next = createInitialSnapshot(initial);
    if (next.activeListId === null) {
      const draft = this.#document.readDraft();
      if (draft) {
        const fingerprint = itemsFingerprint(draft.items);
        next = {
          ...next,
          title: draft.title,
          description: draft.description,
          items: draft.items,
          itemsFingerprint: fingerprint,
          saveStatus: "dirty",
          draftRestored: true,
        };
      }
    }
    this.#core.replaceState(next);
    if (this.#core.state.pendingUndo !== null) this.#sidebar.scheduleUndoExpiry();
  }

  // ── online status, drafts, clock ─────────────────────────────────────────

  refreshOnlineStatus(): void {
    this.#document.refreshOnlineStatus();
  }

  handleOffline(): void {
    this.#document.handleOffline();
  }

  handleOnline(): void {
    this.#document.handleOnline();
  }

  discardDraft(): void {
    this.#document.discardDraft();
  }

  announce(message: string): void {
    this.#core.announce(message);
  }

  tickClock(): void {
    const now = this.#core.now();
    if (now === this.#core.state.clock) return;
    this.#core.update({ clock: now });
  }

  // ── document editing ─────────────────────────────────────────────────────

  setTitle(value: string): void {
    this.#document.setTitle(value);
  }

  setDescription(value: string): void {
    this.#document.setDescription(value);
  }

  setDescriptionOpen(open: boolean): void {
    this.#document.setDescriptionOpen(open);
  }

  blurEditorField(): void {
    this.#document.blurEditorField();
  }

  setNewItemLabel(value: string): void {
    this.#document.setNewItemLabel(value);
  }

  addItem(): void {
    this.#document.addItem();
  }

  toggleItem(id: string): void {
    this.#document.toggleItem(id);
  }

  deleteItem(id: string): void {
    this.#document.deleteItem(id);
  }

  undoItemChange(): void {
    this.#document.undoItemChange();
  }

  startEdit(id: string): void {
    this.#document.startEdit(id);
  }

  setEditLabel(value: string): void {
    this.#document.setEditLabel(value);
  }

  setEditPriority(value: "" | Parameters<DocumentSession["setEditPriority"]>[0]): void {
    this.#document.setEditPriority(value);
  }

  setEditDue(value: string): void {
    this.#document.setEditDue(value);
  }

  setEditTags(value: string): void {
    this.#document.setEditTags(value);
  }

  saveEdit(): void {
    this.#document.saveEdit();
  }

  cancelEdit(): void {
    this.#document.cancelEdit();
  }

  toggleNestedItem(id: string): void {
    this.#document.toggleNestedItem(id);
  }

  deleteNestedItem(id: string): void {
    this.#document.deleteNestedItem(id);
  }

  moveNestedItem(id: string, direction: -1 | 1): void {
    this.#document.moveNestedItem(id, direction);
  }

  startNestedEdit(id: string): void {
    this.#document.startNestedEdit(id);
  }

  setNestedEditText(value: string): void {
    this.#document.setNestedEditText(value);
  }

  saveNestedEdit(): void {
    this.#document.saveNestedEdit();
  }

  cancelNestedEdit(): void {
    this.#document.cancelNestedEdit();
  }

  addNestedItem(parentId: string, label: string): boolean {
    return this.#document.addNestedItem(parentId, label);
  }

  applyEditorChange(
    patch: Partial<ListsSnapshot>,
    options: EditorChangeOptions = {},
  ): void {
    this.#document.applyEditorChange(patch, options);
  }

  discardChanges(): void {
    this.#document.discardChanges();
  }

  reloadFromServer(): void {
    this.#document.reloadFromServer();
  }

  forceOverwrite(): void {
    this.#document.forceOverwrite();
  }

  dismissSaveError(): void {
    this.#document.dismissSaveError();
  }

  saveNow(manual = false): Promise<boolean> {
    return this.#document.saveNow(manual);
  }

  create(): Promise<boolean> {
    return this.#document.create();
  }

  retrySave(): void {
    this.#document.retrySave();
  }

  flushNow(): Promise<boolean> {
    return this.#document.flushNow();
  }

  flushKeepalive(): void {
    this.#document.flushKeepalive();
  }

  selectList(id: number): Promise<void> {
    return this.#document.selectList(id);
  }

  retryLoad(): void {
    this.#document.retryLoad();
  }

  newList(): Promise<void> {
    return this.#document.newList();
  }

  handlePopState(): Promise<void> {
    return this.#document.handlePopState();
  }

  // ── interactions: selection, view, keyboard, drag, dialogs ───────────────

  toggleSelectItem(id: string): void {
    this.#interaction.toggleSelectItem(id);
  }

  clearSelection(): void {
    this.#interaction.clearSelection();
  }

  toggleSelectAllVisible(): void {
    this.#interaction.toggleSelectAllVisible();
  }

  setViewQuery(query: string): void {
    this.#interaction.setViewQuery(query);
  }

  applyTagFilter(tag: string): void {
    this.#interaction.applyTagFilter(tag);
  }

  setStatusFilter(status: Parameters<InteractionSession["setStatusFilter"]>[0]): void {
    this.#interaction.setStatusFilter(status);
  }

  setHideDone(value: boolean): void {
    this.#interaction.setHideDone(value);
  }

  setSortMode(mode: Parameters<InteractionSession["setSortMode"]>[0]): void {
    this.#interaction.setSortMode(mode);
  }

  toggleReverse(): void {
    this.#interaction.toggleReverse();
  }

  reshuffle(): void {
    this.#interaction.reshuffle();
  }

  clearViewFilters(): void {
    this.#interaction.clearViewFilters();
  }

  setDoneSelected(done: boolean): void {
    this.#interaction.setDoneSelected(done);
  }

  deleteSelected(): void {
    this.#interaction.deleteSelected();
  }

  clearDone(): void {
    this.#interaction.clearDone();
  }

  requestClearAll(): void {
    this.#interaction.requestClearAll();
  }

  resolveConfirm(accepted: boolean): void {
    this.#interaction.resolveConfirm(accepted);
  }

  cancelConfirm(): void {
    this.#interaction.cancelConfirm();
  }

  setFocusedItemId(id: string | null): void {
    this.#interaction.setFocusedItemId(id);
  }

  grabItem(id: string): void {
    this.#interaction.grabItem(id);
  }

  dropGrabbed(): void {
    this.#interaction.dropGrabbed();
  }

  cancelGrab(): void {
    this.#interaction.cancelGrab();
  }

  moveItem(from: number, to: number, options: { fast?: boolean } = {}): boolean {
    return this.#interaction.moveItem(from, to, options);
  }

  moveItemVisible(id: string, direction: -1 | 1): boolean {
    return this.#interaction.moveItemVisible(id, direction);
  }

  toggleItemMenu(id: string): void {
    this.#interaction.toggleItemMenu(id);
  }

  closeItemMenu(): void {
    this.#interaction.closeItemMenu();
  }

  startItemDrag(itemId: string): void {
    this.#interaction.startItemDrag(itemId);
  }

  endItemDrag(): void {
    this.#interaction.endItemDrag();
  }

  startListDrag(id: number): void {
    this.#interaction.startListDrag(id);
  }

  endListDrag(): void {
    this.#interaction.endListDrag();
  }

  openHelp(): void {
    this.#interaction.openHelp();
  }

  closeHelp(): void {
    this.#interaction.closeHelp();
  }

  toggleHelp(): void {
    this.#interaction.toggleHelp();
  }

  // ── transfers ────────────────────────────────────────────────────────────

  requestMergeLists(sourceId: number, targetId: number): void {
    this.#transfer.requestMergeLists(sourceId, targetId);
  }

  mergeLists(
    sourceId: number,
    targetId: number,
    sourceName?: string,
    targetName?: string,
  ): Promise<boolean> {
    return this.#transfer.mergeLists(sourceId, targetId, sourceName, targetName);
  }

  openTargetPicker(purpose: TargetPickerPurpose, itemIds: string[] = []): void {
    this.#transfer.openTargetPicker(purpose, itemIds);
  }

  openInsertPicker(): void {
    this.#transfer.openInsertPicker();
  }

  setPickerQuery(value: string): void {
    this.#transfer.setPickerQuery(value);
  }

  retryTargetSearch(): void {
    this.#transfer.retryTargetSearch();
  }

  closeTargetPicker(): void {
    this.#transfer.closeTargetPicker();
  }

  selectTarget(target: ListTarget): void {
    this.#transfer.selectTarget(target);
  }

  dismissTransferError(): void {
    this.#transfer.dismissTransferError();
  }

  dismissTransferNotice(): void {
    this.#transfer.dismissTransferNotice();
  }

  insertListToTarget(target: ListTarget): Promise<boolean> {
    return this.#transfer.insertListToTarget(target);
  }

  copyItemsToTarget(target: ListTarget, itemIds: string[]): Promise<boolean> {
    return this.#transfer.copyItemsToTarget(target, itemIds);
  }

  moveItemsToTarget(target: ListTarget, itemIds: string[]): Promise<boolean> {
    return this.#transfer.moveItemsToTarget(target, itemIds);
  }

  moveItemToTarget(itemId: string, target: ListTarget): Promise<boolean> {
    return this.#transfer.moveItemToTarget(itemId, target);
  }

  requestCopyOpenListInto(targetId: number, targetName?: string): void {
    this.#transfer.requestCopyOpenListInto(targetId, targetName);
  }

  copyOpenListInto(targetId: number, targetName: string): Promise<boolean> {
    return this.#transfer.copyOpenListInto(targetId, targetName);
  }

  duplicateList(id: number): Promise<boolean> {
    return this.#transfer.duplicateList(id);
  }

  // ── sidebar ──────────────────────────────────────────────────────────────

  refreshSidebar(options: { showLoading?: boolean } = {}): Promise<void> {
    return this.#sidebar.refreshSidebar(options);
  }

  applySidebarQuery(patch: SidebarQueryPatch): void {
    this.#sidebar.applySidebarQuery(patch);
  }

  setSidebarFilter(value: string): void {
    this.#sidebar.setSidebarFilter(value);
  }

  setSidebarSort(sort: SidebarSort): void {
    this.#sidebar.setSidebarSort(sort);
  }

  setSidebarSize(size: ListsSize): void {
    this.#sidebar.setSidebarSize(size);
  }

  clearSidebarFilter(): void {
    this.#sidebar.clearSidebarFilter();
  }

  loadSidebarPage(offset: number): void {
    this.#sidebar.loadSidebarPage(offset);
  }

  deleteList(id: number): Promise<boolean> {
    return this.#sidebar.deleteList(id);
  }

  pauseUndo(): void {
    this.#sidebar.pauseUndo();
  }

  resumeUndo(): void {
    this.#sidebar.resumeUndo();
  }

  dismissUndo(): void {
    this.#sidebar.dismissUndo();
  }

  restoreList(id: number): Promise<boolean> {
    return this.#sidebar.restoreList(id);
  }

  startRename(id: number): void {
    this.#sidebar.startRename(id);
  }

  setRenameValue(value: string): void {
    this.#sidebar.setRenameValue(value);
  }

  cancelRename(): void {
    this.#sidebar.cancelRename();
  }

  commitRename(): Promise<void> {
    return this.#sidebar.commitRename();
  }

  clearFocusRequest(): void {
    this.#sidebar.clearFocusRequest();
  }
}
