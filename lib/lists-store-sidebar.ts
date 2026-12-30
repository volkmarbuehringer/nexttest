import type { RestoreOutcome, PatchOutcome } from "@/lib/lists-api";
import type { ListsSidebarState, PendingListUndo } from "@/lib/lists-client-types";
import { listLabel, type SidebarSort } from "@/lib/list-types";
import { isListsDirty } from "@/lib/lists-store-types";
import type { ListsStoreCore } from "@/lib/lists-store-core";
import type { DocumentSession } from "@/lib/lists-store-document";
import {
  applySummaryToSidebar,
  summaryFromState,
  syncSidebarEntryLive,
  type ListsSnapshot,
} from "@/lib/lists-store-types";
import {
  listsPageLimit,
  LISTS_SIDEBAR_UNDO_WINDOW_MS,
  normalizeListsFilter,
  type ListsSize,
} from "@/lib/lists-url";

export class SidebarSession {
  readonly #core: ListsStoreCore;
  readonly #document: DocumentSession;
  #sidebarSeq = 0;
  #sidebarAbort: AbortController | null = null;
  #undoTimer: ReturnType<typeof setTimeout> | null = null;
  readonly #deletingIds = new Set<number>();
  readonly #undoCache = new Map<number, PendingListUndo>();

  constructor(core: ListsStoreCore, document: DocumentSession) {
    this.#core = core;
    this.#document = document;
  }

  getUndoEntry(id: number): PendingListUndo | undefined {
    return this.#undoCache.get(id);
  }

  cancelPendingWork(): void {
    this.clearUndoTimer();
    this.cancelRefresh();
  }

  cancelRefresh(): void {
    this.#sidebarSeq++;
    this.#sidebarAbort?.abort();
    this.#sidebarAbort = null;
  }

  async refreshSidebar(options: { showLoading?: boolean } = {}): Promise<void> {
    const seq = ++this.#sidebarSeq;
    this.#sidebarAbort?.abort();
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    this.#sidebarAbort = controller;
    if (options.showLoading !== false) {
      this.#core.update({ sidebar: { ...this.#core.state.sidebar, loading: true, error: "" } });
    }
    const sidebar = this.#core.state.sidebar;
    try {
      if (sidebar.idsMode && sidebar.ids) {
        const results = await Promise.all(
          sidebar.ids.map((id) => this.#core.api.getList(id, controller?.signal)),
        );
        if (seq !== this.#sidebarSeq) return;
        const entries = results.flatMap((result) =>
          result.status === "ok" ? [summaryFromState(result.state)] : [],
        );
        this.#core.update({
          sidebar: syncSidebarEntryLive(
            {
              ...this.#core.state.sidebar,
              entries,
              offset: 0,
              limit: listsPageLimit(sidebar.size),
              hasMore: false,
              total: entries.length,
              loading: false,
              error: "",
            },
            this.#core.state,
          ),
        });
        return;
      }
      const limit = listsPageLimit(sidebar.size);
      const outcome = await this.#core.api.getSummaries(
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
        this.#core.update({
          sidebar: { ...this.#core.state.sidebar, loading: false, error: "Listen konnten nicht geladen werden." },
        });
        return;
      }
      if (outcome.data.length === 0 && sidebar.offset > 0) {
        const lastOffset =
          outcome.total > 0 ? Math.floor((outcome.total - 1) / limit) * limit : 0;
        if (lastOffset !== sidebar.offset) {
          this.#core.update({ sidebar: { ...this.#core.state.sidebar, offset: lastOffset } });
          this.#core.syncUrl("replace");
          await this.refreshSidebar({ showLoading: false });
          return;
        }
      }
      this.#core.update({
        sidebar: syncSidebarEntryLive(
          {
            ...this.#core.state.sidebar,
            entries: outcome.data,
            offset: outcome.offset,
            limit,
            hasMore: outcome.hasMore,
            total: outcome.total,
            loading: false,
            error: "",
          },
          this.#core.state,
        ),
      });
    } catch {
      if (seq !== this.#sidebarSeq) return;
      this.#core.update({
        sidebar: { ...this.#core.state.sidebar, loading: false, error: "Listen konnten nicht geladen werden." },
      });
    }
  }

  applySidebarQuery(patch: { filter?: string; sort?: SidebarSort; size?: ListsSize }): void {
    const current = this.#core.state.sidebar;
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
    this.#core.update({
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
    this.#core.syncUrl("replace");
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
    const current = this.#core.state.sidebar;
    if (current.idsMode) return;
    const normalized = Number.isSafeInteger(offset) && offset > 0 ? offset : 0;
    if (normalized === current.offset) return;
    this.#core.update({
      sidebar: { ...current, offset: normalized, loading: true, error: "" },
      renameListId: null,
      renameValue: "",
    });
    this.#core.syncUrl("push");
    void this.refreshSidebar({ showLoading: false });
  }

  // ── delete / restore undo notice ─────────────────────────────────────────


  async deleteList(id: number): Promise<boolean> {
    if (this.#deletingIds.has(id)) return false;
    const entry = this.#core.state.sidebar.entries.find((item) => item.id === id);
    if (!entry) return false;
    this.#deletingIds.add(id);
    const wasActive = this.#core.state.activeListId === id;
    if (wasActive) {
      this.#document.clearAutosave();
      this.#document.flushKeepalive();
    }
    try {
      const outcome = await this.#core.api.deleteList(id);
      const isActiveNow = this.#core.state.activeListId === id;
      if (outcome.status === "ok") {
        const undo: PendingListUndo = {
          id: outcome.deleted.id,
          title: outcome.deleted.title,
          description: outcome.deleted.description,
        };
        this.#undoCache.set(undo.id, undo);
        const currentSidebar = this.#core.state.sidebar;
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
          announcementSeq: this.#core.state.announcementSeq + 1,
        };
        if (isActiveNow) {
          this.#document.resetAfterDeletedActiveList({
            sidebar: nextSidebar,
            pendingUndo: undo,
            restoringUndo: false,
            undoKey: this.#core.state.undoKey + 1,
            ...announcePatch,
          });
        } else {
          this.#core.update({
            sidebar: nextSidebar,
            pendingUndo: undo,
            restoringUndo: false,
            undoKey: this.#core.state.undoKey + 1,
            ...announcePatch,
          });
        }
        this.#core.syncUrl("replace");
        this.scheduleUndoExpiry();
        void this.refreshSidebar({ showLoading: false });
        return true;
      }
      if (outcome.status === "not_found") {
        const currentSidebar = this.#core.state.sidebar;
        const entries = currentSidebar.entries.filter((item) => item.id !== id);
        const ids =
          currentSidebar.idsMode && currentSidebar.ids
            ? currentSidebar.ids.filter((value) => value !== id)
            : currentSidebar.ids;
        const idsMode = currentSidebar.idsMode && ids !== null && ids.length > 0;
        if (isActiveNow) {
          this.#core.update({
            ...this.#document.newEditorFields(false),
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
          this.#core.syncUrl("replace");
        } else {
          this.#core.update({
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
      this.#core.update({
        sidebar: {
          ...this.#core.state.sidebar,
          error: outcome.network
            ? "Löschen fehlgeschlagen (Netzwerkfehler)."
            : "Löschen fehlgeschlagen.",
        },
      });
      return false;
    } catch {
      this.#core.update({
        sidebar: { ...this.#core.state.sidebar, error: "Löschen fehlgeschlagen (Netzwerkfehler)." },
      });
      return false;
    } finally {
      this.#deletingIds.delete(id);
    }
  }

  clearUndoTimer(): void {
    if (this.#undoTimer !== null) {
      clearTimeout(this.#undoTimer);
      this.#undoTimer = null;
    }
  }

  scheduleUndoExpiry(): void {
    this.clearUndoTimer();
    if (this.#core.state.pendingUndo === null) return;
    this.#undoTimer = setTimeout(() => {
      this.#undoTimer = null;
      this.dismissUndo();
    }, LISTS_SIDEBAR_UNDO_WINDOW_MS);
  }

  pauseUndo(): void {
    if (this.#core.state.pendingUndo !== null) this.clearUndoTimer();
  }

  resumeUndo(): void {
    if (this.#core.state.pendingUndo === null) return;
    this.clearUndoTimer();
    this.#core.update({ undoKey: this.#core.state.undoKey + 1 });
    this.scheduleUndoExpiry();
  }

  dismissUndo(): void {
    if (this.#core.state.pendingUndo === null) return;
    this.clearUndoTimer();
    this.#core.update({ pendingUndo: null, restoringUndo: false });
    this.#core.syncUrl("replace");
  }

  async restoreList(id: number): Promise<boolean> {
    if (this.#core.state.restoringUndo) return false;
    this.#core.update({ restoringUndo: true });
    let outcome: RestoreOutcome;
    try {
      outcome = await this.#core.api.restoreList(id);
    } catch {
      outcome = { status: "error", network: true };
    }
    if (outcome.status === "ok") {
      this.clearUndoTimer();
      const wasPending = this.#core.state.pendingUndo?.id === id;
      this.#core.update({
        ...(wasPending ? { pendingUndo: null } : {}),
        restoringUndo: false,
        sidebar: {
          ...this.#core.state.sidebar,
          loading: !this.#core.state.sidebar.idsMode,
          error: "",
        },
        focusListId: id,
        announcement: "Liste wiederhergestellt",
        announcementSeq: this.#core.state.announcementSeq + 1,
      });
      this.#core.syncUrl("replace");
      void this.refreshSidebar({ showLoading: false });
      return true;
    }
    if (outcome.status === "not_found") {
      this.clearUndoTimer();
      const wasPending = this.#core.state.pendingUndo?.id === id;
      this.#core.update({
        ...(wasPending ? { pendingUndo: null } : {}),
        restoringUndo: false,
        sidebar: {
          ...this.#core.state.sidebar,
          loading: !this.#core.state.sidebar.idsMode,
          error: "Liste nicht gefunden.",
        },
      });
      this.#core.syncUrl("replace");
      void this.refreshSidebar({ showLoading: false });
      return false;
    }
    this.#core.update({
      restoringUndo: false,
      sidebar: {
        ...this.#core.state.sidebar,
        error: outcome.network
          ? "Wiederherstellen fehlgeschlagen (Netzwerkfehler)."
          : "Wiederherstellen fehlgeschlagen.",
      },
    });
    return false;
  }

  // ── inline rename ────────────────────────────────────────────────────────


  startRename(id: number): void {
    const entry = this.#core.state.sidebar.entries.find((item) => item.id === id);
    if (!entry) return;
    const label = listLabel(entry.title, entry.description);
    this.#core.update({ renameListId: id, renameValue: label });
  }

  setRenameValue(value: string): void {
    if (this.#core.state.renameListId === null) return;
    if (value === this.#core.state.renameValue) return;
    this.#core.update({ renameValue: value });
  }

  cancelRename(): void {
    if (this.#core.state.renameListId === null) return;
    this.#core.update({ renameListId: null, renameValue: "" });
  }

  async commitRename(): Promise<void> {
    const id = this.#core.state.renameListId;
    if (id === null) return;
    const value = this.#core.state.renameValue.trim();
    const entry = this.#core.state.sidebar.entries.find((item) => item.id === id);
    const currentLabel = entry ? listLabel(entry.title, entry.description) : "";
    this.#core.update({ renameListId: null, renameValue: "" });
    if (!entry || !value || value === currentLabel) return;
    let outcome: PatchOutcome;
    try {
      outcome = await this.#core.api.patchList(id, { title: value }, entry.updated_at);
    } catch {
      outcome = { status: "error", network: true };
    }
    if (outcome.status === "ok") {
      const state = outcome.state;
      const sidebar = applySummaryToSidebar(this.#core.state.sidebar, summaryFromState(state));
      if (this.#core.state.activeListId === id) {
        const next: ListsSnapshot = {
          ...this.#core.state,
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
        next.clock = this.#core.now();
        this.#core.replaceState(next);
        if (dirty && this.#core.state.conflict === null) this.#document.scheduleAutosave();
        else if (!dirty) this.#document.clearAutosave();
      } else {
        this.#core.update({ sidebar });
      }
      return;
    }
    if (outcome.status === "conflict") {
      const sidebar = applySummaryToSidebar(
        this.#core.state.sidebar,
        summaryFromState(outcome.state),
      );
      this.#core.update({
        sidebar: {
          ...sidebar,
          error: "Umbenennen fehlgeschlagen: Die Liste wurde inzwischen geändert.",
        },
      });
      return;
    }
    if (outcome.status === "not_found") {
      this.#core.update({ sidebar: { ...this.#core.state.sidebar, error: "Liste nicht gefunden." } });
      void this.refreshSidebar({ showLoading: false });
      return;
    }
    this.#core.update({
      sidebar: {
        ...this.#core.state.sidebar,
        error: outcome.network
          ? "Umbenennen fehlgeschlagen (Netzwerkfehler)."
          : "Umbenennen fehlgeschlagen.",
      },
    });
  }

  clearFocusRequest(): void {
    if (this.#core.state.focusListId !== null) this.#core.update({ focusListId: null });
  }
}
