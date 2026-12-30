import type {
  CopyItemsOutcome,
  CopyListOutcome,
  InsertListOutcome,
  ListTarget,
  MergeOutcome,
  MoveItemOutcome,
  MoveItemsOutcome,
  SearchTargetsOutcome,
} from "@/lib/lists-api";
import {
  listLabel,
  UNTITLED_LIST_LABEL,
  type ListState,
  type ListSummary,
} from "@/lib/list-types";
import { cloneItems, findNestedItemLabel, itemsFingerprint } from "@/lib/lists-state";
import type { ListsStoreCore } from "@/lib/lists-store-core";
import type { DocumentSession } from "@/lib/lists-store-document";
import type { SidebarSession } from "@/lib/lists-store-sidebar";
import {
  applySummaryToSidebar,
  emptyPickerFields,
  summaryFromState,
  syncSidebarEntryLive,
  type ListsSnapshot,
  type TargetPickerPurpose,
} from "@/lib/lists-store-types";

export class TransferSession {
  readonly #core: ListsStoreCore;
  readonly #document: DocumentSession;
  readonly #sidebar: SidebarSession;
  #pickerDebounce: ReturnType<typeof setTimeout> | null = null;
  #pickerSeq = 0;
  #pickerAbort: AbortController | null = null;
  #noticeTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(core: ListsStoreCore, document: DocumentSession, sidebar: SidebarSession) {
    this.#core = core;
    this.#document = document;
    this.#sidebar = sidebar;
  }

  cancelPendingWork(): void {
    this.clearPickerSearch();
    this.clearNoticeTimer();
  }

  clearPickerSearch(): void {
    if (this.#pickerDebounce !== null) {
      clearTimeout(this.#pickerDebounce);
      this.#pickerDebounce = null;
    }
    this.#pickerSeq++;
    this.#pickerAbort?.abort();
    this.#pickerAbort = null;
  }

  clearNoticeTimer(): void {
    if (this.#noticeTimer !== null) {
      clearTimeout(this.#noticeTimer);
      this.#noticeTimer = null;
    }
  }

  #pickerResetPatch(): Partial<ListsSnapshot> {
    this.clearPickerSearch();
    return emptyPickerFields();
  }

  #sidebarLabel(entry: ListSummary): string {
    return listLabel(entry.title, entry.description);
  }

  requestMergeLists(sourceId: number, targetId: number): void {
    if (sourceId === targetId || this.#core.state.transferBusy) return;
    const sourceEntry = this.#core.state.sidebar.entries.find((entry) => entry.id === sourceId);
    const targetEntry = this.#core.state.sidebar.entries.find((entry) => entry.id === targetId);
    const activeId = this.#core.state.activeListId;
    const activeLabel = listLabel(this.#core.state.title, this.#core.state.description);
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
      sourceId === activeId ? this.#core.state.items.length : (sourceEntry?.count ?? null);
    this.#core.update({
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
    if (sourceId === targetId || this.#core.state.transferBusy) return false;
    const sourceEntry = this.#core.state.sidebar.entries.find((entry) => entry.id === sourceId);
    const targetEntry = this.#core.state.sidebar.entries.find((entry) => entry.id === targetId);
    const activeId = this.#core.state.activeListId;
    const activeLabel = listLabel(this.#core.state.title, this.#core.state.description);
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
      sourceId === activeId ? this.#core.state.items.length : (sourceEntry?.count ?? 0);
    const loadToken = this.#document.getLoadSeq();
    this.#core.update({ transferBusy: true, transferError: "" });
    try {
      if (activeId === sourceId || activeId === targetId) {
        const flushed = await this.#flushForTransfer();
        if (!flushed) return false;
        if (loadToken !== this.#document.getLoadSeq() || this.#core.state.activeListId !== activeId) {
          this.#core.update({ transferError: "Die Liste wurde gewechselt – Aktion abgebrochen" });
          return false;
        }
      }
      const baseTitle = this.#core.state.title;
      const baseDescription = this.#core.state.description;
      const sourcePrecondition =
        sourceId === this.#core.state.activeListId
          ? (this.#core.state.loadedUpdatedAt ?? undefined)
          : sourceEntry?.updated_at;
      let outcome: MergeOutcome;
      try {
        outcome = await this.#core.api.merge(sourceId, targetId, sourcePrecondition);
      } catch {
        outcome = { status: "error", network: true };
      }
      if (loadToken !== this.#document.getLoadSeq()) {
        this.#core.update({ transferError: "Die Liste wurde gewechselt – Aktion abgebrochen" });
        return false;
      }
      if (outcome.status === "ok") {
        if (this.#core.state.activeListId === targetId) {
          this.#applyTransferSourceState(
            outcome.target,
            baseTitle,
            baseDescription,
            null,
            null,
          );
        } else {
          const sidebar = applySummaryToSidebar(
            this.#core.state.sidebar,
            summaryFromState(outcome.target),
          );
          this.#core.update({ sidebar, transferBusy: false, transferError: "" });
        }
        this.#setTransferNotice(`Alle Einträge in „${resolvedTargetName}“ kopiert`);
        void this.#sidebar.refreshSidebar({ showLoading: false });
        return true;
      }
      if (outcome.status === "conflict") {
        const server = outcome.state;
        if (server.id === this.#core.state.activeListId) {
          this.#core.update({
            conflict: server,
            saveStatus: "error",
            transferBusy: false,
          });
        } else {
          const sidebar = applySummaryToSidebar(
            this.#core.state.sidebar,
            summaryFromState(server),
          );
          this.#core.update({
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
      this.#core.update({ transferBusy: false, transferError: message });
      return false;
    } finally {
      if (this.#core.state.transferBusy) this.#core.update({ transferBusy: false });
    }
  }

  // ── nested list snapshots ────────────────────────────────────────────────


  openTargetPicker(purpose: TargetPickerPurpose, itemIds: string[] = []): void {
    if (this.#core.state.activeListId === null) {
      this.#core.update({ transferError: "Bitte zuerst eine Liste öffnen" });
      return;
    }
    if (purpose !== "insert" && itemIds.length === 0) {
      this.#core.update({ transferError: "Keine Elemente ausgewählt" });
      return;
    }
    this.clearPickerSearch();
    this.#core.update({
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
    if (this.#core.state.picker === null) return;
    this.#core.update({ pickerQuery: value });
    if (this.#pickerDebounce !== null) clearTimeout(this.#pickerDebounce);
    this.#pickerDebounce = setTimeout(() => {
      this.#pickerDebounce = null;
      if (this.#core.state.picker === null) return;
      void this.#runTargetSearch(this.#core.state.pickerQuery);
    }, 250);
  }

  retryTargetSearch(): void {
    if (this.#core.state.picker === null) return;
    if (this.#pickerDebounce !== null) {
      clearTimeout(this.#pickerDebounce);
      this.#pickerDebounce = null;
    }
    void this.#runTargetSearch(this.#core.state.pickerQuery);
  }

  async #runTargetSearch(query: string): Promise<void> {
    if (this.#core.state.picker === null) return;
    const seq = ++this.#pickerSeq;
    this.#pickerAbort?.abort();
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    this.#pickerAbort = controller;
    this.#core.update({ pickerLoading: true, pickerError: "" });
    let outcome: SearchTargetsOutcome;
    try {
      outcome = await this.#core.api.searchTargets(query, controller?.signal);
    } catch {
      outcome = { status: "error", network: true };
    }
    if (seq !== this.#pickerSeq) return;
    if (this.#pickerAbort === controller) this.#pickerAbort = null;
    if (this.#core.state.picker === null) return;
    if (outcome.status === "ok") {
      const loadedId = this.#core.state.activeListId;
      this.#core.update({
        pickerResults: outcome.targets.filter((target) => target.id !== loadedId),
        pickerHasMore: outcome.hasMore,
        pickerLoading: false,
        pickerError: "",
      });
    } else {
      this.#core.update({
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
    if (this.#core.state.picker === null) return;
    this.#core.update({ ...this.#pickerResetPatch() });
  }

  selectTarget(target: ListTarget): void {
    const picker = this.#core.state.picker;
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
    if (this.#core.state.transferError === "") return;
    this.#core.update({ transferError: "" });
  }

  dismissTransferNotice(): void {
    if (this.#core.state.transferNotice === "") return;
    this.clearNoticeTimer();
    this.#core.update({ transferNotice: "" });
  }

  #setTransferNotice(message: string): void {
    this.clearNoticeTimer();
    this.#core.update({
      transferNotice: message,
      announcement: message,
      announcementSeq: this.#core.state.announcementSeq + 1,
    });
    this.#noticeTimer = setTimeout(() => {
      this.#noticeTimer = null;
      if (this.#core.state.transferNotice === message) this.#core.update({ transferNotice: "" });
    }, 5000);
  }

  async #flushForTransfer(): Promise<boolean> {
    const flushed = await this.#document.flushNow();
    if (!flushed) {
      this.#core.update({
        transferError:
          this.#core.state.conflict !== null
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
      this.#core.state.title !== baseTitle || this.#core.state.description !== baseDescription;
    let sidebar = applySummaryToSidebar(this.#core.state.sidebar, summaryFromState(state));
    if (targetState !== null) {
      sidebar = applySummaryToSidebar(sidebar, summaryFromState(targetState));
    }
    const selectedItemIds =
      selection === null ? this.#core.state.selectedItemIds : selection;
    const editDraft =
      this.#core.state.editDraft !== null &&
      items.some((item) => item.id === this.#core.state.editDraft!.id)
        ? this.#core.state.editDraft
        : null;
    const editingNestedId =
      this.#core.state.editingNestedId !== null &&
      findNestedItemLabel(items, this.#core.state.editingNestedId) !== null
        ? this.#core.state.editingNestedId
        : null;
    const nestedEditText = editingNestedId === null ? "" : this.#core.state.nestedEditText;
    if (drifted) {
      this.#document.applyEditorChange(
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
        ...this.#core.state,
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
      this.#core.replaceState({ ...next, clock: this.#core.now() });
    }
  }

  async insertListToTarget(target: ListTarget): Promise<boolean> {
    const hostId = this.#core.state.activeListId;
    if (hostId === null || this.#core.state.transferBusy) return false;
    if (target.count === 0) {
      this.#core.update({ transferError: "Die Quellliste ist leer" });
      return false;
    }
    const loadToken = this.#document.getLoadSeq();
    this.#core.update({ transferBusy: true, transferError: "" });
    try {
      const flushed = await this.#flushForTransfer();
      if (!flushed) return false;
      if (loadToken !== this.#document.getLoadSeq() || this.#core.state.activeListId !== hostId) {
        this.#core.update({ transferError: "Die Liste wurde gewechselt – Aktion abgebrochen" });
        return false;
      }
      const baseTitle = this.#core.state.title;
      const baseDescription = this.#core.state.description;
      const ifMatch = this.#core.state.loadedUpdatedAt ?? undefined;
      let outcome: InsertListOutcome;
      try {
        outcome = await this.#core.api.insertList(hostId, target.id, ifMatch);
      } catch {
        outcome = { status: "error", network: true };
      }
      if (loadToken !== this.#document.getLoadSeq() || this.#core.state.activeListId !== hostId) {
        this.#core.update({ transferError: "Die Liste wurde gewechselt – Aktion abgebrochen" });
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
        this.#core.update({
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
      this.#core.update({ transferBusy: false, transferError: message });
      return false;
    } finally {
      if (this.#core.state.transferBusy) this.#core.update({ transferBusy: false });
    }
  }

  async copyItemsToTarget(target: ListTarget, itemIds: string[]): Promise<boolean> {
    const sourceId = this.#core.state.activeListId;
    if (sourceId === null || this.#core.state.transferBusy || itemIds.length === 0) return false;
    const loadToken = this.#document.getLoadSeq();
    this.#core.update({ transferBusy: true, transferError: "" });
    try {
      const flushed = await this.#flushForTransfer();
      if (!flushed) return false;
      if (loadToken !== this.#document.getLoadSeq() || this.#core.state.activeListId !== sourceId) {
        this.#core.update({ transferError: "Die Liste wurde gewechselt – Aktion abgebrochen" });
        return false;
      }
      const ifMatch = this.#core.state.loadedUpdatedAt ?? undefined;
      let outcome: CopyItemsOutcome;
      try {
        outcome = await this.#core.api.copyItems(sourceId, target.id, itemIds, ifMatch);
      } catch {
        outcome = { status: "error", network: true };
      }
      if (loadToken !== this.#document.getLoadSeq() || this.#core.state.activeListId !== sourceId) {
        this.#core.update({ transferError: "Die Liste wurde gewechselt – Aktion abgebrochen" });
        return false;
      }
      if (outcome.status === "ok") {
        const sidebar = applySummaryToSidebar(
          this.#core.state.sidebar,
          summaryFromState(outcome.target),
        );
        this.#core.update({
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
        this.#core.update({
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
      this.#core.update({ transferBusy: false, transferError: message });
      return false;
    } finally {
      if (this.#core.state.transferBusy) this.#core.update({ transferBusy: false });
    }
  }

  async moveItemsToTarget(target: ListTarget, itemIds: string[]): Promise<boolean> {
    const sourceId = this.#core.state.activeListId;
    if (sourceId === null || this.#core.state.transferBusy || itemIds.length === 0) return false;
    const loadToken = this.#document.getLoadSeq();
    this.#core.update({ transferBusy: true, transferError: "" });
    try {
      const flushed = await this.#flushForTransfer();
      if (!flushed) return false;
      if (loadToken !== this.#document.getLoadSeq() || this.#core.state.activeListId !== sourceId) {
        this.#core.update({ transferError: "Die Liste wurde gewechselt – Aktion abgebrochen" });
        return false;
      }
      const baseTitle = this.#core.state.title;
      const baseDescription = this.#core.state.description;
      const ifMatch = this.#core.state.loadedUpdatedAt ?? undefined;
      let outcome: MoveItemsOutcome;
      try {
        outcome = await this.#core.api.moveItems(sourceId, target.id, itemIds, ifMatch);
      } catch {
        outcome = { status: "error", network: true };
      }
      if (loadToken !== this.#document.getLoadSeq() || this.#core.state.activeListId !== sourceId) {
        this.#core.update({ transferError: "Die Liste wurde gewechselt – Aktion abgebrochen" });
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
        this.#core.update({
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
      this.#core.update({ transferBusy: false, transferError: message });
      return false;
    } finally {
      if (this.#core.state.transferBusy) this.#core.update({ transferBusy: false });
    }
  }

  async moveItemToTarget(itemId: string, target: ListTarget): Promise<boolean> {
    const sourceId = this.#core.state.activeListId;
    if (sourceId === null || this.#core.state.transferBusy) return false;
    const loadToken = this.#document.getLoadSeq();
    this.#core.update({ transferBusy: true, transferError: "" });
    try {
      const flushed = await this.#flushForTransfer();
      if (!flushed) return false;
      if (loadToken !== this.#document.getLoadSeq() || this.#core.state.activeListId !== sourceId) {
        this.#core.update({ transferError: "Die Liste wurde gewechselt – Aktion abgebrochen" });
        return false;
      }
      const baseTitle = this.#core.state.title;
      const baseDescription = this.#core.state.description;
      const ifMatch = this.#core.state.loadedUpdatedAt ?? undefined;
      let outcome: MoveItemOutcome;
      try {
        outcome = await this.#core.api.moveItem(sourceId, target.id, itemId, ifMatch);
      } catch {
        outcome = { status: "error", network: true };
      }
      if (loadToken !== this.#document.getLoadSeq() || this.#core.state.activeListId !== sourceId) {
        this.#core.update({ transferError: "Die Liste wurde gewechselt – Aktion abgebrochen" });
        return false;
      }
      if (outcome.status === "ok") {
        const selection = new Set(this.#core.state.selectedItemIds);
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
        this.#core.update({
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
      this.#core.update({ transferBusy: false, transferError: message });
      return false;
    } finally {
      if (this.#core.state.transferBusy) this.#core.update({ transferBusy: false });
    }
  }

  requestCopyOpenListInto(targetId: number, targetName?: string): void {
    const sourceId = this.#core.state.activeListId;
    if (sourceId === null) {
      this.#core.update({ transferError: "Bitte zuerst eine Liste öffnen" });
      return;
    }
    if (this.#core.state.transferBusy) return;
    if (targetId === sourceId) return;
    if (this.#core.state.items.length === 0) {
      this.#core.update({ transferError: "Die geöffnete Liste ist leer" });
      return;
    }
    const entry = this.#core.state.sidebar.entries.find((item) => item.id === targetId);
    const label =
      targetName ??
      (entry ? listLabel(entry.title, entry.description) : `Liste #${targetId}`);
    const sourceName = listLabel(this.#core.state.title, this.#core.state.description);
    const count = this.#core.state.items.length;
    this.#core.update({
      confirmDialog: {
        title: "Elemente kopieren bestätigen",
        message: `Alle ${count} Einträge von "${sourceName}" in "${label}" kopieren?`,
        confirmLabel: "Kopieren",
        action: { kind: "copyInto", targetId, targetName: label },
      },
    });
  }

  async copyOpenListInto(targetId: number, targetName: string): Promise<boolean> {
    const sourceId = this.#core.state.activeListId;
    if (sourceId === null || sourceId === targetId || this.#core.state.transferBusy) return false;
    if (this.#core.state.items.length === 0) {
      this.#core.update({ transferError: "Die geöffnete Liste ist leer" });
      return false;
    }
    const loadToken = this.#document.getLoadSeq();
    this.#core.update({ transferBusy: true, transferError: "" });
    try {
      const flushed = await this.#flushForTransfer();
      if (!flushed) return false;
      if (loadToken !== this.#document.getLoadSeq() || this.#core.state.activeListId !== sourceId) {
        this.#core.update({ transferError: "Die Liste wurde gewechselt – Aktion abgebrochen" });
        return false;
      }
      const ifMatch = this.#core.state.loadedUpdatedAt ?? undefined;
      let outcome: MergeOutcome;
      try {
        outcome = await this.#core.api.merge(sourceId, targetId, ifMatch);
      } catch {
        outcome = { status: "error", network: true };
      }
      if (loadToken !== this.#document.getLoadSeq() || this.#core.state.activeListId !== sourceId) {
        this.#core.update({ transferError: "Die Liste wurde gewechselt – Aktion abgebrochen" });
        return false;
      }
      if (outcome.status === "ok") {
        const sidebar = applySummaryToSidebar(
          this.#core.state.sidebar,
          summaryFromState(outcome.target),
        );
        this.#core.update({ sidebar, transferBusy: false, transferError: "" });
        this.#setTransferNotice(`Alle Einträge in „${targetName}“ kopiert`);
        void this.#sidebar.refreshSidebar({ showLoading: false });
        return true;
      }
      if (outcome.status === "conflict") {
        this.#core.update({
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
      this.#core.update({ transferBusy: false, transferError: message });
      return false;
    } finally {
      if (this.#core.state.transferBusy) this.#core.update({ transferBusy: false });
    }
  }

  async duplicateList(id: number): Promise<boolean> {
    if (this.#core.state.transferBusy) return false;
    const loadToken = this.#document.getLoadSeq();
    this.#core.update({
      transferBusy: true,
      transferError: "",
      sidebar: { ...this.#core.state.sidebar, error: "" },
    });
    try {
      if (id === this.#core.state.activeListId) {
        const flushed = await this.#flushForTransfer();
        if (!flushed) return false;
        if (loadToken !== this.#document.getLoadSeq()) return false;
      }
      let outcome: CopyListOutcome;
      try {
        outcome = await this.#core.api.copyList(id);
      } catch {
        outcome = { status: "error", network: true };
      }
      if (outcome.status === "ok") {
        if (loadToken !== this.#document.getLoadSeq()) {
          this.#core.update({ transferBusy: false });
          void this.#sidebar.refreshSidebar({ showLoading: false });
          return true;
        }
        const state = outcome.state;
        const summary = summaryFromState(state);
        let sidebar = applySummaryToSidebar(this.#core.state.sidebar, summary);
        if (!sidebar.entries.some((entry) => entry.id === summary.id)) {
          sidebar = {
            ...sidebar,
            entries: [summary, ...sidebar.entries],
            total: sidebar.total + 1,
          };
        }
        this.#core.update({ sidebar, transferBusy: false, transferError: "" });
        this.#document.hydrateEditor(state);
        this.#core.syncUrl("push");
        this.#core.announce("Liste dupliziert");
        void this.#sidebar.refreshSidebar({ showLoading: false });
        return true;
      }
      if (outcome.status === "not_found") {
        this.#core.update({
          transferBusy: false,
          sidebar: { ...this.#core.state.sidebar, error: "Liste nicht gefunden." },
        });
        return false;
      }
      this.#core.update({
        transferBusy: false,
        sidebar: {
          ...this.#core.state.sidebar,
          error: outcome.network
            ? "Duplizieren fehlgeschlagen (Netzwerkfehler)."
            : "Duplizieren fehlgeschlagen.",
        },
      });
      return false;
    } finally {
      if (this.#core.state.transferBusy) this.#core.update({ transferBusy: false });
    }
  }

  // ── list navigation ──────────────────────────────────────────────────────

}
