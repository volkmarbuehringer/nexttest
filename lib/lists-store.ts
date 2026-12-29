import {
  listsApi,
  type ListsApi,
  type CreateOutcome,
  type PatchOutcome,
  type RestoreOutcome,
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
  type ListItem,
  type ListPatchInput,
  type ListState,
  type ListSummary,
  type SidebarSort,
} from "@/lib/list-types";
import {
  addItem as appendItem,
  cloneItems,
  createItem,
  deleteItemAt,
  editItemFields,
  isNestedListItem,
  itemsFingerprint,
  parseItemsFingerprint,
  setDoneByIds,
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

export interface ListsItemUndo {
  kind: UndoKind;
  items: ListItem[];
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
  editingItemId: string | null;
  editLabel: string;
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

function idsKey(ids: number[] | null): string {
  return ids ? ids.join(",") : "";
}

/**
 * Framework-agnostic /lists workspace store. Owns sidebar state and the editor
 * document (including autosave, draft, conflicts, undo notices and URL sync)
 * and exposes a cached immutable snapshot for useSyncExternalStore.
 */
export class ListsStore {
  private state: ListsSnapshot;
  private readonly api: ListsApi;
  private readonly now: () => number;
  private readonly onUrlChange:
    | ((href: string, mode: "push" | "replace") => void)
    | undefined;
  private readonly storageOption: DraftStorage | null | undefined;
  private readonly listeners = new Set<() => void>();

  private adoptedInitial: ListsInitialData;
  private initialized = false;
  private autosaveTimer: ReturnType<typeof setTimeout> | null = null;
  private undoTimer: ReturnType<typeof setTimeout> | null = null;
  private inFlight: { key: number | null; promise: Promise<boolean> } | null = null;
  private loadSeq = 0;
  private loadAbort: AbortController | null = null;
  private loadingListId: number | null = null;
  private sidebarSeq = 0;
  private sidebarAbort: AbortController | null = null;
  private saveGeneration = 0;
  private readonly deletingIds = new Set<number>();
  private readonly undoCache = new Map<number, PendingListUndo>();
  private lastKeepalive = "";

  constructor(initial: ListsInitialData, options: ListsStoreOptions = {}) {
    this.api = options.api ?? listsApi;
    this.storageOption = options.storage;
    this.now = options.now ?? Date.now;
    this.onUrlChange = options.onUrlChange;
    this.adoptedInitial = initial;
    this.state = this.snapshotFromInitial(initial);
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  readonly getSnapshot = (): ListsSnapshot => this.state;

  // ── lifecycle ────────────────────────────────────────────────────────────

  private snapshotFromInitial(initial: ListsInitialData): ListsSnapshot {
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
      editingItemId: null,
      editLabel: "",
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
    if (this.initialized) return;
    this.initialized = true;
    this.refreshOnlineStatus();
    if (this.state.activeListId === null && !this.state.draftRestored) {
      const draft = this.readDraft();
      if (draft) {
        const fingerprint = itemsFingerprint(draft.items);
        this.update({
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
    if (this.state.pendingUndo !== null) this.scheduleUndoExpiry();
  }

  /** Adopt a new server-rendered payload after a soft navigation to /lists. */
  adoptServerState(initial: ListsInitialData): void {
    if (initial === this.adoptedInitial) return;
    this.adoptedInitial = initial;
    this.flushKeepalive();
    this.cancelPendingWork();
    let next = this.snapshotFromInitial(initial);
    if (next.activeListId === null) {
      const draft = this.readDraft();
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
    this.state = next;
    this.emit();
    if (this.state.pendingUndo !== null) this.scheduleUndoExpiry();
  }

  refreshOnlineStatus(): void {
    if (typeof navigator === "undefined") return;
    const offline = navigator.onLine === false;
    if (offline !== this.state.offline) this.update({ offline });
  }

  handleOffline(): void {
    if (!this.state.offline) this.update({ offline: true });
  }

  handleOnline(): void {
    if (this.state.offline) this.update({ offline: false });
    if (this.state.activeListId !== null) {
      if (!this.state.conflict && (this.state.saveError !== "" || isListsDirty(this.state))) {
        void this.saveNow(true);
      }
    } else if (this.state.saveError !== "") {
      void this.saveNow(true);
    }
  }

  private cancelPendingWork(): void {
    this.clearAutosave();
    this.clearUndoTimer();
    this.loadSeq++;
    this.loadAbort?.abort();
    this.loadAbort = null;
    this.loadingListId = null;
    this.sidebarSeq++;
    this.sidebarAbort?.abort();
    this.sidebarAbort = null;
    this.saveGeneration++;
    this.inFlight = null;
  }

  // ── draft storage ────────────────────────────────────────────────────────

  private getStorage(): DraftStorage | null {
    if (this.storageOption !== undefined) return this.storageOption;
    try {
      if (typeof window === "undefined") return null;
      return window.sessionStorage;
    } catch {
      return null;
    }
  }

  private readDraft(): ListDraft | null {
    const storage = this.getStorage();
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

  private writeDraft(state: ListsSnapshot): void {
    const storage = this.getStorage();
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

  private clearDraftStorage(): void {
    try {
      this.getStorage()?.removeItem(LISTS_DRAFT_KEY);
    } catch {
      // ignore
    }
  }

  discardDraft(): void {
    this.clearDraftStorage();
    if (this.state.activeListId !== null) return;
    this.saveGeneration++;
    this.clearAutosave();
    this.update({
      ...this.newEditorFields(false),
      announcement: "Entwurf verworfen",
      announcementSeq: this.state.announcementSeq + 1,
    });
  }

  // ── snapshot helpers ─────────────────────────────────────────────────────

  private emit(): void {
    for (const listener of [...this.listeners]) listener();
  }

  private update(patch: Partial<ListsSnapshot>): void {
    this.state = { ...this.state, ...patch, clock: this.now() };
    this.emit();
  }

  private announce(message: string): void {
    this.update({
      announcement: message,
      announcementSeq: this.state.announcementSeq + 1,
    });
  }

  private urlState(): ListsUrlState {
    const state = this.state;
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

  private syncUrl(mode: "push" | "replace", override?: ListsUrlState): void {
    if (!this.onUrlChange) return;
    this.onUrlChange(buildListsHref(override ?? this.urlState()), mode);
  }

  private newEditorFields(restoreDraft: boolean): Partial<ListsSnapshot> {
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
      editingItemId: null,
      editLabel: "",
      undoItem: null,
      draftRestored: false,
    };
    if (!restoreDraft) return base;
    const draft = this.readDraft();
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

  private hydrateEditor(state: ListState): void {
    this.clearAutosave();
    this.saveGeneration++;
    this.loadingListId = null;
    const items = cloneItems(state.items);
    const fingerprint = itemsFingerprint(items);
    const sidebar = applySummaryToSidebar(this.state.sidebar, summaryFromState(state));
    this.update({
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
      editingItemId: null,
      editLabel: "",
      undoItem: null,
      draftRestored: false,
      sidebar,
    });
  }

  private replaceWithNewEditor(
    restoreDraft: boolean,
    extra: Partial<ListsSnapshot> = {},
  ): void {
    this.clearAutosave();
    this.saveGeneration++;
    this.loadingListId = null;
    this.update({ ...this.newEditorFields(restoreDraft), ...extra });
  }

  private applyServerStateToSidebarOnly(state: ListState): void {
    const sidebar = applySummaryToSidebar(this.state.sidebar, summaryFromState(state));
    if (sidebar !== this.state.sidebar) this.update({ sidebar });
  }

  // ── editor mutations ─────────────────────────────────────────────────────

  setTitle(value: string): void {
    if (value === this.state.title) return;
    this.applyEditorChange({ title: value });
  }

  setDescription(value: string): void {
    if (value === this.state.description) return;
    this.applyEditorChange({ description: value });
  }

  setDescriptionOpen(open: boolean): void {
    if (open === this.state.descriptionOpen) return;
    this.update({ descriptionOpen: open });
  }

  blurEditorField(): void {
    if (this.state.activeListId === null) return;
    if (this.state.conflict !== null) return;
    if (!isListsDirty(this.state)) return;
    this.scheduleAutosave(true);
  }

  setNewItemLabel(value: string): void {
    if (value === this.state.newItemLabel) return;
    this.update({ newItemLabel: value });
  }

  addItem(): void {
    const label = this.state.newItemLabel.trim();
    if (!label) return;
    const item = createItem(label, crypto.randomUUID(), this.now());
    this.applyEditorChange(
      { items: appendItem(this.state.items, item), newItemLabel: "" },
      { fast: true, announce: "Element hinzugefügt" },
    );
  }

  toggleItem(id: string): void {
    const item = this.state.items.find((entry) => entry.id === id);
    if (!item || isNestedListItem(item)) return;
    const done = item.done !== true;
    const items = setDoneByIds(this.state.items, new Set([id]), done, this.now());
    this.applyEditorChange(
      { items },
      { fast: true, announce: done ? "Als erledigt markiert" : "Als offen markiert" },
    );
  }

  deleteItem(id: string): void {
    const index = this.state.items.findIndex((entry) => entry.id === id);
    if (index === -1) return;
    const snapshot = cloneItems(this.state.items);
    const items = deleteItemAt(this.state.items, index);
    const wasEditing = this.state.editingItemId === id;
    this.applyEditorChange(
      {
        items,
        ...(wasEditing ? { editingItemId: null, editLabel: "" } : {}),
      },
      {
        fast: true,
        undo: { kind: "delete", items: snapshot },
        announce: "Element gelöscht",
      },
    );
  }

  undoItemChange(): void {
    if (this.state.undoItem === null) return;
    const items = cloneItems(this.state.undoItem.items);
    this.applyEditorChange(
      { items },
      { fast: true, undo: null, announce: "Rückgängig gemacht" },
    );
  }

  startEdit(id: string): void {
    const item = this.state.items.find((entry) => entry.id === id);
    if (!item || isNestedListItem(item)) return;
    this.update({ editingItemId: id, editLabel: item.label });
  }

  setEditLabel(value: string): void {
    if (this.state.editingItemId === null) return;
    this.update({ editLabel: value });
  }

  saveEdit(): void {
    const id = this.state.editingItemId;
    if (id === null) return;
    const item = this.state.items.find((entry) => entry.id === id);
    const label = this.state.editLabel.trim();
    if (!item || isNestedListItem(item) || !label) {
      this.update({ editingItemId: null, editLabel: "" });
      return;
    }
    const items = this.state.items.map((entry) =>
      entry.id === id && !isNestedListItem(entry)
        ? editItemFields(
            entry,
            {
              label,
              priority: entry.priority ?? "",
              due: entry.due ?? "",
              tags: (entry.tags ?? []).join(", "),
            },
            this.now(),
          )
        : entry,
    );
    this.applyEditorChange(
      { items, editingItemId: null, editLabel: "" },
      { fast: true, announce: "Element gespeichert" },
    );
  }

  cancelEdit(): void {
    if (this.state.editingItemId === null) return;
    this.update({ editingItemId: null, editLabel: "" });
  }

  private applyEditorChange(
    patch: Partial<ListsSnapshot>,
    options: { fast?: boolean; undo?: ListsItemUndo | null; announce?: string } = {},
  ): void {
    const current = this.state;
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
    if (dirty && (merged.saveStatus === "saved" || merged.saveStatus === "error")) {
      merged.saveStatus = "dirty";
    } else if (!dirty && merged.saveStatus === "dirty") {
      merged.saveStatus = "saved";
    }
    if (merged.activeListId === null) {
      if (dirty) {
        this.writeDraft(merged);
      } else {
        this.clearDraftStorage();
        merged.draftRestored = false;
      }
    }
    merged.sidebar = syncSidebarEntryLive(merged.sidebar, merged);
    this.state = { ...merged, clock: this.now() };
    this.emit();
    if (dirty && merged.activeListId !== null) {
      this.scheduleAutosave(options.fast === true);
    } else {
      this.clearAutosave();
    }
  }

  discardChanges(): void {
    this.clearAutosave();
    this.saveGeneration++;
    if (this.state.activeListId === null) this.clearDraftStorage();
    const items = parseItemsFingerprint(this.state.cleanItemsJSON);
    const fingerprint = itemsFingerprint(items);
    let snapshot: ListsSnapshot = {
      ...this.state,
      title: this.state.cleanTitle,
      description: this.state.cleanDescription,
      items,
      itemsFingerprint: fingerprint,
      saveStatus: "saved",
      saveError: "",
      conflict: null,
      editingItemId: null,
      editLabel: "",
      undoItem: null,
      draftRestored: false,
      descriptionOpen: false,
      clock: this.now(),
    };
    snapshot = { ...snapshot, sidebar: syncSidebarEntryLive(snapshot.sidebar, snapshot) };
    this.state = snapshot;
    this.emit();
  }

  reloadFromServer(): void {
    const serverState = this.state.conflict;
    if (!serverState) return;
    this.hydrateEditor(serverState);
  }

  forceOverwrite(): void {
    const serverState = this.state.conflict;
    if (!serverState) return;
    this.update({ conflict: null, loadedUpdatedAt: serverState.updated_at });
    void this.saveNow();
  }

  dismissSaveError(): void {
    if (this.state.saveError === "") return;
    const saveStatus =
      this.state.saveStatus === "error" && this.state.conflict === null
        ? isListsDirty(this.state)
          ? "dirty"
          : "saved"
        : this.state.saveStatus;
    this.update({ saveError: "", saveStatus });
  }

  // ── saving ───────────────────────────────────────────────────────────────

  private clearAutosave(): void {
    if (this.autosaveTimer !== null) {
      clearTimeout(this.autosaveTimer);
      this.autosaveTimer = null;
    }
  }

  private scheduleAutosave(fast = false): void {
    this.clearAutosave();
    if (this.state.activeListId === null) return;
    if (this.state.conflict !== null) return;
    if (!isListsDirty(this.state)) return;
    this.autosaveTimer = setTimeout(
      () => {
        this.autosaveTimer = null;
        if (this.state.conflict !== null) return;
        if (this.state.activeListId === null) return;
        if (!isListsDirty(this.state)) return;
        void this.saveNow();
      },
      fast ? 300 : 1500,
    );
  }

  private buildPartial(state: ListsSnapshot): ListPatchInput {
    const partial: ListPatchInput = {};
    if (state.title !== state.cleanTitle) partial.title = state.title;
    if (state.description !== state.cleanDescription) partial.description = state.description;
    if (state.itemsFingerprint !== state.cleanItemsJSON) partial.items = state.items;
    return partial;
  }

  private async performPatch(): Promise<boolean> {
    const current = this.state;
    const listId = current.activeListId;
    if (listId === null) return false;
    const generation = this.saveGeneration;
    const sentTitle = current.title;
    const sentDescription = current.description;
    const sentItemsJSON = current.itemsFingerprint;
    const sentUpdatedAt = current.loadedUpdatedAt;
    const partial = this.buildPartial(current);
    const body: ListPatchInput =
      Object.keys(partial).length > 0
        ? partial
        : { title: current.title, description: current.description, items: current.items };
    this.update({ saveStatus: "saving", saveError: "" });
    let outcome: PatchOutcome;
    try {
      outcome = await this.api.patchList(listId, body, sentUpdatedAt ?? undefined);
    } catch {
      outcome = { status: "error", network: true };
    }
    if (outcome.status === "ok") {
      const state = outcome.state;
      if (generation !== this.saveGeneration) {
        this.applyServerStateToSidebarOnly(state);
        return false;
      }
      const drifted =
        this.state.title !== sentTitle ||
        this.state.description !== sentDescription ||
        this.state.itemsFingerprint !== sentItemsJSON;
      if (drifted) {
        const cleanItemsJSON = itemsFingerprint(state.items);
        const entries = this.state.sidebar.entries.map((entry) =>
          entry.id === state.id ? { ...entry, updated_at: state.updated_at } : entry,
        );
        this.update({
          loadedUpdatedAt: state.updated_at,
          cleanTitle: state.title,
          cleanDescription: state.description,
          cleanItemsJSON,
          saveStatus: "dirty",
          saveError: "",
          conflict: null,
          sidebar: { ...this.state.sidebar, entries },
        });
        this.scheduleAutosave();
        return true;
      }
      const fingerprint = itemsFingerprint(state.items);
      this.update({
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
        sidebar: applySummaryToSidebar(this.state.sidebar, summaryFromState(state)),
      });
      return true;
    }
    if (generation !== this.saveGeneration) return false;
    if (outcome.status === "conflict") {
      this.update({ conflict: outcome.state, saveStatus: "error" });
      return false;
    }
    if (outcome.status === "not_found") {
      this.update({ saveStatus: "error", saveError: "Liste nicht gefunden." });
      return false;
    }
    this.update({
      saveStatus: "error",
      saveError: outcome.network
        ? "Speichern fehlgeschlagen (Netzwerkfehler)"
        : "Speichern fehlgeschlagen",
    });
    return false;
  }

  private async performCreate(manual: boolean): Promise<boolean> {
    if (!manual) return false;
    const current = this.state;
    if (current.activeListId !== null) return false;
    if (!current.title.trim() && !current.description.trim()) {
      this.update({ saveError: "Gib deiner Liste einen Titel oder eine Beschreibung ein." });
      return false;
    }
    const generation = this.saveGeneration;
    const sentTitle = current.title;
    const sentDescription = current.description;
    const sentItemsJSON = current.itemsFingerprint;
    this.update({ saveStatus: "saving", saveError: "" });
    let outcome: CreateOutcome;
    try {
      outcome = await this.api.createList({
        title: current.title,
        description: current.description,
        items: current.items,
      });
    } catch {
      outcome = { status: "error", network: true };
    }
    if (outcome.status === "ok") {
      const state = outcome.state;
      if (generation !== this.saveGeneration || this.state.activeListId !== null) {
        void this.refreshSidebar({ showLoading: false });
        return true;
      }
      this.clearDraftStorage();
      const summary = summaryFromState(state);
      const fingerprint = itemsFingerprint(state.items);
      let sidebar = applySummaryToSidebar(this.state.sidebar, summary);
      const hadEntry = sidebar.entries.some((entry) => entry.id === summary.id);
      if (!hadEntry) {
        sidebar = {
          ...sidebar,
          entries: [summary, ...sidebar.entries],
          total: sidebar.total + 1,
        };
      }
      const drifted =
        this.state.title !== sentTitle ||
        this.state.description !== sentDescription ||
        this.state.itemsFingerprint !== sentItemsJSON;
      if (drifted) {
        const nextState: ListsSnapshot = {
          ...this.state,
          activeListId: state.id,
          loadedUpdatedAt: state.updated_at,
          cleanTitle: state.title,
          cleanDescription: state.description,
          cleanItemsJSON: fingerprint,
          saveStatus: "dirty",
          saveError: "",
          conflict: null,
          draftRestored: false,
        };
        this.state = {
          ...nextState,
          sidebar: syncSidebarEntryLive(sidebar, nextState),
          clock: this.now(),
        };
        this.emit();
        this.syncUrl("push");
        this.scheduleAutosave();
        void this.refreshSidebar({ showLoading: false });
        return true;
      }
      this.update({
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
        draftRestored: false,
        editingItemId: null,
        editLabel: "",
        sidebar,
      });
      this.syncUrl("push");
      void this.refreshSidebar({ showLoading: false });
      return true;
    }
    if (generation === this.saveGeneration && this.state.activeListId === null) {
      this.update({
        saveStatus: "error",
        saveError: outcome.network
          ? "Speichern fehlgeschlagen (Netzwerkfehler)"
          : "Speichern fehlgeschlagen",
      });
    }
    return false;
  }

  saveNow(manual = false): Promise<boolean> {
    const key = this.state.activeListId;
    if (this.inFlight && this.inFlight.key === key) return this.inFlight.promise;
    const promise =
      key === null
        ? manual
          ? this.performCreate(true)
          : Promise.resolve(false)
        : this.performPatch();
    this.inFlight = { key, promise };
    const clear = (): void => {
      if (this.inFlight && this.inFlight.promise === promise) this.inFlight = null;
    };
    promise.then(clear, clear);
    return promise;
  }

  create(): Promise<boolean> {
    return this.state.activeListId === null ? this.saveNow(true) : this.flushNow();
  }

  retrySave(): void {
    if (this.state.offline) return;
    void this.saveNow(true);
  }

  async flushNow(): Promise<boolean> {
    this.clearAutosave();
    const key = this.state.activeListId;
    if (this.inFlight && this.inFlight.key === key) {
      await this.inFlight.promise.catch(() => false);
    }
    if (this.state.conflict !== null) return false;
    if (!isListsDirty(this.state)) return true;
    if (this.state.activeListId === null) return false;
    return this.saveNow();
  }

  flushKeepalive(): void {
    this.clearAutosave();
    const state = this.state;
    if (state.activeListId === null) return;
    if (state.conflict !== null) return;
    if (!isListsDirty(state)) return;
    const partial = this.buildPartial(state);
    if (Object.keys(partial).length === 0) return;
    const fingerprint = `${state.activeListId}|${state.loadedUpdatedAt ?? ""}|${JSON.stringify(partial)}`;
    if (fingerprint === this.lastKeepalive) return;
    this.lastKeepalive = fingerprint;
    this.api.sendKeepalivePatch(state.activeListId, partial, state.loadedUpdatedAt ?? undefined);
  }

  // ── list navigation ──────────────────────────────────────────────────────

  private prepareListSwitch(): void {
    this.clearAutosave();
    this.flushKeepalive();
  }

  async selectList(id: number): Promise<void> {
    if (this.state.activeListId === id) return;
    if (this.state.loadingList && this.loadingListId === id) return;
    this.prepareListSwitch();
    const seq = ++this.loadSeq;
    this.loadAbort?.abort();
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    this.loadAbort = controller;
    this.loadingListId = id;
    const wasIdsMode = this.state.sidebar.idsMode;
    const sidebar = wasIdsMode
      ? { ...this.state.sidebar, idsMode: false, ids: null }
      : this.state.sidebar;
    this.update({
      loadingList: true,
      loadError: "",
      failedLoadId: null,
      conflict: null,
      saveError: "",
      editingItemId: null,
      editLabel: "",
      descriptionOpen: false,
      draftRestored: false,
      sidebar,
    });
    try {
      const outcome = await this.api.getList(id, controller?.signal);
      if (seq !== this.loadSeq) return;
      this.loadingListId = null;
      if (outcome.status === "ok") {
        this.hydrateEditor(outcome.state);
        if (wasIdsMode) void this.refreshSidebar({ showLoading: false });
        this.syncUrl("push");
      } else if (outcome.status === "not_found") {
        this.replaceWithNewEditor(false, {
          loadError: "Liste nicht gefunden.",
          sidebar: { ...this.state.sidebar, loading: !this.state.sidebar.idsMode },
        });
        this.syncUrl("replace");
        void this.refreshSidebar({ showLoading: false });
      } else {
        this.update({
          loadingList: false,
          loadError: "Liste konnte nicht geladen werden.",
          failedLoadId: id,
        });
      }
    } catch {
      if (seq !== this.loadSeq) return;
      this.loadingListId = null;
      this.update({
        loadingList: false,
        loadError: "Liste konnte nicht geladen werden.",
        failedLoadId: id,
      });
    }
  }

  retryLoad(): void {
    const id = this.state.failedLoadId;
    if (id !== null) void this.selectList(id);
  }

  newList(): void {
    if (this.state.activeListId === null && !this.state.loadingList) return;
    this.prepareListSwitch();
    this.loadSeq++;
    this.loadAbort?.abort();
    this.loadAbort = null;
    this.replaceWithNewEditor(true);
    this.syncUrl("push");
    this.announce("Neue Liste");
  }

  async handlePopState(): Promise<void> {
    if (typeof window === "undefined") return;
    const urlState = parseListsSearchParams(new URLSearchParams(window.location.search));
    this.clearAutosave();
    this.flushKeepalive();
    this.saveGeneration++;
    this.inFlight = null;
    const seq = ++this.loadSeq;
    this.loadAbort?.abort();
    this.loadAbort = null;
    this.loadingListId = null;

    const previous = this.state.sidebar;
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
    this.update({
      sidebar: nextSidebar,
      loadingList: false,
      loadError: "",
      failedLoadId: null,
      conflict: null,
      editingItemId: null,
      editLabel: "",
      renameListId: null,
      renameValue: "",
    });
    if (sidebarChanged) {
      await this.refreshSidebar({ showLoading: false });
      if (seq !== this.loadSeq) return;
    }

    const entries = this.state.sidebar.entries;
    let targetId = urlState.load;
    if (
      targetId === null &&
      !urlState.isNew &&
      shouldDefaultOpenList(urlState, entries.length > 0)
    ) {
      targetId = entries[0]!.id;
    }

    const undoId = urlState.undo;
    let pendingUndo = this.state.pendingUndo;
    if (undoId === null) {
      pendingUndo = null;
    } else if (pendingUndo?.id !== undoId) {
      pendingUndo = this.undoCache.get(undoId) ?? { id: undoId, title: "", description: "" };
    }
    if ((pendingUndo?.id ?? null) !== (this.state.pendingUndo?.id ?? null)) {
      this.clearUndoTimer();
      this.update({ pendingUndo });
      if (pendingUndo) this.scheduleUndoExpiry();
    }

    if (targetId === null) {
      if (this.state.activeListId !== null) this.replaceWithNewEditor(true);
      return;
    }
    if (this.state.activeListId === targetId) return;
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    this.loadAbort = controller;
    this.loadingListId = targetId;
    this.update({ loadingList: true, loadError: "", failedLoadId: null });
    try {
      const outcome = await this.api.getList(targetId, controller?.signal);
      if (seq !== this.loadSeq) return;
      this.loadingListId = null;
      if (outcome.status === "ok") {
        this.hydrateEditor(outcome.state);
      } else if (outcome.status === "not_found") {
        this.replaceWithNewEditor(false, { loadError: "Liste nicht gefunden." });
        void this.refreshSidebar({ showLoading: false });
      } else {
        this.update({
          loadingList: false,
          loadError: "Liste konnte nicht geladen werden.",
          failedLoadId: targetId,
        });
      }
    } catch {
      if (seq !== this.loadSeq) return;
      this.loadingListId = null;
      this.update({
        loadingList: false,
        loadError: "Liste konnte nicht geladen werden.",
        failedLoadId: targetId,
      });
    }
  }

  // ── sidebar data + controls ──────────────────────────────────────────────

  async refreshSidebar(options: { showLoading?: boolean } = {}): Promise<void> {
    const seq = ++this.sidebarSeq;
    this.sidebarAbort?.abort();
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    this.sidebarAbort = controller;
    if (options.showLoading !== false) {
      this.update({ sidebar: { ...this.state.sidebar, loading: true, error: "" } });
    }
    const sidebar = this.state.sidebar;
    try {
      if (sidebar.idsMode && sidebar.ids) {
        const results = await Promise.all(
          sidebar.ids.map((id) => this.api.getList(id, controller?.signal)),
        );
        if (seq !== this.sidebarSeq) return;
        const entries = results.flatMap((result) =>
          result.status === "ok" ? [summaryFromState(result.state)] : [],
        );
        this.update({
          sidebar: {
            ...this.state.sidebar,
            entries,
            offset: 0,
            limit: listsPageLimit(sidebar.size),
            hasMore: false,
            total: entries.length,
            loading: false,
            error: "",
          },
        });
        return;
      }
      const limit = listsPageLimit(sidebar.size);
      const outcome = await this.api.getSummaries(
        {
          offset: sidebar.offset,
          limit,
          ...(sidebar.filter ? { filter: sidebar.filter } : {}),
          sort: sidebar.sort,
        },
        controller?.signal,
      );
      if (seq !== this.sidebarSeq) return;
      if (outcome.status === "error") {
        this.update({
          sidebar: { ...this.state.sidebar, loading: false, error: "Listen konnten nicht geladen werden." },
        });
        return;
      }
      if (outcome.data.length === 0 && sidebar.offset > 0) {
        const lastOffset =
          outcome.total > 0 ? Math.floor((outcome.total - 1) / limit) * limit : 0;
        if (lastOffset !== sidebar.offset) {
          this.update({ sidebar: { ...this.state.sidebar, offset: lastOffset } });
          this.syncUrl("replace");
          return this.refreshSidebar({ showLoading: false });
        }
      }
      this.update({
        sidebar: {
          ...this.state.sidebar,
          entries: outcome.data,
          offset: outcome.offset,
          limit,
          hasMore: outcome.hasMore,
          total: outcome.total,
          loading: false,
          error: "",
        },
      });
    } catch {
      if (seq !== this.sidebarSeq) return;
      this.update({
        sidebar: { ...this.state.sidebar, loading: false, error: "Listen konnten nicht geladen werden." },
      });
    }
  }

  retrySidebar(): void {
    this.update({ sidebar: { ...this.state.sidebar, loading: true, error: "" } });
    void this.refreshSidebar({ showLoading: false });
  }

  applySidebarQuery(patch: { filter?: string; sort?: SidebarSort; size?: ListsSize }): void {
    const current = this.state.sidebar;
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
    this.update({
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
    this.syncUrl("replace");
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
    const current = this.state.sidebar;
    if (current.idsMode) return;
    const normalized = Number.isSafeInteger(offset) && offset > 0 ? offset : 0;
    if (normalized === current.offset) return;
    this.update({
      sidebar: { ...current, offset: normalized, loading: true, error: "" },
      renameListId: null,
      renameValue: "",
    });
    this.syncUrl("push");
    void this.refreshSidebar({ showLoading: false });
  }

  // ── delete / restore undo notice ─────────────────────────────────────────

  async deleteList(id: number): Promise<boolean> {
    if (this.deletingIds.has(id)) return false;
    const entry = this.state.sidebar.entries.find((item) => item.id === id);
    if (!entry) return false;
    this.deletingIds.add(id);
    const wasActive = this.state.activeListId === id;
    if (wasActive) {
      this.clearAutosave();
      this.flushKeepalive();
    }
    try {
      const outcome = await this.api.deleteList(id);
      if (outcome.status === "ok") {
        const undo: PendingListUndo = {
          id: outcome.deleted.id,
          title: outcome.deleted.title,
          description: outcome.deleted.description,
        };
        this.undoCache.set(undo.id, undo);
        const currentSidebar = this.state.sidebar;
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
        this.clearUndoTimer();
        const announcePatch = {
          announcement: "Liste gelöscht",
          announcementSeq: this.state.announcementSeq + 1,
        };
        if (wasActive) {
          this.loadSeq++;
          this.loadAbort?.abort();
          this.loadAbort = null;
          this.loadingListId = null;
          this.saveGeneration++;
          this.clearAutosave();
          this.update({
            ...this.newEditorFields(false),
            sidebar: nextSidebar,
            pendingUndo: undo,
            restoringUndo: false,
            undoKey: this.state.undoKey + 1,
            ...announcePatch,
          });
        } else {
          this.update({
            sidebar: nextSidebar,
            pendingUndo: undo,
            restoringUndo: false,
            undoKey: this.state.undoKey + 1,
            ...announcePatch,
          });
        }
        this.syncUrl("replace");
        this.scheduleUndoExpiry();
        void this.refreshSidebar({ showLoading: false });
        return true;
      }
      if (outcome.status === "not_found") {
        const currentSidebar = this.state.sidebar;
        const entries = currentSidebar.entries.filter((item) => item.id !== id);
        const ids =
          currentSidebar.idsMode && currentSidebar.ids
            ? currentSidebar.ids.filter((value) => value !== id)
            : currentSidebar.ids;
        const idsMode = currentSidebar.idsMode && ids !== null && ids.length > 0;
        if (wasActive) {
          this.update({
            ...this.newEditorFields(false),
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
          this.syncUrl("replace");
        } else {
          this.update({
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
      this.update({
        sidebar: {
          ...this.state.sidebar,
          error: outcome.network
            ? "Löschen fehlgeschlagen (Netzwerkfehler)."
            : "Löschen fehlgeschlagen.",
        },
      });
      return false;
    } catch {
      this.update({
        sidebar: { ...this.state.sidebar, error: "Löschen fehlgeschlagen (Netzwerkfehler)." },
      });
      return false;
    } finally {
      this.deletingIds.delete(id);
    }
  }

  private clearUndoTimer(): void {
    if (this.undoTimer !== null) {
      clearTimeout(this.undoTimer);
      this.undoTimer = null;
    }
  }

  private scheduleUndoExpiry(): void {
    this.clearUndoTimer();
    if (this.state.pendingUndo === null) return;
    this.undoTimer = setTimeout(() => {
      this.undoTimer = null;
      this.dismissUndo();
    }, LISTS_SIDEBAR_UNDO_WINDOW_MS);
  }

  pauseUndo(): void {
    if (this.state.pendingUndo !== null) this.clearUndoTimer();
  }

  resumeUndo(): void {
    if (this.state.pendingUndo === null) return;
    this.clearUndoTimer();
    this.update({ undoKey: this.state.undoKey + 1 });
    this.scheduleUndoExpiry();
  }

  dismissUndo(): void {
    if (this.state.pendingUndo === null) return;
    this.clearUndoTimer();
    this.update({ pendingUndo: null, restoringUndo: false });
    this.syncUrl("replace");
  }

  async restoreList(id: number): Promise<boolean> {
    if (this.state.restoringUndo) return false;
    this.update({ restoringUndo: true });
    let outcome: RestoreOutcome;
    try {
      outcome = await this.api.restoreList(id);
    } catch {
      outcome = { status: "error", network: true };
    }
    if (outcome.status === "ok") {
      this.clearUndoTimer();
      const wasPending = this.state.pendingUndo?.id === id;
      this.update({
        ...(wasPending ? { pendingUndo: null } : {}),
        restoringUndo: false,
        sidebar: {
          ...this.state.sidebar,
          loading: !this.state.sidebar.idsMode,
          error: "",
        },
        focusListId: id,
        announcement: "Liste wiederhergestellt",
        announcementSeq: this.state.announcementSeq + 1,
      });
      this.syncUrl("replace");
      void this.refreshSidebar({ showLoading: false });
      return true;
    }
    if (outcome.status === "not_found") {
      this.clearUndoTimer();
      const wasPending = this.state.pendingUndo?.id === id;
      this.update({
        ...(wasPending ? { pendingUndo: null } : {}),
        restoringUndo: false,
        sidebar: {
          ...this.state.sidebar,
          loading: !this.state.sidebar.idsMode,
          error: "Liste nicht gefunden.",
        },
      });
      this.syncUrl("replace");
      void this.refreshSidebar({ showLoading: false });
      return false;
    }
    this.update({
      restoringUndo: false,
      sidebar: {
        ...this.state.sidebar,
        error: outcome.network
          ? "Wiederherstellen fehlgeschlagen (Netzwerkfehler)."
          : "Wiederherstellen fehlgeschlagen.",
      },
    });
    return false;
  }

  // ── inline rename ────────────────────────────────────────────────────────

  startRename(id: number): void {
    const entry = this.state.sidebar.entries.find((item) => item.id === id);
    if (!entry) return;
    const label = entry.title.trim() || entry.description.trim() || UNTITLED_LIST_LABEL;
    this.update({ renameListId: id, renameValue: label });
  }

  setRenameValue(value: string): void {
    if (this.state.renameListId === null) return;
    if (value === this.state.renameValue) return;
    this.update({ renameValue: value });
  }

  cancelRename(): void {
    if (this.state.renameListId === null) return;
    this.update({ renameListId: null, renameValue: "" });
  }

  async commitRename(): Promise<void> {
    const id = this.state.renameListId;
    if (id === null) return;
    const value = this.state.renameValue.trim();
    const entry = this.state.sidebar.entries.find((item) => item.id === id);
    const currentLabel = entry
      ? entry.title.trim() || entry.description.trim() || UNTITLED_LIST_LABEL
      : "";
    this.update({ renameListId: null, renameValue: "" });
    if (!entry || !value || value === currentLabel) return;
    let outcome: PatchOutcome;
    try {
      outcome = await this.api.patchList(id, { title: value }, entry.updated_at);
    } catch {
      outcome = { status: "error", network: true };
    }
    if (outcome.status === "ok") {
      const state = outcome.state;
      const sidebar = applySummaryToSidebar(this.state.sidebar, summaryFromState(state));
      if (this.state.activeListId === id) {
        const next: ListsSnapshot = {
          ...this.state,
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
        next.clock = this.now();
        this.state = next;
        this.emit();
        if (dirty && this.state.conflict === null) this.scheduleAutosave();
        else if (!dirty) this.clearAutosave();
      } else {
        this.update({ sidebar });
      }
      return;
    }
    if (outcome.status === "conflict") {
      const sidebar = applySummaryToSidebar(
        this.state.sidebar,
        summaryFromState(outcome.state),
      );
      this.update({
        sidebar: {
          ...sidebar,
          error: "Umbenennen fehlgeschlagen: Die Liste wurde inzwischen geändert.",
        },
      });
      return;
    }
    if (outcome.status === "not_found") {
      this.update({ sidebar: { ...this.state.sidebar, error: "Liste nicht gefunden." } });
      void this.refreshSidebar({ showLoading: false });
      return;
    }
    this.update({
      sidebar: {
        ...this.state.sidebar,
        error: outcome.network
          ? "Umbenennen fehlgeschlagen (Netzwerkfehler)."
          : "Umbenennen fehlgeschlagen.",
      },
    });
  }

  clearFocusRequest(): void {
    if (this.state.focusListId !== null) this.update({ focusListId: null });
  }
}
