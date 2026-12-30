import type {
  CreateOutcome,
  PatchOutcome,
} from "@/lib/lists-api";
import type { ListsSidebarState, PendingListUndo } from "@/lib/lists-client-types";
import { toListItems } from "@/lib/list-json";
import {
  MAX_LIST_NESTING_DEPTH,
  type ListPatchInput,
  type ListState,
} from "@/lib/list-types";
import {
  addItem as appendItem,
  appendNestedItem,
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
  setDoneByIds,
  toggleNestedItemDone,
  type ItemEdit,
} from "@/lib/lists-state";
import type { ListsStoreCore } from "@/lib/lists-store-core";
import {
  applySummaryToSidebar,
  defaultView,
  draftHasContent,
  emptyPickerFields,
  findNestedContainerDepth,
  idsKey,
  isListsDirty,
  LISTS_DRAFT_KEY,
  summaryFromState,
  syncSidebarEntryLive,
  type DraftStorage,
  type KeepaliveSnapshot,
  type ListDraft,
  type ListsItemUndo,
  type ListsSnapshot,
} from "@/lib/lists-store-types";
import {
  LISTS_DEFAULT_PAGE_SIZE,
  parseListsSearchParams,
  shouldDefaultOpenList,
} from "@/lib/lists-url";

export interface DocumentSessionDeps {
  clearPickerSearch: () => void;
  clearNoticeTimer: () => void;
  clearUndoTimer: () => void;
  getUndoEntry: (id: number) => PendingListUndo | undefined;
  scheduleUndoExpiry: () => void;
  refreshSidebar: (options?: { showLoading?: boolean }) => Promise<void>;
}

export class DocumentSession {
  readonly #core: ListsStoreCore;
  readonly #storageOption: DraftStorage | null | undefined;
  readonly #deps: DocumentSessionDeps;

  #autosaveTimer: ReturnType<typeof setTimeout> | null = null;
  #loadSeq = 0;
  #loadAbort: AbortController | null = null;
  #loadingListId: number | null = null;
  #saveGeneration = 0;
  #inFlight: { key: number | null; promise: Promise<boolean> } | null = null;
  #lastKeepalive = "";
  #lastKeepaliveState: KeepaliveSnapshot | null = null;

  constructor(
    core: ListsStoreCore,
    storageOption: DraftStorage | null | undefined,
    deps: DocumentSessionDeps,
  ) {
    this.#core = core;
    this.#storageOption = storageOption;
    this.#deps = deps;
  }

  #pickerResetPatch(): Partial<ListsSnapshot> {
    this.#deps.clearPickerSearch();
    return emptyPickerFields();
  }

  refreshOnlineStatus(): void {
    if (typeof navigator === "undefined") return;
    const offline = navigator.onLine === false;
    if (offline !== this.#core.state.offline) this.#core.update({ offline });
  }

  restoreInitialDraft(): void {
    const state = this.#core.state;
    if (state.activeListId !== null || state.draftRestored) return;
    const draft = this.readDraft();
    if (!draft) return;
    const fingerprint = itemsFingerprint(draft.items);
    this.#core.update({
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

  getLoadSeq(): number {
    return this.#loadSeq;
  }

  cancelListLoads(): void {
    this.#loadSeq++;
    this.#loadAbort?.abort();
    this.#loadAbort = null;
    this.#loadingListId = null;
  }

  cancelPendingWork(): void {
    this.clearAutosave();
    this.cancelListLoads();
    this.#saveGeneration++;
    this.#inFlight = null;
    this.#resetKeepalive();
  }

  /** Resets the editor after the active list was deleted (sidebar undo flow). */
  resetAfterDeletedActiveList(extra: Partial<ListsSnapshot>): void {
    this.cancelListLoads();
    this.#saveGeneration++;
    this.clearAutosave();
    this.#loadingListId = null;
    this.#core.update({ ...this.newEditorFields(false), ...extra });
  }

  #resetKeepalive(): void {
    this.#lastKeepalive = "";
    this.#lastKeepaliveState = null;
  }

  handleOffline(): void {
    if (!this.#core.state.offline) this.#core.update({ offline: true });
  }

  handleOnline(): void {
    if (this.#core.state.offline) this.#core.update({ offline: false });
    if (this.#core.state.activeListId !== null) {
      if (!this.#core.state.conflict && (this.#core.state.saveError !== "" || isListsDirty(this.#core.state))) {
        void this.saveNow(true);
      }
    } else if (this.#core.state.saveError !== "") {
      void this.saveNow(true);
    }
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

  readDraft(): ListDraft | null {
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
    if (this.#core.state.activeListId !== null) return;
    this.#saveGeneration++;
    this.clearAutosave();
    this.#core.update({
      ...this.newEditorFields(false),
      announcement: "Entwurf verworfen",
      announcementSeq: this.#core.state.announcementSeq + 1,
    });
  }

  // ── snapshot helpers ─────────────────────────────────────────────────────


  newEditorFields(restoreDraft: boolean): Partial<ListsSnapshot> {
    this.#deps.clearNoticeTimer();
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

  hydrateEditor(state: ListState): void {
    this.clearAutosave();
    this.#saveGeneration++;
    this.#inFlight = null;
    this.#resetKeepalive();
    this.#deps.clearNoticeTimer();
    this.#loadingListId = null;
    const items = cloneItems(state.items);
    const fingerprint = itemsFingerprint(items);
    const sidebar = applySummaryToSidebar(this.#core.state.sidebar, summaryFromState(state));
    this.#core.update({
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

  replaceWithNewEditor(
    restoreDraft: boolean,
    extra: Partial<ListsSnapshot> = {},
  ): void {
    this.clearAutosave();
    this.#saveGeneration++;
    this.#inFlight = null;
    this.#resetKeepalive();
    this.#deps.clearNoticeTimer();
    this.#loadingListId = null;
    this.#core.update({ ...this.newEditorFields(restoreDraft), ...extra });
  }

  #applyServerStateToSidebarOnly(state: ListState): void {
    const sidebar = applySummaryToSidebar(this.#core.state.sidebar, summaryFromState(state));
    if (sidebar !== this.#core.state.sidebar) this.#core.update({ sidebar });
  }

  // ── editor mutations ─────────────────────────────────────────────────────


  setTitle(value: string): void {
    if (value === this.#core.state.title) return;
    this.applyEditorChange({ title: value });
  }

  setDescription(value: string): void {
    if (value === this.#core.state.description) return;
    this.applyEditorChange({ description: value });
  }

  setDescriptionOpen(open: boolean): void {
    if (open === this.#core.state.descriptionOpen) return;
    this.#core.update({ descriptionOpen: open });
  }

  blurEditorField(): void {
    if (this.#core.state.activeListId === null) return;
    if (this.#core.state.conflict !== null) return;
    if (!isListsDirty(this.#core.state)) return;
    this.scheduleAutosave(true);
  }

  setNewItemLabel(value: string): void {
    if (value === this.#core.state.newItemLabel) return;
    this.#core.update({ newItemLabel: value });
  }

  addItem(): void {
    const label = this.#core.state.newItemLabel.trim();
    if (!label) return;
    const item = createItem(label, crypto.randomUUID(), this.#core.now());
    this.applyEditorChange(
      { items: appendItem(this.#core.state.items, item), newItemLabel: "" },
      { fast: true, announce: "Element hinzugefügt" },
    );
  }

  toggleItem(id: string): void {
    const item = this.#core.state.items.find((entry) => entry.id === id);
    if (!item || isNestedListItem(item)) return;
    const done = item.done !== true;
    const items = setDoneByIds(this.#core.state.items, new Set([id]), done, this.#core.now());
    this.applyEditorChange(
      { items },
      { fast: true, announce: done ? "Als erledigt markiert" : "Als offen markiert" },
    );
  }

  deleteItem(id: string): void {
    const index = this.#core.state.items.findIndex((entry) => entry.id === id);
    if (index === -1) return;
    const snapshot = cloneItems(this.#core.state.items);
    const items = deleteItemAt(this.#core.state.items, index);
    const wasEditing = this.#core.state.editDraft?.id === id;
    const nestedEditingId = this.#core.state.editingNestedId;
    const clearsNestedEdit =
      nestedEditingId !== null &&
      findNestedItemLabel([this.#core.state.items[index]!], nestedEditingId) !== null;
    const selectedItemIds = new Set(this.#core.state.selectedItemIds);
    selectedItemIds.delete(id);
    this.applyEditorChange(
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
    if (this.#core.state.undoItem === null) return;
    const items = cloneItems(this.#core.state.undoItem.items);
    this.applyEditorChange(
      { items },
      { fast: true, undo: null, announce: "Rückgängig gemacht" },
    );
  }

  startEdit(id: string): void {
    const item = this.#core.state.items.find((entry) => entry.id === id);
    if (!item || isNestedListItem(item)) return;
    this.#core.update({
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
    const draft = this.#core.state.editDraft;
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
    this.#core.update({ editDraft: next });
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
    const draft = this.#core.state.editDraft;
    if (!draft) return;
    const item = this.#core.state.items.find((entry) => entry.id === draft.id);
    const label = draft.label.trim();
    if (!item || isNestedListItem(item) || !label) {
      this.#core.update({ editDraft: null });
      return;
    }
    const items = this.#core.state.items.map((entry) =>
      entry.id === draft.id && !isNestedListItem(entry)
        ? editItemFields(
            entry,
            {
              label,
              priority: draft.priority,
              due: draft.due,
              tags: draft.tags,
            },
            this.#core.now(),
          )
        : entry,
    );
    this.applyEditorChange(
      { items, editDraft: null, openItemMenuId: null },
      { fast: true, announce: "Element gespeichert" },
    );
  }

  cancelEdit(): void {
    if (this.#core.state.editDraft === null) return;
    this.#core.update({ editDraft: null, openItemMenuId: null });
  }

  // ── bulk selection and actions ───────────────────────────────────────────


  toggleNestedItem(id: string): void {
    const next = toggleNestedItemDone(this.#core.state.items, id, this.#core.now());
    if (next === this.#core.state.items) return;
    this.applyEditorChange({ items: next }, { fast: true });
  }

  deleteNestedItem(id: string): void {
    const next = deleteNestedItemIn(this.#core.state.items, id, this.#core.now());
    if (next === this.#core.state.items) return;
    const snapshot = cloneItems(this.#core.state.items);
    const editedId = this.#core.state.editingNestedId;
    const clearsEdit =
      editedId !== null && findNestedItemLabel(next, editedId) === null;
    this.applyEditorChange(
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
    const next = moveNestedItemIn(this.#core.state.items, id, direction, this.#core.now());
    if (next === this.#core.state.items) return;
    this.applyEditorChange(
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
    const label = findNestedItemLabel(this.#core.state.items, id);
    if (label === null) return;
    this.#core.update({
      editDraft: null,
      editingNestedId: id,
      nestedEditText: label,
      openItemMenuId: null,
    });
  }

  setNestedEditText(value: string): void {
    if (this.#core.state.editingNestedId === null) return;
    if (value === this.#core.state.nestedEditText) return;
    this.#core.update({ nestedEditText: value });
  }

  saveNestedEdit(): void {
    const id = this.#core.state.editingNestedId;
    if (id === null) return;
    const label = this.#core.state.nestedEditText.trim();
    if (!label) {
      this.#core.update({ editingNestedId: null, nestedEditText: "" });
      return;
    }
    const next = editNestedItemLabel(this.#core.state.items, id, label, this.#core.now());
    if (next === this.#core.state.items) {
      this.#core.update({ editingNestedId: null, nestedEditText: "" });
      return;
    }
    this.applyEditorChange(
      { items: next, editingNestedId: null, nestedEditText: "", openItemMenuId: null },
      { fast: true, announce: "Name geändert" },
    );
  }

  cancelNestedEdit(): void {
    if (this.#core.state.editingNestedId === null) return;
    this.#core.update({ editingNestedId: null, nestedEditText: "", openItemMenuId: null });
  }

  addNestedItem(parentId: string, label: string): boolean {
    const trimmed = label.trim();
    if (!parentId || !trimmed) return false;
    const parentDepth = findNestedContainerDepth(this.#core.state.items, parentId);
    if (parentDepth === null || parentDepth + 1 > MAX_LIST_NESTING_DEPTH) return false;
    const now = this.#core.now();
    const item = createItem(trimmed, crypto.randomUUID(), now);
    const next = appendNestedItem(this.#core.state.items, parentId, item, now);
    if (next === this.#core.state.items) return false;
    this.applyEditorChange(
      { items: next },
      { fast: true, announce: "Element zur Unterliste hinzugefügt" },
    );
    return true;
  }


  applyEditorChange(
    patch: Partial<ListsSnapshot>,
    options: { fast?: boolean; undo?: ListsItemUndo | null; announce?: string } = {},
  ): void {
    // Transfers hold a server-side snapshot of the source items; block item
    // edits while one is in flight so the response cannot overwrite them.
    // Title/description edits are allowed and rebased by #applyTransferSourceState.
    if (this.#core.state.transferBusy && patch.transferBusy !== false && patch.items !== undefined) {
      return;
    }
    const current = this.#core.state;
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
    this.#core.replaceState({ ...merged, clock: this.#core.now() });
    if (dirty && merged.activeListId !== null) {
      this.scheduleAutosave(options.fast === true);
    } else {
      this.clearAutosave();
    }
  }

  discardChanges(): void {
    this.clearAutosave();
    this.#saveGeneration++;
    if (this.#core.state.activeListId === null) this.#clearDraftStorage();
    const items = parseItemsFingerprint(this.#core.state.cleanItemsJSON);
    const fingerprint = itemsFingerprint(items);
    let snapshot: ListsSnapshot = {
      ...this.#core.state,
      title: this.#core.state.cleanTitle,
      description: this.#core.state.cleanDescription,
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
      clock: this.#core.now(),
    };
    snapshot = { ...snapshot, sidebar: syncSidebarEntryLive(snapshot.sidebar, snapshot) };
    this.#core.replaceState(snapshot);
  }

  reloadFromServer(): void {
    const serverState = this.#core.state.conflict;
    if (!serverState) return;
    this.hydrateEditor(serverState);
  }

  forceOverwrite(): void {
    const serverState = this.#core.state.conflict;
    if (!serverState) return;
    this.#core.update({ conflict: null, loadedUpdatedAt: serverState.updated_at });
    void this.saveNow();
  }

  dismissSaveError(): void {
    if (this.#core.state.saveError === "") return;
    const saveStatus =
      this.#core.state.saveStatus === "error" && this.#core.state.conflict === null
        ? isListsDirty(this.#core.state)
          ? "dirty"
          : "saved"
        : this.#core.state.saveStatus;
    this.#core.update({ saveError: "", saveStatus });
  }

  // ── saving ───────────────────────────────────────────────────────────────


  clearAutosave(): void {
    if (this.#autosaveTimer !== null) {
      clearTimeout(this.#autosaveTimer);
      this.#autosaveTimer = null;
    }
  }

  scheduleAutosave(fast = false): void {
    this.clearAutosave();
    if (this.#core.state.activeListId === null) return;
    if (this.#core.state.conflict !== null) return;
    if (!isListsDirty(this.#core.state)) return;
    this.#autosaveTimer = setTimeout(
      () => {
        this.#autosaveTimer = null;
        if (this.#core.state.conflict !== null) return;
        if (this.#core.state.activeListId === null) return;
        if (!isListsDirty(this.#core.state)) return;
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
    this.#core.update({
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
      sidebar: applySummaryToSidebar(this.#core.state.sidebar, summaryFromState(server)),
    });
  }

  #advanceBaselineFromServer(server: ListState): void {
    const cleanItemsJSON = itemsFingerprint(toListItems(server.items));
    let sidebar = applySummaryToSidebar(this.#core.state.sidebar, summaryFromState(server));
    sidebar = syncSidebarEntryLive(sidebar, this.#core.state);
    this.#core.update({
      loadedUpdatedAt: server.updated_at,
      cleanTitle: server.title,
      cleanDescription: server.description,
      cleanItemsJSON,
      sidebar,
    });
  }

  async #performPatch(): Promise<boolean> {
    for (let attempt = 0; attempt < 2; attempt++) {
      const current = this.#core.state;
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
      this.#core.update({ saveStatus: "saving", saveError: "" });
      let outcome: PatchOutcome;
      try {
        outcome = await this.#core.api.patchList(listId, body, sentUpdatedAt ?? undefined);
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
          this.#core.state.title !== sentTitle ||
          this.#core.state.description !== sentDescription ||
          this.#core.state.itemsFingerprint !== sentItemsJSON;
        if (drifted) {
          const cleanItemsJSON = itemsFingerprint(toListItems(state.items));
          const sidebar = syncSidebarEntryLive(
            applySummaryToSidebar(this.#core.state.sidebar, summaryFromState(state)),
            this.#core.state,
          );
          const next: ListsSnapshot = {
            ...this.#core.state,
            loadedUpdatedAt: state.updated_at,
            cleanTitle: state.title,
            cleanDescription: state.description,
            cleanItemsJSON,
            saveError: "",
            conflict: null,
            sidebar,
          };
          const dirty = isListsDirty(next);
          this.#core.update({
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
          if (dirty) this.scheduleAutosave();
          else this.clearAutosave();
          return true;
        }
        const fingerprint = itemsFingerprint(state.items);
        this.#resetKeepalive();
        this.#core.update({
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
          sidebar: applySummaryToSidebar(this.#core.state.sidebar, summaryFromState(state)),
        });
        return true;
      }
      if (generation !== this.#saveGeneration) return false;
      if (outcome.status === "conflict") {
        const server = outcome.state;
        if (
          this.#matchesServerContent(
            server,
            this.#core.state.title,
            this.#core.state.description,
            itemsFingerprint(toListItems(this.#core.state.items)),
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
        this.#core.update({ conflict: server, saveStatus: "error" });
        return false;
      }
      if (outcome.status === "not_found") {
        this.#core.update({ saveStatus: "error", saveError: "Liste nicht gefunden." });
        return false;
      }
      this.#core.update({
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
    const current = this.#core.state;
    if (current.activeListId !== null) return false;
    if (!current.title.trim() && !current.description.trim()) {
      this.#core.update({ saveError: "Gib deiner Liste einen Titel oder eine Beschreibung ein." });
      return false;
    }
    const generation = this.#saveGeneration;
    const sentTitle = current.title;
    const sentDescription = current.description;
    const sentItemsJSON = current.itemsFingerprint;
    this.#core.update({ saveStatus: "saving", saveError: "" });
    let outcome: CreateOutcome;
    try {
      outcome = await this.#core.api.createList({
        title: current.title,
        description: current.description,
        items: current.items,
      });
    } catch {
      outcome = { status: "error", network: true };
    }
    if (outcome.status === "ok") {
      const state = outcome.state;
      if (generation !== this.#saveGeneration || this.#core.state.activeListId !== null) {
        void this.#deps.refreshSidebar({ showLoading: false });
        return true;
      }
      this.#clearDraftStorage();
      const summary = summaryFromState(state);
      const fingerprint = itemsFingerprint(state.items);
      let sidebar = applySummaryToSidebar(this.#core.state.sidebar, summary);
      const hadEntry = sidebar.entries.some((entry) => entry.id === summary.id);
      if (!hadEntry) {
        sidebar = {
          ...sidebar,
          entries: [summary, ...sidebar.entries],
          total: sidebar.total + 1,
        };
      }
      const drifted =
        this.#core.state.title !== sentTitle ||
        this.#core.state.description !== sentDescription ||
        this.#core.state.itemsFingerprint !== sentItemsJSON;
      if (drifted) {
        const base: ListsSnapshot = {
          ...this.#core.state,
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
        this.#core.replaceState({
          ...nextState,
          sidebar: syncSidebarEntryLive(sidebar, nextState),
          clock: this.#core.now(),
        });
        this.#resetKeepalive();
        this.#core.syncUrl("push");
        if (dirty) this.scheduleAutosave();
        else this.clearAutosave();
        void this.#deps.refreshSidebar({ showLoading: false });
        return true;
      }
      this.#resetKeepalive();
      this.#core.update({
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
      this.#core.syncUrl("push");
      void this.#deps.refreshSidebar({ showLoading: false });
      return true;
    }
    if (generation === this.#saveGeneration && this.#core.state.activeListId === null) {
      this.#core.update({
        saveStatus: "error",
        saveError: outcome.network
          ? "Speichern fehlgeschlagen (Netzwerkfehler)"
          : "Speichern fehlgeschlagen",
      });
    }
    return false;
  }

  saveNow(manual = false): Promise<boolean> {
    const key = this.#core.state.activeListId;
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
    return this.#core.state.activeListId === null ? this.saveNow(true) : this.flushNow();
  }

  retrySave(): void {
    if (this.#core.state.offline) return;
    void this.saveNow(true);
  }

  async flushNow(): Promise<boolean> {
    this.clearAutosave();
    const key = this.#core.state.activeListId;
    if (this.#inFlight && this.#inFlight.key === key) {
      await this.#inFlight.promise.catch(() => false);
    }
    if (this.#core.state.conflict !== null) return false;
    if (!isListsDirty(this.#core.state)) return true;
    if (this.#core.state.activeListId === null) return false;
    return this.saveNow();
  }

  flushKeepalive(): void {
    this.clearAutosave();
    const state = this.#core.state;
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
    this.#core.api.sendKeepalivePatch(state.activeListId, partial, state.loadedUpdatedAt ?? undefined);
  }

  // ── list navigation ──────────────────────────────────────────────────────


  async #flushBeforeSwitch(): Promise<boolean> {
    this.clearAutosave();
    if (this.#core.state.activeListId === null) return true;
    if (!isListsDirty(this.#core.state)) return true;
    const flushed = await this.flushNow();
    return flushed && !isListsDirty(this.#core.state);
  }

  async selectList(id: number): Promise<void> {
    if (this.#core.state.activeListId === id) {
      if (this.#core.state.loadingList && this.#loadingListId !== null) {
        this.#loadSeq++;
        this.#loadAbort?.abort();
        this.#loadAbort = null;
        this.#loadingListId = null;
        this.#core.update({ loadingList: false });
      }
      return;
    }
    if (this.#core.state.loadingList && this.#loadingListId === id) return;
    const flushed = await this.#flushBeforeSwitch();
    if (!flushed) {
      this.#core.update({
        loadError: "Liste konnte nicht gespeichert werden – Wechsel abgebrochen.",
      });
      return;
    }
    if (this.#core.state.activeListId === id) return;
    const seq = ++this.#loadSeq;
    this.#loadAbort?.abort();
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    this.#loadAbort = controller;
    this.#loadingListId = id;
    const wasIdsMode = this.#core.state.sidebar.idsMode;
    const sidebar = wasIdsMode
      ? { ...this.#core.state.sidebar, idsMode: false, ids: null }
      : this.#core.state.sidebar;
    this.#core.update({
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
      const outcome = await this.#core.api.getList(id, controller?.signal);
      if (seq !== this.#loadSeq) return;
      this.#loadingListId = null;
      if (outcome.status === "ok") {
        this.hydrateEditor(outcome.state);
        if (wasIdsMode) void this.#deps.refreshSidebar({ showLoading: false });
        this.#core.syncUrl("push");
      } else if (outcome.status === "not_found") {
        this.replaceWithNewEditor(false, {
          loadError: "Liste nicht gefunden.",
          sidebar: { ...this.#core.state.sidebar, loading: !this.#core.state.sidebar.idsMode },
        });
        this.#core.syncUrl("replace");
        void this.#deps.refreshSidebar({ showLoading: false });
      } else {
        this.#core.update({
          loadingList: false,
          loadError: "Liste konnte nicht geladen werden.",
          failedLoadId: id,
        });
      }
    } catch {
      if (seq !== this.#loadSeq) return;
      this.#loadingListId = null;
      this.#core.update({
        loadingList: false,
        loadError: "Liste konnte nicht geladen werden.",
        failedLoadId: id,
      });
    }
  }

  retryLoad(): void {
    const id = this.#core.state.failedLoadId;
    if (id !== null) void this.selectList(id);
  }

  async newList(): Promise<void> {
    if (this.#core.state.activeListId === null && !this.#core.state.loadingList) return;
    const flushed = await this.#flushBeforeSwitch();
    if (!flushed) {
      this.#core.update({
        loadError: "Liste konnte nicht gespeichert werden – Wechsel abgebrochen.",
      });
      return;
    }
    if (this.#core.state.activeListId === null && !this.#core.state.loadingList) return;
    this.#loadSeq++;
    this.#loadAbort?.abort();
    this.#loadAbort = null;
    this.replaceWithNewEditor(true);
    this.#core.syncUrl("push");
    this.#core.announce("Neue Liste");
  }

  async handlePopState(): Promise<void> {
    if (typeof window === "undefined") return;
    const urlState = parseListsSearchParams(new URLSearchParams(window.location.search));
    const activeBefore = this.#core.state.activeListId;
    const switchingAway = urlState.load !== activeBefore;
    this.clearAutosave();
    if (activeBefore !== null && switchingAway && isListsDirty(this.#core.state)) {
      const flushed = await this.flushNow();
      if (!flushed && isListsDirty(this.#core.state)) {
        this.#core.syncUrl("replace");
        return;
      }
    }
    this.#saveGeneration++;
    this.#inFlight = null;
    const seq = ++this.#loadSeq;
    this.#loadAbort?.abort();
    this.#loadAbort = null;
    this.#loadingListId = null;

    const previous = this.#core.state.sidebar;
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
    this.#core.update({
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
      await this.#deps.refreshSidebar({ showLoading: false });
      if (seq !== this.#loadSeq) return;
    }

    const entries = this.#core.state.sidebar.entries;
    let targetId = urlState.load;
    if (
      targetId === null &&
      !urlState.isNew &&
      shouldDefaultOpenList(urlState, entries.length > 0)
    ) {
      targetId = entries[0]!.id;
    }

    const undoId = urlState.undo;
    let pendingUndo = this.#core.state.pendingUndo;
    if (undoId === null) {
      pendingUndo = null;
    } else if (pendingUndo?.id !== undoId) {
      pendingUndo = this.#deps.getUndoEntry(undoId) ?? { id: undoId, title: "", description: "" };
    }
    if ((pendingUndo?.id ?? null) !== (this.#core.state.pendingUndo?.id ?? null)) {
      this.#deps.clearUndoTimer();
      this.#core.update({ pendingUndo });
      if (pendingUndo) this.#deps.scheduleUndoExpiry();
    }

    if (targetId === null) {
      if (this.#core.state.activeListId !== null) this.replaceWithNewEditor(true);
      return;
    }
    if (this.#core.state.activeListId === targetId) return;
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    this.#loadAbort = controller;
    this.#loadingListId = targetId;
    this.#core.update({ loadingList: true, loadError: "", failedLoadId: null });
    try {
      const outcome = await this.#core.api.getList(targetId, controller?.signal);
      if (seq !== this.#loadSeq) return;
      this.#loadingListId = null;
      if (outcome.status === "ok") {
        this.hydrateEditor(outcome.state);
      } else if (outcome.status === "not_found") {
        this.replaceWithNewEditor(false, { loadError: "Liste nicht gefunden." });
        void this.#deps.refreshSidebar({ showLoading: false });
      } else {
        this.#core.update({
          loadingList: false,
          loadError: "Liste konnte nicht geladen werden.",
          failedLoadId: targetId,
        });
      }
    } catch {
      if (seq !== this.#loadSeq) return;
      this.#loadingListId = null;
      this.#core.update({
        loadingList: false,
        loadError: "Liste konnte nicht geladen werden.",
        failedLoadId: targetId,
      });
    }
  }
}
