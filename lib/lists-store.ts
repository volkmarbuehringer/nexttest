import {
  listsApi,
  type ListsApi,
  type CopyItemsOutcome,
  type CopyListOutcome,
  type CreateOutcome,
  type InsertListOutcome,
  type ListTarget,
  type MergeOutcome,
  type MoveItemOutcome,
  type MoveItemsOutcome,
  type PatchOutcome,
  type RestoreOutcome,
  type SearchTargetsOutcome,
} from "@/lib/lists-api";
import type {
  ListsInitialData,
  ListsSidebarState,
  PendingListUndo,
  SaveStatus,
} from "@/lib/lists-client-types";
import { toListItems } from "@/lib/list-json";
import {
  UNTITLED_LIST_LABEL,
  MAX_LIST_NESTING_DEPTH,
  listLabel,
  type ListItem,
  type ListPatchInput,
  type ListState,
  type ListSummary,
  type SidebarSort,
} from "@/lib/list-types";
import {
  addItem as appendItem,
  appendNestedItem,
  buildVisibleItems,
  clearDoneItems,
  cloneItems,
  createItem,
  deleteItemAt,
  deleteNestedItem as deleteNestedItemIn,
  editItemFields,
  editNestedItemLabel,
  findNestedItemLabel,
  isNestedListItem,
  itemsFingerprint,
  moveNestedItem as moveNestedItemIn,
  parseItemsFingerprint,
  removeItemsByIds,
  setDoneByIds,
  shuffleItems,
  sortModeLabel,
  statusFilterLabel,
  toggleAllVisible,
  toggleSelected,
  toggleNestedItemDone,
  type ItemEdit,
  type SortMode,
  type StatusFilter,
  type UndoKind,
} from "@/lib/lists-state";
import {
  buildListsHref,
  listsPageLimit,
  LISTS_DEFAULT_PAGE_SIZE,
  LISTS_SIDEBAR_UNDO_WINDOW_MS,
  normalizeListsFilter,
  parseListsSearchParams,
  shouldDefaultOpenList,
  type ListsSize,
  type ListsUrlState,
} from "@/lib/lists-url";
import { moveItemInArray } from "@/lib/lists-keyboard";

export const LISTS_DRAFT_KEY = "lists:draft:new";

export interface DraftStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

interface ListDraft {
  title: string;
  description: string;
  items: ListItem[];
}

interface ListsItemUndo {
  kind: UndoKind;
  items: ListItem[];
}

/** Inline row editor draft: the item id plus every editable field. */
export interface ListsItemEditDraft extends ItemEdit {
  id: string;
}

type TargetPickerPurpose = "copy" | "move" | "insert";

interface ListsTargetPickerState {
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

function defaultView(): ListsViewState {
  return {
    query: "",
    status: "all",
    hideDone: false,
    sort: "manual",
    reverse: false,
    shuffleOrder: null,
  };
}

type ListsConfirmAction =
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

interface ListsConfirmDialog {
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

interface ListsStoreOptions {
  api?: ListsApi;
  /** undefined resolves window.sessionStorage lazily; null disables drafts. */
  storage?: DraftStorage | null;
  now?: () => number;
  onUrlChange?: (href: string, mode: "push" | "replace") => void;
}

export function isListsDirty(
  snapshot: Pick<
    ListsSnapshot,
    "title" | "description" | "itemsFingerprint" | "cleanTitle" | "cleanDescription" | "cleanItemsJSON"
  >,
): boolean {
  return (
    snapshot.title !== snapshot.cleanTitle ||
    snapshot.description !== snapshot.cleanDescription ||
    snapshot.itemsFingerprint !== snapshot.cleanItemsJSON
  );
}

function summaryFromState(state: ListState): ListSummary {
  return {
    id: state.id,
    title: state.title,
    description: state.description,
    updated_at: state.updated_at,
    count: state.items.length,
    doneCount: state.items.filter((item) => item.done === true).length,
  };
}

function applySummaryToSidebar(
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

function syncSidebarEntryLive(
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

function draftHasContent(draft: ListDraft): boolean {
  return (
    draft.title.trim() !== "" || draft.description.trim() !== "" || draft.items.length > 0
  );
}

function findNestedContainerDepth(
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

function idsKey(ids: number[] | null): string {
  return ids ? ids.join(",") : "";
}

interface KeepaliveSnapshot {
  listId: number;
  title: string;
  description: string;
  itemsFingerprint: string;
}

/**
 * Framework-agnostic /lists workspace store. Owns sidebar state and the editor
 * document (including autosave, draft, conflicts, undo notices and URL sync)
 * and exposes a cached immutable snapshot for useSyncExternalStore.
 */
export class ListsStore {
  #state: ListsSnapshot;
  readonly #api: ListsApi;
  readonly #now: () => number;
  readonly #onUrlChange:
    | ((href: string, mode: "push" | "replace") => void)
    | undefined;
  readonly #storageOption: DraftStorage | null | undefined;
  readonly #listeners = new Set<() => void>();

  #adoptedInitial: ListsInitialData;
  #initialized = false;
  #autosaveTimer: ReturnType<typeof setTimeout> | null = null;
  #undoTimer: ReturnType<typeof setTimeout> | null = null;
  #urlActive = true;
  #inFlight: { key: number | null; promise: Promise<boolean> } | null = null;
  #loadSeq = 0;
  #loadAbort: AbortController | null = null;
  #loadingListId: number | null = null;
  #sidebarSeq = 0;
  #sidebarAbort: AbortController | null = null;
  #saveGeneration = 0;
  #pickerDebounce: ReturnType<typeof setTimeout> | null = null;
  #pickerSeq = 0;
  #pickerAbort: AbortController | null = null;
  #noticeTimer: ReturnType<typeof setTimeout> | null = null;
  readonly #deletingIds = new Set<number>();
  readonly #undoCache = new Map<number, PendingListUndo>();
  #lastKeepalive = "";
  #lastKeepaliveState: KeepaliveSnapshot | null = null;

  constructor(initial: ListsInitialData, options: ListsStoreOptions = {}) {
    this.#api = options.api ?? listsApi;
    this.#storageOption = options.storage;
    this.#now = options.now ?? Date.now;
    this.#onUrlChange = options.onUrlChange;
    this.#adoptedInitial = initial;
    this.#state = this.#snapshotFromInitial(initial);
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  readonly getSnapshot = (): ListsSnapshot => this.#state;

  // ── lifecycle ────────────────────────────────────────────────────────────

  #snapshotFromInitial(initial: ListsInitialData): ListsSnapshot {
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
      picker: null,
      pickerQuery: "",
      pickerResults: [],
      pickerHasMore: false,
      pickerLoading: false,
      pickerError: "",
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

  /** Runs once after hydration: connectivity + session draft restoration. */
  init(): void {
    if (this.#initialized) return;
    this.#initialized = true;
    this.refreshOnlineStatus();
    if (this.#state.activeListId === null && !this.#state.draftRestored) {
      const draft = this.#readDraft();
      if (draft) {
        const fingerprint = itemsFingerprint(draft.items);
        this.#update({
          title: draft.title,
          description: draft.description,
          items: draft.items,
          itemsFingerprint: fingerprint,
          saveStatus: "dirty",
          draftRestored: true,
          saveError: "",
          conflict: null,
        });
      }
    }
    if (this.#state.pendingUndo !== null) this.#scheduleUndoExpiry();
  }

  /** Re-enable timers/URL sync after the route becomes visible again. */
  activate(): void {
    this.#urlActive = true;
    this.refreshOnlineStatus();
    if (this.#state.pendingUndo !== null) this.#scheduleUndoExpiry();
  }

  /** Pause timers, loads and URL sync while the route is hidden or unmounted. */
  deactivate(): void {
    this.#urlActive = false;
    this.#clearAutosave();
    this.#clearUndoTimer();
    this.#clearNoticeTimer();
    this.#clearPickerSearch();
    this.#loadSeq++;
    this.#loadAbort?.abort();
    this.#loadAbort = null;
    this.#loadingListId = null;
    this.#sidebarSeq++;
    this.#sidebarAbort?.abort();
    this.#sidebarAbort = null;
    const patch: Partial<ListsSnapshot> = {};
    if (this.#state.loadingList) patch.loadingList = false;
    if (this.#state.sidebar.loading) {
      patch.sidebar = { ...this.#state.sidebar, loading: false };
    }
    if (Object.keys(patch).length > 0) this.#update(patch);
  }

  /** Adopt a new server-rendered payload after a soft navigation to /lists. */
  async adoptServerState(initial: ListsInitialData): Promise<void> {
    if (initial === this.#adoptedInitial) return;
    if (this.#state.activeListId !== null && isListsDirty(this.#state)) {
      const flushed = await this.flushNow();
      if (!flushed && isListsDirty(this.#state)) return;
    }
    this.#adoptedInitial = initial;
    this.#cancelPendingWork();
    let next = this.#snapshotFromInitial(initial);
    if (next.activeListId === null) {
      const draft = this.#readDraft();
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
    this.#state = next;
    this.#emit();
    if (this.#state.pendingUndo !== null) this.#scheduleUndoExpiry();
  }

  #resetKeepalive(): void {
    this.#lastKeepalive = "";
    this.#lastKeepaliveState = null;
  }

  refreshOnlineStatus(): void {
    if (typeof navigator === "undefined") return;
    const offline = navigator.onLine === false;
    if (offline !== this.#state.offline) this.#update({ offline });
  }

  handleOffline(): void {
    if (!this.#state.offline) this.#update({ offline: true });
  }

  handleOnline(): void {
    if (this.#state.offline) this.#update({ offline: false });
    if (this.#state.activeListId !== null) {
      if (!this.#state.conflict && (this.#state.saveError !== "" || isListsDirty(this.#state))) {
        void this.saveNow(true);
      }
    } else if (this.#state.saveError !== "") {
      void this.saveNow(true);
    }
  }

  #cancelPendingWork(): void {
    this.#clearAutosave();
    this.#clearUndoTimer();
    this.#loadSeq++;
    this.#loadAbort?.abort();
    this.#loadAbort = null;
    this.#loadingListId = null;
    this.#sidebarSeq++;
    this.#sidebarAbort?.abort();
    this.#sidebarAbort = null;
    this.#clearPickerSearch();
    this.#clearNoticeTimer();
    this.#saveGeneration++;
    this.#inFlight = null;
    this.#resetKeepalive();
  }

  // ── draft storage ────────────────────────────────────────────────────────

  #getStorage(): DraftStorage | null {
    if (this.#storageOption !== undefined) return this.#storageOption;
    try {
      if (typeof window === "undefined") return null;
      return window.sessionStorage;
    } catch {
      return null;
    }
  }

  #readDraft(): ListDraft | null {
    const storage = this.#getStorage();
    if (!storage) return null;
    try {
      const raw = storage.getItem(LISTS_DRAFT_KEY);
      if (!raw) return null;
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
      const record = parsed as Record<string, unknown>;
      const draft: ListDraft = {
        title: typeof record.title === "string" ? record.title.slice(0, 200) : "",
        description:
          typeof record.description === "string" ? record.description.slice(0, 500) : "",
        items: Array.isArray(record.items) ? toListItems(record.items) : [],
      };
      return draftHasContent(draft) ? draft : null;
    } catch {
      return null;
    }
  }

  #writeDraft(state: ListsSnapshot): void {
    const storage = this.#getStorage();
    if (!storage) return;
    try {
      storage.setItem(
        LISTS_DRAFT_KEY,
        JSON.stringify({ title: state.title, description: state.description, items: state.items }),
      );
    } catch {
      // Storage full or unavailable — drafts are best-effort.
    }
  }

  #clearDraftStorage(): void {
    try {
      this.#getStorage()?.removeItem(LISTS_DRAFT_KEY);
    } catch {
      // ignore
    }
  }

  discardDraft(): void {
    this.#clearDraftStorage();
    if (this.#state.activeListId !== null) return;
    this.#saveGeneration++;
    this.#clearAutosave();
    this.#update({
      ...this.#newEditorFields(false),
      announcement: "Entwurf verworfen",
      announcementSeq: this.#state.announcementSeq + 1,
    });
  }

  // ── snapshot helpers ─────────────────────────────────────────────────────

  #emit(): void {
    for (const listener of [...this.#listeners]) listener();
  }

  #update(patch: Partial<ListsSnapshot>): void {
    this.#state = { ...this.#state, ...patch, clock: this.#now() };
    this.#emit();
  }

  announce(message: string): void {
    this.#update({
      announcement: message,
      announcementSeq: this.#state.announcementSeq + 1,
    });
  }

  /** Refresh the displayed clock so relative timestamps keep ticking. */
  tickClock(): void {
    if (this.#now() === this.#state.clock) return;
    this.#update({ clock: this.#now() });
  }

  #reorderLocked(): boolean {
    const view = this.#state.view;
    return (
      view.query.trim() !== "" ||
      view.status !== "all" ||
      view.hideDone ||
      view.sort !== "manual" ||
      view.reverse ||
      view.shuffleOrder !== null
    );
  }

  #urlState(): ListsUrlState {
    const state = this.#state;
    return {
      load: state.activeListId,
      isNew: state.activeListId === null,
      filter: state.sidebar.filter,
      sort: state.sidebar.sort,
      offset: state.sidebar.offset,
      size: state.sidebar.size === LISTS_DEFAULT_PAGE_SIZE ? null : state.sidebar.size,
      ids: state.sidebar.idsMode ? state.sidebar.ids : null,
      undo: state.pendingUndo?.id ?? null,
    };
  }

  #syncUrl(mode: "push" | "replace", override?: ListsUrlState): void {
    if (!this.#onUrlChange || !this.#urlActive) return;
    this.#onUrlChange(buildListsHref(override ?? this.#urlState()), mode);
  }

  #clearPickerSearch(): void {
    if (this.#pickerDebounce !== null) {
      clearTimeout(this.#pickerDebounce);
      this.#pickerDebounce = null;
    }
    this.#pickerSeq++;
    this.#pickerAbort?.abort();
    this.#pickerAbort = null;
  }

  #clearNoticeTimer(): void {
    if (this.#noticeTimer !== null) {
      clearTimeout(this.#noticeTimer);
      this.#noticeTimer = null;
    }
  }

  #pickerResetPatch(): Partial<ListsSnapshot> {
    this.#clearPickerSearch();
    return {
      picker: null,
      pickerQuery: "",
      pickerResults: [],
      pickerHasMore: false,
      pickerLoading: false,
      pickerError: "",
    };
  }

  #newEditorFields(restoreDraft: boolean): Partial<ListsSnapshot> {
    this.#clearNoticeTimer();
    const base: Partial<ListsSnapshot> = {
      activeListId: null,
      title: "",
      description: "",
      items: [],
      itemsFingerprint: "[]",
      loadedUpdatedAt: null,
      cleanTitle: "",
      cleanDescription: "",
      cleanItemsJSON: "[]",
      saveStatus: "saved",
      saveError: "",
      conflict: null,
      loadingList: false,
      loadError: "",
      failedLoadId: null,
      descriptionOpen: false,
      newItemLabel: "",
      editDraft: null,
      editingNestedId: null,
      nestedEditText: "",
      ...this.#pickerResetPatch(),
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
      draftRestored: false,
    };
    if (!restoreDraft) return base;
    const draft = this.#readDraft();
    if (!draft) return base;
    return {
      ...base,
      title: draft.title,
      description: draft.description,
      items: draft.items,
      itemsFingerprint: itemsFingerprint(draft.items),
      saveStatus: "dirty",
      draftRestored: true,
    };
  }

  #hydrateEditor(state: ListState): void {
    this.#clearAutosave();
    this.#saveGeneration++;
    this.#inFlight = null;
    this.#resetKeepalive();
    this.#clearNoticeTimer();
    this.#loadingListId = null;
    const items = cloneItems(state.items);
    const fingerprint = itemsFingerprint(items);
    const sidebar = applySummaryToSidebar(this.#state.sidebar, summaryFromState(state));
    this.#update({
      activeListId: state.id,
      title: state.title,
      description: state.description,
      items,
      itemsFingerprint: fingerprint,
      loadedUpdatedAt: state.updated_at,
      cleanTitle: state.title,
      cleanDescription: state.description,
      cleanItemsJSON: fingerprint,
      saveStatus: "saved",
      saveError: "",
      conflict: null,
      loadingList: false,
      loadError: "",
      failedLoadId: null,
      descriptionOpen: false,
      newItemLabel: "",
      editDraft: null,
      editingNestedId: null,
      nestedEditText: "",
      ...this.#pickerResetPatch(),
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
      draftRestored: false,
      sidebar,
    });
  }

  #replaceWithNewEditor(
    restoreDraft: boolean,
    extra: Partial<ListsSnapshot> = {},
  ): void {
    this.#clearAutosave();
    this.#saveGeneration++;
    this.#inFlight = null;
    this.#resetKeepalive();
    this.#clearNoticeTimer();
    this.#loadingListId = null;
    this.#update({ ...this.#newEditorFields(restoreDraft), ...extra });
  }

  #applyServerStateToSidebarOnly(state: ListState): void {
    const sidebar = applySummaryToSidebar(this.#state.sidebar, summaryFromState(state));
    if (sidebar !== this.#state.sidebar) this.#update({ sidebar });
  }

  // ── editor mutations ─────────────────────────────────────────────────────

  setTitle(value: string): void {
    if (value === this.#state.title) return;
    this.#applyEditorChange({ title: value });
  }

  setDescription(value: string): void {
    if (value === this.#state.description) return;
    this.#applyEditorChange({ description: value });
  }

  setDescriptionOpen(open: boolean): void {
    if (open === this.#state.descriptionOpen) return;
    this.#update({ descriptionOpen: open });
  }

  blurEditorField(): void {
    if (this.#state.activeListId === null) return;
    if (this.#state.conflict !== null) return;
    if (!isListsDirty(this.#state)) return;
    this.#scheduleAutosave(true);
  }

  setNewItemLabel(value: string): void {
    if (value === this.#state.newItemLabel) return;
    this.#update({ newItemLabel: value });
  }

  addItem(): void {
    const label = this.#state.newItemLabel.trim();
    if (!label) return;
    const item = createItem(label, crypto.randomUUID(), this.#now());
    this.#applyEditorChange(
      { items: appendItem(this.#state.items, item), newItemLabel: "" },
      { fast: true, announce: "Element hinzugefügt" },
    );
  }

  toggleItem(id: string): void {
    const item = this.#state.items.find((entry) => entry.id === id);
    if (!item || isNestedListItem(item)) return;
    const done = item.done !== true;
    const items = setDoneByIds(this.#state.items, new Set([id]), done, this.#now());
    this.#applyEditorChange(
      { items },
      { fast: true, announce: done ? "Als erledigt markiert" : "Als offen markiert" },
    );
  }

  deleteItem(id: string): void {
    const index = this.#state.items.findIndex((entry) => entry.id === id);
    if (index === -1) return;
    const snapshot = cloneItems(this.#state.items);
    const items = deleteItemAt(this.#state.items, index);
    const wasEditing = this.#state.editDraft?.id === id;
    const nestedEditingId = this.#state.editingNestedId;
    const clearsNestedEdit =
      nestedEditingId !== null &&
      findNestedItemLabel([this.#state.items[index]!], nestedEditingId) !== null;
    const selectedItemIds = new Set(this.#state.selectedItemIds);
    selectedItemIds.delete(id);
    this.#applyEditorChange(
      {
        items,
        selectedItemIds,
        openItemMenuId: null,
        ...(wasEditing ? { editDraft: null } : {}),
        ...(clearsNestedEdit
          ? { editingNestedId: null, nestedEditText: "" }
          : {}),
      },
      {
        fast: true,
        undo: { kind: "delete", items: snapshot },
        announce: "Element gelöscht",
      },
    );
  }

  undoItemChange(): void {
    if (this.#state.undoItem === null) return;
    const items = cloneItems(this.#state.undoItem.items);
    this.#applyEditorChange(
      { items },
      { fast: true, undo: null, announce: "Rückgängig gemacht" },
    );
  }

  startEdit(id: string): void {
    const item = this.#state.items.find((entry) => entry.id === id);
    if (!item || isNestedListItem(item)) return;
    this.#update({
      editingNestedId: null,
      nestedEditText: "",
      openItemMenuId: null,
      editDraft: {
        id,
        label: item.label,
        priority: item.priority ?? "",
        due: item.due ?? "",
        tags: (item.tags ?? []).join(", "),
      },
    });
  }

  #patchEditDraft(patch: Partial<ItemEdit>): void {
    const draft = this.#state.editDraft;
    if (!draft) return;
    const next = { ...draft, ...patch };
    if (
      next.label === draft.label &&
      next.priority === draft.priority &&
      next.due === draft.due &&
      next.tags === draft.tags
    ) {
      return;
    }
    this.#update({ editDraft: next });
  }

  setEditLabel(value: string): void {
    this.#patchEditDraft({ label: value });
  }

  setEditPriority(value: "" | ItemEdit["priority"]): void {
    this.#patchEditDraft({ priority: value });
  }

  setEditDue(value: string): void {
    this.#patchEditDraft({ due: value });
  }

  setEditTags(value: string): void {
    this.#patchEditDraft({ tags: value });
  }

  saveEdit(): void {
    const draft = this.#state.editDraft;
    if (!draft) return;
    const item = this.#state.items.find((entry) => entry.id === draft.id);
    const label = draft.label.trim();
    if (!item || isNestedListItem(item) || !label) {
      this.#update({ editDraft: null });
      return;
    }
    const items = this.#state.items.map((entry) =>
      entry.id === draft.id && !isNestedListItem(entry)
        ? editItemFields(
            entry,
            {
              label,
              priority: draft.priority,
              due: draft.due,
              tags: draft.tags,
            },
            this.#now(),
          )
        : entry,
    );
    this.#applyEditorChange(
      { items, editDraft: null, openItemMenuId: null },
      { fast: true, announce: "Element gespeichert" },
    );
  }

  cancelEdit(): void {
    if (this.#state.editDraft === null) return;
    this.#update({ editDraft: null, openItemMenuId: null });
  }

  // ── bulk selection and actions ───────────────────────────────────────────

  toggleSelectItem(id: string): void {
    if (!this.#state.items.some((item) => item.id === id)) return;
    this.#update({ selectedItemIds: toggleSelected(this.#state.selectedItemIds, id) });
  }

  clearSelection(): void {
    if (this.#state.selectedItemIds.size === 0) return;
    this.#update({ selectedItemIds: new Set() });
  }

  #visibleItemsForView(): ListItem[] {
    return buildVisibleItems(this.#state.items, this.#state.view, this.#now());
  }

  toggleSelectAllVisible(): void {
    this.#update({
      selectedItemIds: toggleAllVisible(
        this.#state.selectedItemIds,
        this.#visibleItemsForView().map((item) => item.id),
      ),
    });
  }

  // ── view-only controls (never persisted, reset on list load) ─────────────

  #updateView(patch: Partial<ListsViewState>): void {
    const next: ListsViewState = { ...this.#state.view, ...patch };
    const current = this.#state.view;
    if (
      next.query === current.query &&
      next.status === current.status &&
      next.hideDone === current.hideDone &&
      next.sort === current.sort &&
      next.reverse === current.reverse &&
      next.shuffleOrder === current.shuffleOrder
    ) {
      return;
    }
    this.#update({ view: next, openItemMenuId: null });
  }

  setViewQuery(query: string): void {
    this.#updateView({ query });
  }

  applyTagFilter(tag: string): void {
    const value = tag.trim();
    if (!value) return;
    this.#updateView({ query: value });
    this.announce(`Nach Tag „${tag}“ gefiltert`);
  }

  setStatusFilter(status: StatusFilter): void {
    this.#updateView({
      status,
      ...(status === "done" ? { hideDone: false } : {}),
    });
    this.announce(`Status: ${statusFilterLabel(status)}`);
  }

  setHideDone(value: boolean): void {
    this.#updateView({ hideDone: value });
    this.announce(value ? "Erledigte ausgeblendet" : "Erledigte eingeblendet");
  }

  setSortMode(mode: SortMode): void {
    this.#updateView({
      sort: mode,
      shuffleOrder: null,
      ...(mode === "manual" ? { reverse: false } : {}),
    });
    this.announce(
      mode === "manual"
        ? "Manuelle Reihenfolge"
        : `Ansicht: ${sortModeLabel(mode)} (nicht gespeichert)`,
    );
  }

  toggleReverse(): void {
    const reverse = !this.#state.view.reverse;
    this.#updateView({ reverse });
    this.announce(
      reverse ? "Ansicht umgekehrt (nicht gespeichert)" : "Ansicht zurückgedreht",
    );
  }

  reshuffle(): void {
    if (this.#state.items.length < 2) return;
    const shuffleOrder = shuffleItems(this.#state.items).map((item) => item.id);
    this.#updateView({ sort: "manual", shuffleOrder, reverse: false });
    this.announce("Ansicht gemischt (nicht gespeichert)");
  }

  clearViewFilters(): void {
    this.#updateView({ query: "", status: "all", hideDone: false });
    this.announce("Filter zurückgesetzt");
  }

  setDoneSelected(done: boolean): void {
    if (this.#state.selectedItemIds.size === 0) return;
    const ids = new Set(
      this.#state.items
        .filter((item) => !isNestedListItem(item) && this.#state.selectedItemIds.has(item.id))
        .map((item) => item.id),
    );
    if (ids.size === 0) return;
    const items = setDoneByIds(this.#state.items, ids, done, this.#now());
    this.#applyEditorChange(
      { items },
      {
        fast: true,
        undo: { kind: done ? "bulkDone" : "bulkOpen", items: cloneItems(this.#state.items) },
        announce: `${ids.size} ${ids.size === 1 ? "Element" : "Elemente"} als ${
          done ? "erledigt" : "offen"
        } markiert`,
      },
    );
  }

  deleteSelected(): void {
    if (this.#state.selectedItemIds.size === 0) return;
    const result = removeItemsByIds(this.#state.items, this.#state.selectedItemIds);
    if (result.removed.length === 0) return;
    this.#applyEditorChange(
      { items: result.items, selectedItemIds: new Set() },
      {
        fast: true,
        undo: { kind: "deleteSelected", items: cloneItems(this.#state.items) },
        announce:
          result.removed.length === 1
            ? "Ausgewähltes Element gelöscht"
            : `${result.removed.length} ausgewählte Elemente gelöscht`,
      },
    );
  }

  clearDone(): void {
    const result = clearDoneItems(this.#state.items);
    if (result.removedIds.length === 0) return;
    const removed = new Set(result.removedIds);
    const selectedItemIds = new Set(
      [...this.#state.selectedItemIds].filter((id) => !removed.has(id)),
    );
    this.#applyEditorChange(
      { items: result.items, selectedItemIds },
      {
        fast: true,
        undo: { kind: "clearDone", items: cloneItems(this.#state.items) },
        announce: "Erledigte Elemente gelöscht",
      },
    );
  }

  requestClearAll(): void {
    const count = this.#state.items.length;
    if (count === 0) return;
    this.#update({
      confirmDialog: {
        title: "Alle löschen bestätigen",
        message:
          count === 1
            ? "1 Eintrag dieser Liste wirklich löschen?"
            : `Alle ${count} Einträge dieser Liste wirklich löschen?`,
        confirmLabel: "Alle löschen",
        action: { kind: "clearAll" },
      },
    });
  }

  #applyClearAll(): void {
    const count = this.#state.items.length;
    if (count === 0) return;
    this.#applyEditorChange(
      { items: [], selectedItemIds: new Set() },
      {
        fast: true,
        undo: { kind: "clear", items: cloneItems(this.#state.items) },
        announce: count === 1 ? "Eintrag gelöscht" : `Alle ${count} Einträge gelöscht`,
      },
    );
  }

  resolveConfirm(accepted: boolean): void {
    const confirm = this.#state.confirmDialog;
    if (!confirm) return;
    this.#update({ confirmDialog: null });
    if (!accepted) return;
    if (confirm.action.kind === "clearAll") {
      this.#applyClearAll();
    } else if (confirm.action.kind === "copyInto") {
      void this.copyOpenListInto(confirm.action.targetId, confirm.action.targetName);
    } else {
      void this.mergeLists(
        confirm.action.sourceId,
        confirm.action.targetId,
        confirm.action.sourceName,
        confirm.action.targetName,
      );
    }
  }

  cancelConfirm(): void {
    this.resolveConfirm(false);
  }

  // ── keyboard grab, drag state and help ───────────────────────────────────

  setFocusedItemId(id: string | null): void {
    if (this.#state.focusedItemId === id) return;
    this.#update({ focusedItemId: id });
  }

  grabItem(id: string): void {
    const index = this.#state.items.findIndex((item) => item.id === id);
    if (index === -1 || this.#state.grabbedId === id) return;
    this.#update({
      grabbedId: id,
      announcement: `Element aufgenommen, Position ${index + 1} von ${this.#state.items.length}`,
      announcementSeq: this.#state.announcementSeq + 1,
    });
  }

  dropGrabbed(): void {
    const id = this.#state.grabbedId;
    if (id === null) return;
    const index = this.#state.items.findIndex((item) => item.id === id);
    const position = index === -1 ? 1 : index + 1;
    this.#update({
      grabbedId: null,
      announcement: `Abgelegt an Position ${position} von ${this.#state.items.length}`,
      announcementSeq: this.#state.announcementSeq + 1,
    });
  }

  cancelGrab(): void {
    if (this.#state.grabbedId === null) return;
    this.#update({
      grabbedId: null,
      announcement: "Verschieben abgebrochen",
      announcementSeq: this.#state.announcementSeq + 1,
    });
  }

  moveItem(from: number, to: number, options: { fast?: boolean } = {}): boolean {
    if (this.#reorderLocked()) return false;
    const next = moveItemInArray(this.#state.items, from, to);
    if (next === this.#state.items) return false;
    this.#applyEditorChange({ items: next }, { fast: options.fast !== false });
    return true;
  }

  #visibleReorderLocked(): boolean {
    const view = this.#state.view;
    return (
      view.query.trim() !== "" ||
      view.status !== "all" ||
      view.sort !== "manual" ||
      view.reverse ||
      view.shuffleOrder !== null
    );
  }

  /**
   * Move a row one step within the visible order by swapping it with its
   * nearest visible neighbour. With "Erledigte ausblenden" active, hidden
   * rows keep their slots; view filters and view-only orders still lock it.
   */
  moveItemVisible(id: string, direction: -1 | 1): boolean {
    if (this.#visibleReorderLocked()) return false;
    const items = this.#state.items;
    const index = items.findIndex((item) => item.id === id);
    if (index === -1) return false;
    const visible = this.#visibleItemsForView();
    const position = visible.findIndex((item) => item.id === id);
    if (position === -1) return false;
    const neighbour = visible[position + direction];
    if (!neighbour) return false;
    const target = items.findIndex((item) => item.id === neighbour.id);
    if (target === -1 || target === index) return false;
    const next = items.slice();
    [next[index], next[target]] = [next[target]!, next[index]!];
    this.#applyEditorChange(
      { items: next },
      {
        fast: true,
        announce:
          direction < 0 ? "Element nach oben verschoben" : "Element nach unten verschoben",
      },
    );
    return true;
  }

  toggleItemMenu(id: string): void {
    if (this.#state.openItemMenuId === id) {
      this.#update({ openItemMenuId: null });
      return;
    }
    this.#update({ openItemMenuId: id });
  }

  closeItemMenu(): void {
    if (this.#state.openItemMenuId === null) return;
    this.#update({ openItemMenuId: null });
  }

  startItemDrag(itemId: string): void {
    if (!this.#state.items.some((item) => item.id === itemId)) return;
    if (this.#state.draggedItemId === itemId && this.#state.draggedListId === null) return;
    this.#update({ draggedItemId: itemId, draggedListId: null });
  }

  endItemDrag(): void {
    if (this.#state.draggedItemId === null) return;
    this.#update({ draggedItemId: null });
  }

  startListDrag(id: number): void {
    if (this.#state.draggedListId === id && this.#state.draggedItemId === null) return;
    this.#update({ draggedListId: id, draggedItemId: null });
  }

  endListDrag(): void {
    if (this.#state.draggedListId === null) return;
    this.#update({ draggedListId: null });
  }

  openHelp(): void {
    if (this.#state.helpOpen) return;
    this.#update({
      helpOpen: true,
      announcement:
        "Tastatur-Hilfe geöffnet: Enter nimmt ein Element auf, Pfeile verschieben es, Enter legt es ab, Strg oder Cmd plus Pfeile verschieben direkt, Escape bricht ab, Strg oder Cmd plus Z macht die letzte Aktion rückgängig, Doppelklick auf den Elementtext bearbeitet es.",
      announcementSeq: this.#state.announcementSeq + 1,
    });
  }

  closeHelp(): void {
    if (!this.#state.helpOpen) return;
    this.#update({
      helpOpen: false,
      announcement: "Tastatur-Hilfe geschlossen",
      announcementSeq: this.#state.announcementSeq + 1,
    });
  }

  toggleHelp(): void {
    if (this.#state.helpOpen) this.closeHelp();
    else this.openHelp();
  }

  #sidebarLabel(entry: ListSummary): string {
    return listLabel(entry.title, entry.description);
  }

  requestMergeLists(sourceId: number, targetId: number): void {
    if (sourceId === targetId || this.#state.transferBusy) return;
    const sourceEntry = this.#state.sidebar.entries.find((entry) => entry.id === sourceId);
    const targetEntry = this.#state.sidebar.entries.find((entry) => entry.id === targetId);
    const activeId = this.#state.activeListId;
    const activeLabel = listLabel(this.#state.title, this.#state.description);
    const sourceName =
      sourceId === activeId
        ? activeLabel
        : sourceEntry
          ? this.#sidebarLabel(sourceEntry)
          : `Liste #${sourceId}`;
    const targetName =
      targetId === activeId
        ? activeLabel
        : targetEntry
          ? this.#sidebarLabel(targetEntry)
          : `Liste #${targetId}`;
    const count =
      sourceId === activeId ? this.#state.items.length : (sourceEntry?.count ?? null);
    this.#update({
      confirmDialog: {
        title: "Zusammenführen bestätigen",
        message:
          count !== null
            ? `Alle ${count} Einträge von "${sourceName}" in "${targetName}" kopieren?`
            : `Alle Einträge von "${sourceName}" in "${targetName}" kopieren?`,
        confirmLabel: "Kopieren",
        action: {
          kind: "mergeLists",
          sourceId,
          targetId,
          sourceName,
          targetName,
          count: count ?? 0,
        },
      },
    });
  }

  async mergeLists(
    sourceId: number,
    targetId: number,
    sourceName?: string,
    targetName?: string,
  ): Promise<boolean> {
    if (sourceId === targetId || this.#state.transferBusy) return false;
    const sourceEntry = this.#state.sidebar.entries.find((entry) => entry.id === sourceId);
    const targetEntry = this.#state.sidebar.entries.find((entry) => entry.id === targetId);
    const activeId = this.#state.activeListId;
    const activeLabel = listLabel(this.#state.title, this.#state.description);
    const resolvedSourceName =
      sourceName ??
      (sourceId === activeId
        ? activeLabel
        : sourceEntry
          ? this.#sidebarLabel(sourceEntry)
          : `Liste #${sourceId}`);
    const resolvedTargetName =
      targetName ??
      (targetId === activeId
        ? activeLabel
        : targetEntry
          ? this.#sidebarLabel(targetEntry)
          : `Liste #${targetId}`);
    const sourceCount =
      sourceId === activeId ? this.#state.items.length : (sourceEntry?.count ?? 0);
    const loadToken = this.#loadSeq;
    this.#update({ transferBusy: true, transferError: "" });
    try {
      if (activeId === sourceId || activeId === targetId) {
        const flushed = await this.#flushForTransfer();
        if (!flushed) return false;
        if (loadToken !== this.#loadSeq || this.#state.activeListId !== activeId) {
          this.#update({ transferError: "Die Liste wurde gewechselt – Aktion abgebrochen" });
          return false;
        }
      }
      const baseTitle = this.#state.title;
      const baseDescription = this.#state.description;
      const sourcePrecondition =
        sourceId === this.#state.activeListId
          ? (this.#state.loadedUpdatedAt ?? undefined)
          : sourceEntry?.updated_at;
      let outcome: MergeOutcome;
      try {
        outcome = await this.#api.merge(sourceId, targetId, sourcePrecondition);
      } catch {
        outcome = { status: "error", network: true };
      }
      if (loadToken !== this.#loadSeq) {
        this.#update({ transferError: "Die Liste wurde gewechselt – Aktion abgebrochen" });
        return false;
      }
      if (outcome.status === "ok") {
        if (this.#state.activeListId === targetId) {
          this.#applyTransferSourceState(
            outcome.target,
            baseTitle,
            baseDescription,
            null,
            null,
          );
        } else {
          const sidebar = applySummaryToSidebar(
            this.#state.sidebar,
            summaryFromState(outcome.target),
          );
          this.#update({ sidebar, transferBusy: false, transferError: "" });
        }
        this.#setTransferNotice(`Alle Einträge in „${resolvedTargetName}“ kopiert`);
        void this.refreshSidebar({ showLoading: false });
        return true;
      }
      if (outcome.status === "conflict") {
        const server = outcome.state;
        if (server.id === this.#state.activeListId) {
          this.#update({
            conflict: server,
            saveStatus: "error",
            transferBusy: false,
          });
        } else {
          const sidebar = applySummaryToSidebar(
            this.#state.sidebar,
            summaryFromState(server),
          );
          this.#update({
            sidebar: {
              ...sidebar,
              error: `Die Liste "${resolvedSourceName}" wurde zwischenzeitlich geändert. Bitte erneut ziehen.`,
            },
            transferBusy: false,
          });
        }
        return false;
      }
      const message =
        outcome.status === "not_found"
          ? "Liste nicht gefunden"
          : outcome.status === "bad_request"
            ? sourceCount === 0
              ? "Die Quellliste ist leer"
              : "Zusammenführen nicht möglich"
            : outcome.network
              ? "Zusammenführen fehlgeschlagen (Netzwerkfehler)"
              : "Zusammenführen fehlgeschlagen";
      this.#update({ transferBusy: false, transferError: message });
      return false;
    } finally {
      if (this.#state.transferBusy) this.#update({ transferBusy: false });
    }
  }

  // ── nested list snapshots ────────────────────────────────────────────────

  toggleNestedItem(id: string): void {
    const next = toggleNestedItemDone(this.#state.items, id, this.#now());
    if (next === this.#state.items) return;
    this.#applyEditorChange({ items: next }, { fast: true });
  }

  deleteNestedItem(id: string): void {
    const next = deleteNestedItemIn(this.#state.items, id, this.#now());
    if (next === this.#state.items) return;
    const snapshot = cloneItems(this.#state.items);
    const editedId = this.#state.editingNestedId;
    const clearsEdit =
      editedId !== null && findNestedItemLabel(next, editedId) === null;
    this.#applyEditorChange(
      {
        items: next,
        openItemMenuId: null,
        ...(clearsEdit ? { editingNestedId: null, nestedEditText: "" } : {}),
      },
      {
        fast: true,
        undo: { kind: "delete", items: snapshot },
        announce: "Element aus Unterliste gelöscht",
      },
    );
  }

  moveNestedItem(id: string, direction: -1 | 1): void {
    const next = moveNestedItemIn(this.#state.items, id, direction, this.#now());
    if (next === this.#state.items) return;
    this.#applyEditorChange(
      { items: next, openItemMenuId: null },
      {
        fast: true,
        announce:
          direction < 0
            ? "In Unterliste nach oben verschoben"
            : "In Unterliste nach unten verschoben",
      },
    );
  }

  startNestedEdit(id: string): void {
    const label = findNestedItemLabel(this.#state.items, id);
    if (label === null) return;
    this.#update({
      editDraft: null,
      editingNestedId: id,
      nestedEditText: label,
      openItemMenuId: null,
    });
  }

  setNestedEditText(value: string): void {
    if (this.#state.editingNestedId === null) return;
    if (value === this.#state.nestedEditText) return;
    this.#update({ nestedEditText: value });
  }

  saveNestedEdit(): void {
    const id = this.#state.editingNestedId;
    if (id === null) return;
    const label = this.#state.nestedEditText.trim();
    if (!label) {
      this.#update({ editingNestedId: null, nestedEditText: "" });
      return;
    }
    const next = editNestedItemLabel(this.#state.items, id, label, this.#now());
    if (next === this.#state.items) {
      this.#update({ editingNestedId: null, nestedEditText: "" });
      return;
    }
    this.#applyEditorChange(
      { items: next, editingNestedId: null, nestedEditText: "", openItemMenuId: null },
      { fast: true, announce: "Name geändert" },
    );
  }

  cancelNestedEdit(): void {
    if (this.#state.editingNestedId === null) return;
    this.#update({ editingNestedId: null, nestedEditText: "", openItemMenuId: null });
  }

  addNestedItem(parentId: string, label: string): boolean {
    const trimmed = label.trim();
    if (!parentId || !trimmed) return false;
    const parentDepth = findNestedContainerDepth(this.#state.items, parentId);
    if (parentDepth === null || parentDepth + 1 > MAX_LIST_NESTING_DEPTH) return false;
    const now = this.#now();
    const item = createItem(trimmed, crypto.randomUUID(), now);
    const next = appendNestedItem(this.#state.items, parentId, item, now);
    if (next === this.#state.items) return false;
    this.#applyEditorChange(
      { items: next },
      { fast: true, announce: "Element zur Unterliste hinzugefügt" },
    );
    return true;
  }

  #applyEditorChange(
    patch: Partial<ListsSnapshot>,
    options: { fast?: boolean; undo?: ListsItemUndo | null; announce?: string } = {},
  ): void {
    // Transfers hold a server-side snapshot of the source items; block item
    // edits while one is in flight so the response cannot overwrite them.
    // Title/description edits are allowed and rebased by #applyTransferSourceState.
    if (this.#state.transferBusy && patch.transferBusy !== false && patch.items !== undefined) {
      return;
    }
    const current = this.#state;
    const merged: ListsSnapshot = {
      ...current,
      ...patch,
      itemsFingerprint:
        patch.items !== undefined ? itemsFingerprint(patch.items) : current.itemsFingerprint,
      undoItem: options.undo !== undefined ? options.undo : null,
    };
    if (options.announce !== undefined) {
      merged.announcement = options.announce;
      merged.announcementSeq = current.announcementSeq + 1;
    }
    const dirty = isListsDirty(merged);
    if (merged.items !== undefined) {
      const ids = new Set(merged.items.map((item) => item.id));
      if (merged.grabbedId !== null && !ids.has(merged.grabbedId)) merged.grabbedId = null;
      if (merged.draggedItemId !== null && !ids.has(merged.draggedItemId)) {
        merged.draggedItemId = null;
      }
      if (merged.focusedItemId !== null && !ids.has(merged.focusedItemId)) {
        merged.focusedItemId = null;
      }
    }
    if (dirty && (merged.saveStatus === "saved" || merged.saveStatus === "error")) {
      merged.saveStatus = "dirty";
    } else if (!dirty && merged.saveStatus === "dirty") {
      merged.saveStatus = "saved";
    }
    if (merged.activeListId === null) {
      if (dirty) {
        this.#writeDraft(merged);
      } else {
        this.#clearDraftStorage();
        merged.draftRestored = false;
      }
    }
    merged.sidebar = syncSidebarEntryLive(merged.sidebar, merged);
    this.#state = { ...merged, clock: this.#now() };
    this.#emit();
    if (dirty && merged.activeListId !== null) {
      this.#scheduleAutosave(options.fast === true);
    } else {
      this.#clearAutosave();
    }
  }

  discardChanges(): void {
    this.#clearAutosave();
    this.#saveGeneration++;
    if (this.#state.activeListId === null) this.#clearDraftStorage();
    const items = parseItemsFingerprint(this.#state.cleanItemsJSON);
    const fingerprint = itemsFingerprint(items);
    let snapshot: ListsSnapshot = {
      ...this.#state,
      title: this.#state.cleanTitle,
      description: this.#state.cleanDescription,
      items,
      itemsFingerprint: fingerprint,
      saveStatus: "saved",
      saveError: "",
      conflict: null,
      editDraft: null,
      editingNestedId: null,
      nestedEditText: "",
      selectedItemIds: new Set(),
      confirmDialog: null,
      draggedItemId: null,
      draggedListId: null,
      grabbedId: null,
      focusedItemId: null,
      openItemMenuId: null,
      helpOpen: false,
      undoItem: null,
      draftRestored: false,
      descriptionOpen: false,
      clock: this.#now(),
    };
    snapshot = { ...snapshot, sidebar: syncSidebarEntryLive(snapshot.sidebar, snapshot) };
    this.#state = snapshot;
    this.#emit();
  }

  reloadFromServer(): void {
    const serverState = this.#state.conflict;
    if (!serverState) return;
    this.#hydrateEditor(serverState);
  }

  forceOverwrite(): void {
    const serverState = this.#state.conflict;
    if (!serverState) return;
    this.#update({ conflict: null, loadedUpdatedAt: serverState.updated_at });
    void this.saveNow();
  }

  dismissSaveError(): void {
    if (this.#state.saveError === "") return;
    const saveStatus =
      this.#state.saveStatus === "error" && this.#state.conflict === null
        ? isListsDirty(this.#state)
          ? "dirty"
          : "saved"
        : this.#state.saveStatus;
    this.#update({ saveError: "", saveStatus });
  }

  // ── saving ───────────────────────────────────────────────────────────────

  #clearAutosave(): void {
    if (this.#autosaveTimer !== null) {
      clearTimeout(this.#autosaveTimer);
      this.#autosaveTimer = null;
    }
  }

  #scheduleAutosave(fast = false): void {
    this.#clearAutosave();
    if (this.#state.activeListId === null) return;
    if (this.#state.conflict !== null) return;
    if (!isListsDirty(this.#state)) return;
    this.#autosaveTimer = setTimeout(
      () => {
        this.#autosaveTimer = null;
        if (this.#state.conflict !== null) return;
        if (this.#state.activeListId === null) return;
        if (!isListsDirty(this.#state)) return;
        void this.saveNow();
      },
      fast ? 300 : 1500,
    );
  }

  #buildPartial(state: ListsSnapshot): ListPatchInput {
    const partial: ListPatchInput = {};
    if (state.title !== state.cleanTitle) partial.title = state.title;
    if (state.description !== state.cleanDescription) partial.description = state.description;
    if (state.itemsFingerprint !== state.cleanItemsJSON) partial.items = state.items;
    return partial;
  }

  #matchesServerContent(
    server: ListState,
    title: string,
    description: string,
    canonicalItemsFingerprint: string,
  ): boolean {
    return (
      server.title === title.trim() &&
      server.description === description.trim() &&
      itemsFingerprint(toListItems(server.items)) === canonicalItemsFingerprint
    );
  }

  #adoptServerStateSaved(server: ListState): void {
    const items = cloneItems(server.items);
    const fingerprint = itemsFingerprint(items);
    this.#resetKeepalive();
    this.#update({
      activeListId: server.id,
      title: server.title,
      description: server.description,
      items,
      itemsFingerprint: fingerprint,
      loadedUpdatedAt: server.updated_at,
      cleanTitle: server.title,
      cleanDescription: server.description,
      cleanItemsJSON: fingerprint,
      saveStatus: "saved",
      saveError: "",
      conflict: null,
      sidebar: applySummaryToSidebar(this.#state.sidebar, summaryFromState(server)),
    });
  }

  #advanceBaselineFromServer(server: ListState): void {
    const cleanItemsJSON = itemsFingerprint(toListItems(server.items));
    let sidebar = applySummaryToSidebar(this.#state.sidebar, summaryFromState(server));
    sidebar = syncSidebarEntryLive(sidebar, this.#state);
    this.#update({
      loadedUpdatedAt: server.updated_at,
      cleanTitle: server.title,
      cleanDescription: server.description,
      cleanItemsJSON,
      sidebar,
    });
  }

  async #performPatch(): Promise<boolean> {
    for (let attempt = 0; attempt < 2; attempt++) {
      const current = this.#state;
      const listId = current.activeListId;
      if (listId === null) return false;
      const generation = this.#saveGeneration;
      const sentTitle = current.title;
      const sentDescription = current.description;
      const sentItemsJSON = current.itemsFingerprint;
      const sentUpdatedAt = current.loadedUpdatedAt;
      const partial = this.#buildPartial(current);
      const body: ListPatchInput =
        Object.keys(partial).length > 0
          ? partial
          : { title: current.title, description: current.description, items: current.items };
      this.#update({ saveStatus: "saving", saveError: "" });
      let outcome: PatchOutcome;
      try {
        outcome = await this.#api.patchList(listId, body, sentUpdatedAt ?? undefined);
      } catch {
        outcome = { status: "error", network: true };
      }
      if (outcome.status === "ok") {
        const state = outcome.state;
        if (generation !== this.#saveGeneration) {
          this.#applyServerStateToSidebarOnly(state);
          return false;
        }
        const drifted =
          this.#state.title !== sentTitle ||
          this.#state.description !== sentDescription ||
          this.#state.itemsFingerprint !== sentItemsJSON;
        if (drifted) {
          const cleanItemsJSON = itemsFingerprint(toListItems(state.items));
          const sidebar = syncSidebarEntryLive(
            applySummaryToSidebar(this.#state.sidebar, summaryFromState(state)),
            this.#state,
          );
          const next: ListsSnapshot = {
            ...this.#state,
            loadedUpdatedAt: state.updated_at,
            cleanTitle: state.title,
            cleanDescription: state.description,
            cleanItemsJSON,
            saveError: "",
            conflict: null,
            sidebar,
          };
          const dirty = isListsDirty(next);
          this.#update({
            loadedUpdatedAt: state.updated_at,
            cleanTitle: state.title,
            cleanDescription: state.description,
            cleanItemsJSON,
            saveStatus: dirty ? "dirty" : "saved",
            saveError: "",
            conflict: null,
            sidebar,
          });
          this.#resetKeepalive();
          if (dirty) this.#scheduleAutosave();
          else this.#clearAutosave();
          return true;
        }
        const fingerprint = itemsFingerprint(state.items);
        this.#resetKeepalive();
        this.#update({
          activeListId: state.id,
          title: state.title,
          description: state.description,
          items: state.items,
          itemsFingerprint: fingerprint,
          loadedUpdatedAt: state.updated_at,
          cleanTitle: state.title,
          cleanDescription: state.description,
          cleanItemsJSON: fingerprint,
          saveStatus: "saved",
          saveError: "",
          conflict: null,
          sidebar: applySummaryToSidebar(this.#state.sidebar, summaryFromState(state)),
        });
        return true;
      }
      if (generation !== this.#saveGeneration) return false;
      if (outcome.status === "conflict") {
        const server = outcome.state;
        if (
          this.#matchesServerContent(
            server,
            this.#state.title,
            this.#state.description,
            itemsFingerprint(toListItems(this.#state.items)),
          )
        ) {
          this.#adoptServerStateSaved(server);
          return true;
        }
        const keepalive = this.#lastKeepaliveState;
        if (
          attempt === 0 &&
          keepalive !== null &&
          keepalive.listId === server.id &&
          this.#matchesServerContent(
            server,
            keepalive.title,
            keepalive.description,
            keepalive.itemsFingerprint,
          )
        ) {
          // Our own keepalive PATCH advanced updated_at; rebase and retry.
          this.#resetKeepalive();
          this.#advanceBaselineFromServer(server);
          continue;
        }
        this.#update({ conflict: server, saveStatus: "error" });
        return false;
      }
      if (outcome.status === "not_found") {
        this.#update({ saveStatus: "error", saveError: "Liste nicht gefunden." });
        return false;
      }
      this.#update({
        saveStatus: "error",
        saveError: outcome.network
          ? "Speichern fehlgeschlagen (Netzwerkfehler)"
          : "Speichern fehlgeschlagen",
      });
      return false;
    }
    return false;
  }

  async #performCreate(manual: boolean): Promise<boolean> {
    if (!manual) return false;
    const current = this.#state;
    if (current.activeListId !== null) return false;
    if (!current.title.trim() && !current.description.trim()) {
      this.#update({ saveError: "Gib deiner Liste einen Titel oder eine Beschreibung ein." });
      return false;
    }
    const generation = this.#saveGeneration;
    const sentTitle = current.title;
    const sentDescription = current.description;
    const sentItemsJSON = current.itemsFingerprint;
    this.#update({ saveStatus: "saving", saveError: "" });
    let outcome: CreateOutcome;
    try {
      outcome = await this.#api.createList({
        title: current.title,
        description: current.description,
        items: current.items,
      });
    } catch {
      outcome = { status: "error", network: true };
    }
    if (outcome.status === "ok") {
      const state = outcome.state;
      if (generation !== this.#saveGeneration || this.#state.activeListId !== null) {
        void this.refreshSidebar({ showLoading: false });
        return true;
      }
      this.#clearDraftStorage();
      const summary = summaryFromState(state);
      const fingerprint = itemsFingerprint(state.items);
      let sidebar = applySummaryToSidebar(this.#state.sidebar, summary);
      const hadEntry = sidebar.entries.some((entry) => entry.id === summary.id);
      if (!hadEntry) {
        sidebar = {
          ...sidebar,
          entries: [summary, ...sidebar.entries],
          total: sidebar.total + 1,
        };
      }
      const drifted =
        this.#state.title !== sentTitle ||
        this.#state.description !== sentDescription ||
        this.#state.itemsFingerprint !== sentItemsJSON;
      if (drifted) {
        const base: ListsSnapshot = {
          ...this.#state,
          activeListId: state.id,
          view: defaultView(),
          loadedUpdatedAt: state.updated_at,
          cleanTitle: state.title,
          cleanDescription: state.description,
          cleanItemsJSON: fingerprint,
          saveStatus: "saved",
          saveError: "",
          conflict: null,
          draftRestored: false,
        };
        const dirty = isListsDirty(base);
        const nextState: ListsSnapshot = {
          ...base,
          saveStatus: dirty ? "dirty" : "saved",
        };
        this.#state = {
          ...nextState,
          sidebar: syncSidebarEntryLive(sidebar, nextState),
          clock: this.#now(),
        };
        this.#emit();
        this.#resetKeepalive();
        this.#syncUrl("push");
        if (dirty) this.#scheduleAutosave();
        else this.#clearAutosave();
        void this.refreshSidebar({ showLoading: false });
        return true;
      }
      this.#resetKeepalive();
      this.#update({
        activeListId: state.id,
        view: defaultView(),
        title: state.title,
        description: state.description,
        items: state.items,
        itemsFingerprint: fingerprint,
        loadedUpdatedAt: state.updated_at,
        cleanTitle: state.title,
        cleanDescription: state.description,
        cleanItemsJSON: fingerprint,
        saveStatus: "saved",
        saveError: "",
        conflict: null,
        draftRestored: false,
        editDraft: null,
        sidebar,
      });
      this.#syncUrl("push");
      void this.refreshSidebar({ showLoading: false });
      return true;
    }
    if (generation === this.#saveGeneration && this.#state.activeListId === null) {
      this.#update({
        saveStatus: "error",
        saveError: outcome.network
          ? "Speichern fehlgeschlagen (Netzwerkfehler)"
          : "Speichern fehlgeschlagen",
      });
    }
    return false;
  }

  saveNow(manual = false): Promise<boolean> {
    const key = this.#state.activeListId;
    if (this.#inFlight && this.#inFlight.key === key) return this.#inFlight.promise;
    const promise =
      key === null
        ? manual
          ? this.#performCreate(true)
          : Promise.resolve(false)
        : this.#performPatch();
    this.#inFlight = { key, promise };
    const clear = (): void => {
      if (this.#inFlight && this.#inFlight.promise === promise) this.#inFlight = null;
    };
    promise.then(clear, clear);
    return promise;
  }

  create(): Promise<boolean> {
    return this.#state.activeListId === null ? this.saveNow(true) : this.flushNow();
  }

  retrySave(): void {
    if (this.#state.offline) return;
    void this.saveNow(true);
  }

  async flushNow(): Promise<boolean> {
    this.#clearAutosave();
    const key = this.#state.activeListId;
    if (this.#inFlight && this.#inFlight.key === key) {
      await this.#inFlight.promise.catch(() => false);
    }
    if (this.#state.conflict !== null) return false;
    if (!isListsDirty(this.#state)) return true;
    if (this.#state.activeListId === null) return false;
    return this.saveNow();
  }

  flushKeepalive(): void {
    this.#clearAutosave();
    const state = this.#state;
    if (state.activeListId === null) return;
    if (state.conflict !== null) return;
    if (this.#inFlight !== null) return;
    if (!isListsDirty(state)) return;
    const partial = this.#buildPartial(state);
    if (Object.keys(partial).length === 0) return;
    const fingerprint = `${state.activeListId}|${state.loadedUpdatedAt ?? ""}|${JSON.stringify(partial)}`;
    if (fingerprint === this.#lastKeepalive) return;
    this.#lastKeepalive = fingerprint;
    const sentItems = partial.items ?? state.items;
    this.#lastKeepaliveState = {
      listId: state.activeListId,
      title: (partial.title ?? state.title).trim(),
      description: (partial.description ?? state.description).trim(),
      itemsFingerprint: itemsFingerprint(toListItems(sentItems)),
    };
    this.#api.sendKeepalivePatch(state.activeListId, partial, state.loadedUpdatedAt ?? undefined);
  }

  // ── target picker + insert list ──────────────────────────────────────────

  openTargetPicker(purpose: TargetPickerPurpose, itemIds: string[] = []): void {
    if (this.#state.activeListId === null) {
      this.#update({ transferError: "Bitte zuerst eine Liste öffnen" });
      return;
    }
    if (purpose !== "insert" && itemIds.length === 0) {
      this.#update({ transferError: "Keine Elemente ausgewählt" });
      return;
    }
    this.#clearPickerSearch();
    this.#update({
      picker: { purpose, itemIds: [...itemIds] },
      pickerQuery: "",
      pickerResults: [],
      pickerHasMore: false,
      pickerLoading: true,
      pickerError: "",
      transferError: "",
    });
    void this.#runTargetSearch("");
  }

  openInsertPicker(): void {
    this.openTargetPicker("insert", []);
  }

  setPickerQuery(value: string): void {
    if (this.#state.picker === null) return;
    this.#update({ pickerQuery: value });
    if (this.#pickerDebounce !== null) clearTimeout(this.#pickerDebounce);
    this.#pickerDebounce = setTimeout(() => {
      this.#pickerDebounce = null;
      if (this.#state.picker === null) return;
      void this.#runTargetSearch(this.#state.pickerQuery);
    }, 250);
  }

  retryTargetSearch(): void {
    if (this.#state.picker === null) return;
    if (this.#pickerDebounce !== null) {
      clearTimeout(this.#pickerDebounce);
      this.#pickerDebounce = null;
    }
    void this.#runTargetSearch(this.#state.pickerQuery);
  }

  async #runTargetSearch(query: string): Promise<void> {
    if (this.#state.picker === null) return;
    const seq = ++this.#pickerSeq;
    this.#pickerAbort?.abort();
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    this.#pickerAbort = controller;
    this.#update({ pickerLoading: true, pickerError: "" });
    let outcome: SearchTargetsOutcome;
    try {
      outcome = await this.#api.searchTargets(query, controller?.signal);
    } catch {
      outcome = { status: "error", network: true };
    }
    if (seq !== this.#pickerSeq) return;
    if (this.#pickerAbort === controller) this.#pickerAbort = null;
    if (this.#state.picker === null) return;
    if (outcome.status === "ok") {
      const loadedId = this.#state.activeListId;
      this.#update({
        pickerResults: outcome.targets.filter((target) => target.id !== loadedId),
        pickerHasMore: outcome.hasMore,
        pickerLoading: false,
        pickerError: "",
      });
    } else {
      this.#update({
        pickerResults: [],
        pickerHasMore: false,
        pickerLoading: false,
        pickerError: outcome.network
          ? "Listen konnten nicht geladen werden (Netzwerkfehler)."
          : "Listen konnten nicht geladen werden.",
      });
    }
  }

  closeTargetPicker(): void {
    if (this.#state.picker === null) return;
    this.#update({ ...this.#pickerResetPatch() });
  }

  selectTarget(target: ListTarget): void {
    const picker = this.#state.picker;
    if (picker === null) return;
    this.closeTargetPicker();
    if (picker.purpose === "insert") {
      void this.insertListToTarget(target);
    } else if (picker.purpose === "copy") {
      void this.copyItemsToTarget(target, picker.itemIds);
    } else if (picker.itemIds.length === 1) {
      void this.moveItemToTarget(picker.itemIds[0]!, target);
    } else {
      void this.moveItemsToTarget(target, picker.itemIds);
    }
  }

  dismissTransferError(): void {
    if (this.#state.transferError === "") return;
    this.#update({ transferError: "" });
  }

  dismissTransferNotice(): void {
    if (this.#state.transferNotice === "") return;
    this.#clearNoticeTimer();
    this.#update({ transferNotice: "" });
  }

  #setTransferNotice(message: string): void {
    this.#clearNoticeTimer();
    this.#update({
      transferNotice: message,
      announcement: message,
      announcementSeq: this.#state.announcementSeq + 1,
    });
    this.#noticeTimer = setTimeout(() => {
      this.#noticeTimer = null;
      if (this.#state.transferNotice === message) this.#update({ transferNotice: "" });
    }, 5000);
  }

  async #flushForTransfer(): Promise<boolean> {
    const flushed = await this.flushNow();
    if (!flushed) {
      this.#update({
        transferError:
          this.#state.conflict !== null
            ? "Konflikt zuerst lösen – Aktion abgebrochen"
            : "Speichern fehlgeschlagen – Aktion abgebrochen",
      });
    }
    return flushed;
  }

  #targetLabel(target: ListTarget): string {
    return listLabel(
      target.title,
      target.description,
      `${UNTITLED_LIST_LABEL} (#${target.id})`,
    );
  }

  /**
   * Adopt a transfer's source state after flushing pending edits. Local title
   * or description typed while the request was in flight stays dirty; item
   * edits are replaced by the server's authoritative source list.
   */
  #applyTransferSourceState(
    state: ListState,
    baseTitle: string,
    baseDescription: string,
    targetState: ListState | null,
    selection: Set<string> | null,
  ): void {
    const items = cloneItems(state.items);
    const fingerprint = itemsFingerprint(items);
    const drifted =
      this.#state.title !== baseTitle || this.#state.description !== baseDescription;
    let sidebar = applySummaryToSidebar(this.#state.sidebar, summaryFromState(state));
    if (targetState !== null) {
      sidebar = applySummaryToSidebar(sidebar, summaryFromState(targetState));
    }
    const selectedItemIds =
      selection === null ? this.#state.selectedItemIds : selection;
    const editDraft =
      this.#state.editDraft !== null &&
      items.some((item) => item.id === this.#state.editDraft!.id)
        ? this.#state.editDraft
        : null;
    const editingNestedId =
      this.#state.editingNestedId !== null &&
      findNestedItemLabel(items, this.#state.editingNestedId) !== null
        ? this.#state.editingNestedId
        : null;
    const nestedEditText = editingNestedId === null ? "" : this.#state.nestedEditText;
    if (drifted) {
      this.#applyEditorChange(
        {
          items,
          itemsFingerprint: fingerprint,
          loadedUpdatedAt: state.updated_at,
          cleanTitle: state.title,
          cleanDescription: state.description,
          cleanItemsJSON: fingerprint,
          saveError: "",
          conflict: null,
          transferBusy: false,
          transferError: "",
          selectedItemIds,
          editDraft,
          editingNestedId,
          nestedEditText,
          openItemMenuId: null,
          sidebar,
        },
        { fast: false },
      );
    } else {
      const next: ListsSnapshot = {
        ...this.#state,
        title: state.title,
        description: state.description,
        items,
        itemsFingerprint: fingerprint,
        loadedUpdatedAt: state.updated_at,
        cleanTitle: state.title,
        cleanDescription: state.description,
        cleanItemsJSON: fingerprint,
        saveStatus: "saved",
        saveError: "",
        conflict: null,
        transferBusy: false,
        transferError: "",
        selectedItemIds,
        editDraft,
        editingNestedId,
        nestedEditText,
        openItemMenuId: null,
        sidebar,
      };
      next.sidebar = syncSidebarEntryLive(sidebar, next);
      this.#state = { ...next, clock: this.#now() };
      this.#emit();
    }
  }

  async insertListToTarget(target: ListTarget): Promise<boolean> {
    const hostId = this.#state.activeListId;
    if (hostId === null || this.#state.transferBusy) return false;
    if (target.count === 0) {
      this.#update({ transferError: "Die Quellliste ist leer" });
      return false;
    }
    const loadToken = this.#loadSeq;
    this.#update({ transferBusy: true, transferError: "" });
    try {
      const flushed = await this.#flushForTransfer();
      if (!flushed) return false;
      if (loadToken !== this.#loadSeq || this.#state.activeListId !== hostId) {
        this.#update({ transferError: "Die Liste wurde gewechselt – Aktion abgebrochen" });
        return false;
      }
      const baseTitle = this.#state.title;
      const baseDescription = this.#state.description;
      const ifMatch = this.#state.loadedUpdatedAt ?? undefined;
      let outcome: InsertListOutcome;
      try {
        outcome = await this.#api.insertList(hostId, target.id, ifMatch);
      } catch {
        outcome = { status: "error", network: true };
      }
      if (loadToken !== this.#loadSeq || this.#state.activeListId !== hostId) {
        this.#update({ transferError: "Die Liste wurde gewechselt – Aktion abgebrochen" });
        return false;
      }
      if (outcome.status === "ok") {
        this.#applyTransferSourceState(
          outcome.state,
          baseTitle,
          baseDescription,
          null,
          new Set(),
        );
        this.#setTransferNotice(`Liste „${this.#targetLabel(target)}“ eingefügt`);
        return true;
      }
      if (outcome.status === "conflict") {
        this.#update({
          conflict: outcome.state,
          saveStatus: "error",
          transferBusy: false,
        });
        return false;
      }
      const message =
        outcome.status === "not_found"
          ? "Liste nicht gefunden"
          : outcome.status === "bad_request"
            ? "Einfügen nicht möglich"
            : outcome.network
              ? "Einfügen fehlgeschlagen (Netzwerkfehler)"
              : "Einfügen fehlgeschlagen";
      this.#update({ transferBusy: false, transferError: message });
      return false;
    } finally {
      if (this.#state.transferBusy) this.#update({ transferBusy: false });
    }
  }

  async copyItemsToTarget(target: ListTarget, itemIds: string[]): Promise<boolean> {
    const sourceId = this.#state.activeListId;
    if (sourceId === null || this.#state.transferBusy || itemIds.length === 0) return false;
    const loadToken = this.#loadSeq;
    this.#update({ transferBusy: true, transferError: "" });
    try {
      const flushed = await this.#flushForTransfer();
      if (!flushed) return false;
      if (loadToken !== this.#loadSeq || this.#state.activeListId !== sourceId) {
        this.#update({ transferError: "Die Liste wurde gewechselt – Aktion abgebrochen" });
        return false;
      }
      const ifMatch = this.#state.loadedUpdatedAt ?? undefined;
      let outcome: CopyItemsOutcome;
      try {
        outcome = await this.#api.copyItems(sourceId, target.id, itemIds, ifMatch);
      } catch {
        outcome = { status: "error", network: true };
      }
      if (loadToken !== this.#loadSeq || this.#state.activeListId !== sourceId) {
        this.#update({ transferError: "Die Liste wurde gewechselt – Aktion abgebrochen" });
        return false;
      }
      if (outcome.status === "ok") {
        const sidebar = applySummaryToSidebar(
          this.#state.sidebar,
          summaryFromState(outcome.target),
        );
        this.#update({
          sidebar,
          selectedItemIds: new Set(),
          transferBusy: false,
          transferError: "",
        });
        const copied = outcome.copied;
        this.#setTransferNotice(
          `${copied} ${copied === 1 ? "Element" : "Elemente"} nach „${this.#targetLabel(target)}“ kopiert`,
        );
        return true;
      }
      if (outcome.status === "conflict") {
        this.#update({
          conflict: outcome.state,
          saveStatus: "error",
          transferBusy: false,
        });
        return false;
      }
      const message =
        outcome.status === "not_found"
          ? "Liste nicht gefunden"
          : outcome.status === "bad_request"
            ? "Kopieren nicht möglich"
            : outcome.network
              ? "Kopieren fehlgeschlagen (Netzwerkfehler)"
              : "Kopieren fehlgeschlagen";
      this.#update({ transferBusy: false, transferError: message });
      return false;
    } finally {
      if (this.#state.transferBusy) this.#update({ transferBusy: false });
    }
  }

  async moveItemsToTarget(target: ListTarget, itemIds: string[]): Promise<boolean> {
    const sourceId = this.#state.activeListId;
    if (sourceId === null || this.#state.transferBusy || itemIds.length === 0) return false;
    const loadToken = this.#loadSeq;
    this.#update({ transferBusy: true, transferError: "" });
    try {
      const flushed = await this.#flushForTransfer();
      if (!flushed) return false;
      if (loadToken !== this.#loadSeq || this.#state.activeListId !== sourceId) {
        this.#update({ transferError: "Die Liste wurde gewechselt – Aktion abgebrochen" });
        return false;
      }
      const baseTitle = this.#state.title;
      const baseDescription = this.#state.description;
      const ifMatch = this.#state.loadedUpdatedAt ?? undefined;
      let outcome: MoveItemsOutcome;
      try {
        outcome = await this.#api.moveItems(sourceId, target.id, itemIds, ifMatch);
      } catch {
        outcome = { status: "error", network: true };
      }
      if (loadToken !== this.#loadSeq || this.#state.activeListId !== sourceId) {
        this.#update({ transferError: "Die Liste wurde gewechselt – Aktion abgebrochen" });
        return false;
      }
      if (outcome.status === "ok") {
        this.#applyTransferSourceState(
          outcome.source,
          baseTitle,
          baseDescription,
          outcome.target,
          new Set(),
        );
        const moved = outcome.moved;
        this.#setTransferNotice(
          `${moved} ${moved === 1 ? "Element" : "Elemente"} nach „${this.#targetLabel(target)}“ verschoben`,
        );
        return true;
      }
      if (outcome.status === "conflict") {
        this.#update({
          conflict: outcome.state,
          saveStatus: "error",
          transferBusy: false,
        });
        return false;
      }
      const message =
        outcome.status === "not_found"
          ? "Liste nicht gefunden"
          : outcome.status === "bad_request"
            ? "Verschieben nicht möglich"
            : outcome.network
              ? "Verschieben fehlgeschlagen (Netzwerkfehler)"
              : "Verschieben fehlgeschlagen";
      this.#update({ transferBusy: false, transferError: message });
      return false;
    } finally {
      if (this.#state.transferBusy) this.#update({ transferBusy: false });
    }
  }

  async moveItemToTarget(itemId: string, target: ListTarget): Promise<boolean> {
    const sourceId = this.#state.activeListId;
    if (sourceId === null || this.#state.transferBusy) return false;
    const loadToken = this.#loadSeq;
    this.#update({ transferBusy: true, transferError: "" });
    try {
      const flushed = await this.#flushForTransfer();
      if (!flushed) return false;
      if (loadToken !== this.#loadSeq || this.#state.activeListId !== sourceId) {
        this.#update({ transferError: "Die Liste wurde gewechselt – Aktion abgebrochen" });
        return false;
      }
      const baseTitle = this.#state.title;
      const baseDescription = this.#state.description;
      const ifMatch = this.#state.loadedUpdatedAt ?? undefined;
      let outcome: MoveItemOutcome;
      try {
        outcome = await this.#api.moveItem(sourceId, target.id, itemId, ifMatch);
      } catch {
        outcome = { status: "error", network: true };
      }
      if (loadToken !== this.#loadSeq || this.#state.activeListId !== sourceId) {
        this.#update({ transferError: "Die Liste wurde gewechselt – Aktion abgebrochen" });
        return false;
      }
      if (outcome.status === "ok") {
        const selection = new Set(this.#state.selectedItemIds);
        selection.delete(itemId);
        this.#applyTransferSourceState(
          outcome.source,
          baseTitle,
          baseDescription,
          outcome.target,
          selection,
        );
        this.#setTransferNotice(
          `Element nach „${this.#targetLabel(target)}“ verschoben`,
        );
        return true;
      }
      if (outcome.status === "conflict") {
        this.#update({
          conflict: outcome.state,
          saveStatus: "error",
          transferBusy: false,
        });
        return false;
      }
      const message =
        outcome.status === "not_found"
          ? "Liste nicht gefunden"
          : outcome.status === "bad_request"
            ? "Verschieben nicht möglich"
            : outcome.network
              ? "Verschieben fehlgeschlagen (Netzwerkfehler)"
              : "Verschieben fehlgeschlagen";
      this.#update({ transferBusy: false, transferError: message });
      return false;
    } finally {
      if (this.#state.transferBusy) this.#update({ transferBusy: false });
    }
  }

  requestCopyOpenListInto(targetId: number, targetName?: string): void {
    const sourceId = this.#state.activeListId;
    if (sourceId === null) {
      this.#update({ transferError: "Bitte zuerst eine Liste öffnen" });
      return;
    }
    if (this.#state.transferBusy) return;
    if (targetId === sourceId) return;
    if (this.#state.items.length === 0) {
      this.#update({ transferError: "Die geöffnete Liste ist leer" });
      return;
    }
    const entry = this.#state.sidebar.entries.find((item) => item.id === targetId);
    const label =
      targetName ??
      (entry ? listLabel(entry.title, entry.description) : `Liste #${targetId}`);
    const sourceName = listLabel(this.#state.title, this.#state.description);
    const count = this.#state.items.length;
    this.#update({
      confirmDialog: {
        title: "Elemente kopieren bestätigen",
        message: `Alle ${count} Einträge von "${sourceName}" in "${label}" kopieren?`,
        confirmLabel: "Kopieren",
        action: { kind: "copyInto", targetId, targetName: label },
      },
    });
  }

  async copyOpenListInto(targetId: number, targetName: string): Promise<boolean> {
    const sourceId = this.#state.activeListId;
    if (sourceId === null || sourceId === targetId || this.#state.transferBusy) return false;
    if (this.#state.items.length === 0) {
      this.#update({ transferError: "Die geöffnete Liste ist leer" });
      return false;
    }
    const loadToken = this.#loadSeq;
    this.#update({ transferBusy: true, transferError: "" });
    try {
      const flushed = await this.#flushForTransfer();
      if (!flushed) return false;
      if (loadToken !== this.#loadSeq || this.#state.activeListId !== sourceId) {
        this.#update({ transferError: "Die Liste wurde gewechselt – Aktion abgebrochen" });
        return false;
      }
      const ifMatch = this.#state.loadedUpdatedAt ?? undefined;
      let outcome: MergeOutcome;
      try {
        outcome = await this.#api.merge(sourceId, targetId, ifMatch);
      } catch {
        outcome = { status: "error", network: true };
      }
      if (loadToken !== this.#loadSeq || this.#state.activeListId !== sourceId) {
        this.#update({ transferError: "Die Liste wurde gewechselt – Aktion abgebrochen" });
        return false;
      }
      if (outcome.status === "ok") {
        const sidebar = applySummaryToSidebar(
          this.#state.sidebar,
          summaryFromState(outcome.target),
        );
        this.#update({ sidebar, transferBusy: false, transferError: "" });
        this.#setTransferNotice(`Alle Einträge in „${targetName}“ kopiert`);
        void this.refreshSidebar({ showLoading: false });
        return true;
      }
      if (outcome.status === "conflict") {
        this.#update({
          conflict: outcome.state,
          saveStatus: "error",
          transferBusy: false,
        });
        return false;
      }
      const message =
        outcome.status === "not_found"
          ? "Liste nicht gefunden"
          : outcome.status === "bad_request"
            ? "Kopieren nicht möglich"
            : outcome.network
              ? "Kopieren fehlgeschlagen (Netzwerkfehler)"
              : "Kopieren fehlgeschlagen";
      this.#update({ transferBusy: false, transferError: message });
      return false;
    } finally {
      if (this.#state.transferBusy) this.#update({ transferBusy: false });
    }
  }

  async duplicateList(id: number): Promise<boolean> {
    if (this.#state.transferBusy) return false;
    const loadToken = this.#loadSeq;
    this.#update({
      transferBusy: true,
      transferError: "",
      sidebar: { ...this.#state.sidebar, error: "" },
    });
    try {
      if (id === this.#state.activeListId) {
        const flushed = await this.#flushForTransfer();
        if (!flushed) return false;
        if (loadToken !== this.#loadSeq) return false;
      }
      let outcome: CopyListOutcome;
      try {
        outcome = await this.#api.copyList(id);
      } catch {
        outcome = { status: "error", network: true };
      }
      if (outcome.status === "ok") {
        if (loadToken !== this.#loadSeq) {
          this.#update({ transferBusy: false });
          void this.refreshSidebar({ showLoading: false });
          return true;
        }
        const state = outcome.state;
        const summary = summaryFromState(state);
        let sidebar = applySummaryToSidebar(this.#state.sidebar, summary);
        if (!sidebar.entries.some((entry) => entry.id === summary.id)) {
          sidebar = {
            ...sidebar,
            entries: [summary, ...sidebar.entries],
            total: sidebar.total + 1,
          };
        }
        this.#update({ sidebar, transferBusy: false, transferError: "" });
        this.#hydrateEditor(state);
        this.#syncUrl("push");
        this.announce("Liste dupliziert");
        void this.refreshSidebar({ showLoading: false });
        return true;
      }
      if (outcome.status === "not_found") {
        this.#update({
          transferBusy: false,
          sidebar: { ...this.#state.sidebar, error: "Liste nicht gefunden." },
        });
        return false;
      }
      this.#update({
        transferBusy: false,
        sidebar: {
          ...this.#state.sidebar,
          error: outcome.network
            ? "Duplizieren fehlgeschlagen (Netzwerkfehler)."
            : "Duplizieren fehlgeschlagen.",
        },
      });
      return false;
    } finally {
      if (this.#state.transferBusy) this.#update({ transferBusy: false });
    }
  }

  // ── list navigation ──────────────────────────────────────────────────────

  async #flushBeforeSwitch(): Promise<boolean> {
    this.#clearAutosave();
    if (this.#state.activeListId === null) return true;
    if (!isListsDirty(this.#state)) return true;
    const flushed = await this.flushNow();
    return flushed && !isListsDirty(this.#state);
  }

  async selectList(id: number): Promise<void> {
    if (this.#state.activeListId === id) {
      if (this.#state.loadingList && this.#loadingListId !== null) {
        this.#loadSeq++;
        this.#loadAbort?.abort();
        this.#loadAbort = null;
        this.#loadingListId = null;
        this.#update({ loadingList: false });
      }
      return;
    }
    if (this.#state.loadingList && this.#loadingListId === id) return;
    const flushed = await this.#flushBeforeSwitch();
    if (!flushed) {
      this.#update({
        loadError: "Liste konnte nicht gespeichert werden – Wechsel abgebrochen.",
      });
      return;
    }
    if (this.#state.activeListId === id) return;
    const seq = ++this.#loadSeq;
    this.#loadAbort?.abort();
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    this.#loadAbort = controller;
    this.#loadingListId = id;
    const wasIdsMode = this.#state.sidebar.idsMode;
    const sidebar = wasIdsMode
      ? { ...this.#state.sidebar, idsMode: false, ids: null }
      : this.#state.sidebar;
    this.#update({
      loadingList: true,
      loadError: "",
      failedLoadId: null,
      conflict: null,
      saveError: "",
      editDraft: null,
      editingNestedId: null,
      nestedEditText: "",
      ...this.#pickerResetPatch(),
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
      descriptionOpen: false,
      draftRestored: false,
      sidebar,
    });
    try {
      const outcome = await this.#api.getList(id, controller?.signal);
      if (seq !== this.#loadSeq) return;
      this.#loadingListId = null;
      if (outcome.status === "ok") {
        this.#hydrateEditor(outcome.state);
        if (wasIdsMode) void this.refreshSidebar({ showLoading: false });
        this.#syncUrl("push");
      } else if (outcome.status === "not_found") {
        this.#replaceWithNewEditor(false, {
          loadError: "Liste nicht gefunden.",
          sidebar: { ...this.#state.sidebar, loading: !this.#state.sidebar.idsMode },
        });
        this.#syncUrl("replace");
        void this.refreshSidebar({ showLoading: false });
      } else {
        this.#update({
          loadingList: false,
          loadError: "Liste konnte nicht geladen werden.",
          failedLoadId: id,
        });
      }
    } catch {
      if (seq !== this.#loadSeq) return;
      this.#loadingListId = null;
      this.#update({
        loadingList: false,
        loadError: "Liste konnte nicht geladen werden.",
        failedLoadId: id,
      });
    }
  }

  retryLoad(): void {
    const id = this.#state.failedLoadId;
    if (id !== null) void this.selectList(id);
  }

  async newList(): Promise<void> {
    if (this.#state.activeListId === null && !this.#state.loadingList) return;
    const flushed = await this.#flushBeforeSwitch();
    if (!flushed) {
      this.#update({
        loadError: "Liste konnte nicht gespeichert werden – Wechsel abgebrochen.",
      });
      return;
    }
    if (this.#state.activeListId === null && !this.#state.loadingList) return;
    this.#loadSeq++;
    this.#loadAbort?.abort();
    this.#loadAbort = null;
    this.#replaceWithNewEditor(true);
    this.#syncUrl("push");
    this.announce("Neue Liste");
  }

  async handlePopState(): Promise<void> {
    if (typeof window === "undefined") return;
    const urlState = parseListsSearchParams(new URLSearchParams(window.location.search));
    const activeBefore = this.#state.activeListId;
    const switchingAway = urlState.load !== activeBefore;
    this.#clearAutosave();
    if (activeBefore !== null && switchingAway && isListsDirty(this.#state)) {
      const flushed = await this.flushNow();
      if (!flushed && isListsDirty(this.#state)) {
        this.#syncUrl("replace");
        return;
      }
    }
    this.#saveGeneration++;
    this.#inFlight = null;
    const seq = ++this.#loadSeq;
    this.#loadAbort?.abort();
    this.#loadAbort = null;
    this.#loadingListId = null;

    const previous = this.#state.sidebar;
    const size = urlState.size ?? LISTS_DEFAULT_PAGE_SIZE;
    const sidebarChanged =
      previous.filter !== urlState.filter ||
      previous.sort !== urlState.sort ||
      previous.size !== size ||
      previous.offset !== urlState.offset ||
      previous.idsMode !== (urlState.ids !== null) ||
      idsKey(previous.ids) !== idsKey(urlState.ids);
    const nextSidebar: ListsSidebarState = {
      ...previous,
      filter: urlState.filter,
      sort: urlState.sort,
      size,
      offset: urlState.offset,
      idsMode: urlState.ids !== null,
      ids: urlState.ids,
      error: "",
      loading: sidebarChanged ? true : previous.loading,
    };
    this.#update({
      sidebar: nextSidebar,
      loadingList: false,
      loadError: "",
      failedLoadId: null,
      conflict: null,
      editDraft: null,
      editingNestedId: null,
      nestedEditText: "",
      ...this.#pickerResetPatch(),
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
      renameListId: null,
      renameValue: "",
    });
    if (sidebarChanged) {
      await this.refreshSidebar({ showLoading: false });
      if (seq !== this.#loadSeq) return;
    }

    const entries = this.#state.sidebar.entries;
    let targetId = urlState.load;
    if (
      targetId === null &&
      !urlState.isNew &&
      shouldDefaultOpenList(urlState, entries.length > 0)
    ) {
      targetId = entries[0]!.id;
    }

    const undoId = urlState.undo;
    let pendingUndo = this.#state.pendingUndo;
    if (undoId === null) {
      pendingUndo = null;
    } else if (pendingUndo?.id !== undoId) {
      pendingUndo = this.#undoCache.get(undoId) ?? { id: undoId, title: "", description: "" };
    }
    if ((pendingUndo?.id ?? null) !== (this.#state.pendingUndo?.id ?? null)) {
      this.#clearUndoTimer();
      this.#update({ pendingUndo });
      if (pendingUndo) this.#scheduleUndoExpiry();
    }

    if (targetId === null) {
      if (this.#state.activeListId !== null) this.#replaceWithNewEditor(true);
      return;
    }
    if (this.#state.activeListId === targetId) return;
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    this.#loadAbort = controller;
    this.#loadingListId = targetId;
    this.#update({ loadingList: true, loadError: "", failedLoadId: null });
    try {
      const outcome = await this.#api.getList(targetId, controller?.signal);
      if (seq !== this.#loadSeq) return;
      this.#loadingListId = null;
      if (outcome.status === "ok") {
        this.#hydrateEditor(outcome.state);
      } else if (outcome.status === "not_found") {
        this.#replaceWithNewEditor(false, { loadError: "Liste nicht gefunden." });
        void this.refreshSidebar({ showLoading: false });
      } else {
        this.#update({
          loadingList: false,
          loadError: "Liste konnte nicht geladen werden.",
          failedLoadId: targetId,
        });
      }
    } catch {
      if (seq !== this.#loadSeq) return;
      this.#loadingListId = null;
      this.#update({
        loadingList: false,
        loadError: "Liste konnte nicht geladen werden.",
        failedLoadId: targetId,
      });
    }
  }

  // ── sidebar data + controls ──────────────────────────────────────────────

  async refreshSidebar(options: { showLoading?: boolean } = {}): Promise<void> {
    const seq = ++this.#sidebarSeq;
    this.#sidebarAbort?.abort();
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    this.#sidebarAbort = controller;
    if (options.showLoading !== false) {
      this.#update({ sidebar: { ...this.#state.sidebar, loading: true, error: "" } });
    }
    const sidebar = this.#state.sidebar;
    try {
      if (sidebar.idsMode && sidebar.ids) {
        const results = await Promise.all(
          sidebar.ids.map((id) => this.#api.getList(id, controller?.signal)),
        );
        if (seq !== this.#sidebarSeq) return;
        const entries = results.flatMap((result) =>
          result.status === "ok" ? [summaryFromState(result.state)] : [],
        );
        this.#update({
          sidebar: syncSidebarEntryLive(
            {
              ...this.#state.sidebar,
              entries,
              offset: 0,
              limit: listsPageLimit(sidebar.size),
              hasMore: false,
              total: entries.length,
              loading: false,
              error: "",
            },
            this.#state,
          ),
        });
        return;
      }
      const limit = listsPageLimit(sidebar.size);
      const outcome = await this.#api.getSummaries(
        {
          offset: sidebar.offset,
          limit,
          ...(sidebar.filter ? { filter: sidebar.filter } : {}),
          sort: sidebar.sort,
        },
        controller?.signal,
      );
      if (seq !== this.#sidebarSeq) return;
      if (outcome.status === "error") {
        this.#update({
          sidebar: { ...this.#state.sidebar, loading: false, error: "Listen konnten nicht geladen werden." },
        });
        return;
      }
      if (outcome.data.length === 0 && sidebar.offset > 0) {
        const lastOffset =
          outcome.total > 0 ? Math.floor((outcome.total - 1) / limit) * limit : 0;
        if (lastOffset !== sidebar.offset) {
          this.#update({ sidebar: { ...this.#state.sidebar, offset: lastOffset } });
          this.#syncUrl("replace");
          await this.refreshSidebar({ showLoading: false });
          return;
        }
      }
      this.#update({
        sidebar: syncSidebarEntryLive(
          {
            ...this.#state.sidebar,
            entries: outcome.data,
            offset: outcome.offset,
            limit,
            hasMore: outcome.hasMore,
            total: outcome.total,
            loading: false,
            error: "",
          },
          this.#state,
        ),
      });
    } catch {
      if (seq !== this.#sidebarSeq) return;
      this.#update({
        sidebar: { ...this.#state.sidebar, loading: false, error: "Listen konnten nicht geladen werden." },
      });
    }
  }

  applySidebarQuery(patch: { filter?: string; sort?: SidebarSort; size?: ListsSize }): void {
    const current = this.#state.sidebar;
    const filter = patch.filter !== undefined ? normalizeListsFilter(patch.filter) : current.filter;
    const sort = patch.sort ?? current.sort;
    const size = patch.size ?? current.size;
    if (
      filter === current.filter &&
      sort === current.sort &&
      size === current.size &&
      current.offset === 0 &&
      !current.idsMode &&
      current.ids === null
    ) {
      return;
    }
    this.#update({
      sidebar: {
        ...current,
        filter,
        sort,
        size,
        offset: 0,
        idsMode: false,
        ids: null,
        loading: true,
        error: "",
      },
      renameListId: null,
      renameValue: "",
    });
    this.#syncUrl("replace");
    void this.refreshSidebar({ showLoading: false });
  }

  setSidebarFilter(value: string): void {
    this.applySidebarQuery({ filter: value });
  }

  setSidebarSort(sort: SidebarSort): void {
    this.applySidebarQuery({ sort });
  }

  setSidebarSize(size: ListsSize): void {
    this.applySidebarQuery({ size });
  }

  clearSidebarFilter(): void {
    this.applySidebarQuery({ filter: "" });
  }

  loadSidebarPage(offset: number): void {
    const current = this.#state.sidebar;
    if (current.idsMode) return;
    const normalized = Number.isSafeInteger(offset) && offset > 0 ? offset : 0;
    if (normalized === current.offset) return;
    this.#update({
      sidebar: { ...current, offset: normalized, loading: true, error: "" },
      renameListId: null,
      renameValue: "",
    });
    this.#syncUrl("push");
    void this.refreshSidebar({ showLoading: false });
  }

  // ── delete / restore undo notice ─────────────────────────────────────────

  async deleteList(id: number): Promise<boolean> {
    if (this.#deletingIds.has(id)) return false;
    const entry = this.#state.sidebar.entries.find((item) => item.id === id);
    if (!entry) return false;
    this.#deletingIds.add(id);
    const wasActive = this.#state.activeListId === id;
    if (wasActive) {
      this.#clearAutosave();
      this.flushKeepalive();
    }
    try {
      const outcome = await this.#api.deleteList(id);
      const isActiveNow = this.#state.activeListId === id;
      if (outcome.status === "ok") {
        const undo: PendingListUndo = {
          id: outcome.deleted.id,
          title: outcome.deleted.title,
          description: outcome.deleted.description,
        };
        this.#undoCache.set(undo.id, undo);
        const currentSidebar = this.#state.sidebar;
        const entries = currentSidebar.entries.filter((item) => item.id !== id);
        let ids =
          currentSidebar.idsMode && currentSidebar.ids
            ? currentSidebar.ids.filter((value) => value !== id)
            : currentSidebar.ids;
        let idsMode = currentSidebar.idsMode;
        if (idsMode && (!ids || ids.length === 0)) {
          ids = null;
          idsMode = false;
        }
        const nextSidebar: ListsSidebarState = {
          ...currentSidebar,
          entries,
          ids,
          idsMode,
          total: Math.max(0, currentSidebar.total - 1),
          loading: !idsMode,
          error: "",
        };
        this.#clearUndoTimer();
        const announcePatch = {
          announcement: "Liste gelöscht",
          announcementSeq: this.#state.announcementSeq + 1,
        };
        if (isActiveNow) {
          this.#loadSeq++;
          this.#loadAbort?.abort();
          this.#loadAbort = null;
          this.#loadingListId = null;
          this.#saveGeneration++;
          this.#clearAutosave();
          this.#update({
            ...this.#newEditorFields(false),
            sidebar: nextSidebar,
            pendingUndo: undo,
            restoringUndo: false,
            undoKey: this.#state.undoKey + 1,
            ...announcePatch,
          });
        } else {
          this.#update({
            sidebar: nextSidebar,
            pendingUndo: undo,
            restoringUndo: false,
            undoKey: this.#state.undoKey + 1,
            ...announcePatch,
          });
        }
        this.#syncUrl("replace");
        this.#scheduleUndoExpiry();
        void this.refreshSidebar({ showLoading: false });
        return true;
      }
      if (outcome.status === "not_found") {
        const currentSidebar = this.#state.sidebar;
        const entries = currentSidebar.entries.filter((item) => item.id !== id);
        const ids =
          currentSidebar.idsMode && currentSidebar.ids
            ? currentSidebar.ids.filter((value) => value !== id)
            : currentSidebar.ids;
        const idsMode = currentSidebar.idsMode && ids !== null && ids.length > 0;
        if (isActiveNow) {
          this.#update({
            ...this.#newEditorFields(false),
            loadError: "Liste nicht gefunden.",
            sidebar: {
              ...currentSidebar,
              entries,
              ids: idsMode ? ids : null,
              idsMode,
              total: Math.max(0, currentSidebar.total - 1),
              loading: !idsMode,
            },
          });
          this.#syncUrl("replace");
        } else {
          this.#update({
            sidebar: {
              ...currentSidebar,
              entries,
              ids: idsMode ? ids : null,
              idsMode,
              total: Math.max(0, currentSidebar.total - 1),
              loading: !idsMode,
              error: "Liste nicht gefunden.",
            },
          });
        }
        void this.refreshSidebar({ showLoading: false });
        return false;
      }
      this.#update({
        sidebar: {
          ...this.#state.sidebar,
          error: outcome.network
            ? "Löschen fehlgeschlagen (Netzwerkfehler)."
            : "Löschen fehlgeschlagen.",
        },
      });
      return false;
    } catch {
      this.#update({
        sidebar: { ...this.#state.sidebar, error: "Löschen fehlgeschlagen (Netzwerkfehler)." },
      });
      return false;
    } finally {
      this.#deletingIds.delete(id);
    }
  }

  #clearUndoTimer(): void {
    if (this.#undoTimer !== null) {
      clearTimeout(this.#undoTimer);
      this.#undoTimer = null;
    }
  }

  #scheduleUndoExpiry(): void {
    this.#clearUndoTimer();
    if (this.#state.pendingUndo === null) return;
    this.#undoTimer = setTimeout(() => {
      this.#undoTimer = null;
      this.dismissUndo();
    }, LISTS_SIDEBAR_UNDO_WINDOW_MS);
  }

  pauseUndo(): void {
    if (this.#state.pendingUndo !== null) this.#clearUndoTimer();
  }

  resumeUndo(): void {
    if (this.#state.pendingUndo === null) return;
    this.#clearUndoTimer();
    this.#update({ undoKey: this.#state.undoKey + 1 });
    this.#scheduleUndoExpiry();
  }

  dismissUndo(): void {
    if (this.#state.pendingUndo === null) return;
    this.#clearUndoTimer();
    this.#update({ pendingUndo: null, restoringUndo: false });
    this.#syncUrl("replace");
  }

  async restoreList(id: number): Promise<boolean> {
    if (this.#state.restoringUndo) return false;
    this.#update({ restoringUndo: true });
    let outcome: RestoreOutcome;
    try {
      outcome = await this.#api.restoreList(id);
    } catch {
      outcome = { status: "error", network: true };
    }
    if (outcome.status === "ok") {
      this.#clearUndoTimer();
      const wasPending = this.#state.pendingUndo?.id === id;
      this.#update({
        ...(wasPending ? { pendingUndo: null } : {}),
        restoringUndo: false,
        sidebar: {
          ...this.#state.sidebar,
          loading: !this.#state.sidebar.idsMode,
          error: "",
        },
        focusListId: id,
        announcement: "Liste wiederhergestellt",
        announcementSeq: this.#state.announcementSeq + 1,
      });
      this.#syncUrl("replace");
      void this.refreshSidebar({ showLoading: false });
      return true;
    }
    if (outcome.status === "not_found") {
      this.#clearUndoTimer();
      const wasPending = this.#state.pendingUndo?.id === id;
      this.#update({
        ...(wasPending ? { pendingUndo: null } : {}),
        restoringUndo: false,
        sidebar: {
          ...this.#state.sidebar,
          loading: !this.#state.sidebar.idsMode,
          error: "Liste nicht gefunden.",
        },
      });
      this.#syncUrl("replace");
      void this.refreshSidebar({ showLoading: false });
      return false;
    }
    this.#update({
      restoringUndo: false,
      sidebar: {
        ...this.#state.sidebar,
        error: outcome.network
          ? "Wiederherstellen fehlgeschlagen (Netzwerkfehler)."
          : "Wiederherstellen fehlgeschlagen.",
      },
    });
    return false;
  }

  // ── inline rename ────────────────────────────────────────────────────────

  startRename(id: number): void {
    const entry = this.#state.sidebar.entries.find((item) => item.id === id);
    if (!entry) return;
    const label = listLabel(entry.title, entry.description);
    this.#update({ renameListId: id, renameValue: label });
  }

  setRenameValue(value: string): void {
    if (this.#state.renameListId === null) return;
    if (value === this.#state.renameValue) return;
    this.#update({ renameValue: value });
  }

  cancelRename(): void {
    if (this.#state.renameListId === null) return;
    this.#update({ renameListId: null, renameValue: "" });
  }

  async commitRename(): Promise<void> {
    const id = this.#state.renameListId;
    if (id === null) return;
    const value = this.#state.renameValue.trim();
    const entry = this.#state.sidebar.entries.find((item) => item.id === id);
    const currentLabel = entry ? listLabel(entry.title, entry.description) : "";
    this.#update({ renameListId: null, renameValue: "" });
    if (!entry || !value || value === currentLabel) return;
    let outcome: PatchOutcome;
    try {
      outcome = await this.#api.patchList(id, { title: value }, entry.updated_at);
    } catch {
      outcome = { status: "error", network: true };
    }
    if (outcome.status === "ok") {
      const state = outcome.state;
      const sidebar = applySummaryToSidebar(this.#state.sidebar, summaryFromState(state));
      if (this.#state.activeListId === id) {
        const next: ListsSnapshot = {
          ...this.#state,
          sidebar,
          title: state.title,
          cleanTitle: state.title,
          loadedUpdatedAt: state.updated_at,
        };
        const dirty = isListsDirty(next);
        next.saveStatus = dirty
          ? next.saveStatus === "saved"
            ? "dirty"
            : next.saveStatus
          : "saved";
        if (!dirty) next.saveError = "";
        next.clock = this.#now();
        this.#state = next;
        this.#emit();
        if (dirty && this.#state.conflict === null) this.#scheduleAutosave();
        else if (!dirty) this.#clearAutosave();
      } else {
        this.#update({ sidebar });
      }
      return;
    }
    if (outcome.status === "conflict") {
      const sidebar = applySummaryToSidebar(
        this.#state.sidebar,
        summaryFromState(outcome.state),
      );
      this.#update({
        sidebar: {
          ...sidebar,
          error: "Umbenennen fehlgeschlagen: Die Liste wurde inzwischen geändert.",
        },
      });
      return;
    }
    if (outcome.status === "not_found") {
      this.#update({ sidebar: { ...this.#state.sidebar, error: "Liste nicht gefunden." } });
      void this.refreshSidebar({ showLoading: false });
      return;
    }
    this.#update({
      sidebar: {
        ...this.#state.sidebar,
        error: outcome.network
          ? "Umbenennen fehlgeschlagen (Netzwerkfehler)."
          : "Umbenennen fehlgeschlagen.",
      },
    });
  }

  clearFocusRequest(): void {
    if (this.#state.focusListId !== null) this.#update({ focusListId: null });
  }
}
