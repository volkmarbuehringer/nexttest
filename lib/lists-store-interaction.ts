import type { ListsStoreCore } from "@/lib/lists-store-core";
import type { DocumentSession } from "@/lib/lists-store-document";
import type { TransferSession } from "@/lib/lists-store-transfer";
import { moveItemInArray } from "@/lib/lists-keyboard";
import {
  buildVisibleItems,
  clearDoneItems,
  cloneItems,
  isNestedListItem,
  removeItemsByIds,
  setDoneByIds,
  shuffleItems,
  sortModeLabel,
  statusFilterLabel,
  toggleAllVisible,
  toggleSelected,
  type SortMode,
  type StatusFilter,
} from "@/lib/lists-state";
import type { ListItem } from "@/lib/list-types";
import type { ListsViewState } from "@/lib/lists-store-types";

export class InteractionSession {
  readonly #core: ListsStoreCore;
  readonly #document: DocumentSession;
  readonly #transfer: TransferSession;

  constructor(core: ListsStoreCore, document: DocumentSession, transfer: TransferSession) {
    this.#core = core;
    this.#document = document;
    this.#transfer = transfer;
  }

  #reorderLocked(): boolean {
    const view = this.#core.state.view;
    return (
      view.query.trim() !== "" ||
      view.status !== "all" ||
      view.hideDone ||
      view.sort !== "manual" ||
      view.reverse ||
      view.shuffleOrder !== null
    );
  }


  toggleSelectItem(id: string): void {
    if (!this.#core.state.items.some((item) => item.id === id)) return;
    this.#core.update({ selectedItemIds: toggleSelected(this.#core.state.selectedItemIds, id) });
  }

  clearSelection(): void {
    if (this.#core.state.selectedItemIds.size === 0) return;
    this.#core.update({ selectedItemIds: new Set() });
  }

  #visibleItemsForView(): ListItem[] {
    return buildVisibleItems(this.#core.state.items, this.#core.state.view, this.#core.now());
  }

  toggleSelectAllVisible(): void {
    this.#core.update({
      selectedItemIds: toggleAllVisible(
        this.#core.state.selectedItemIds,
        this.#visibleItemsForView().map((item) => item.id),
      ),
    });
  }

  // ── view-only controls (never persisted, reset on list load) ─────────────

  #updateView(patch: Partial<ListsViewState>): void {
    const next: ListsViewState = { ...this.#core.state.view, ...patch };
    const current = this.#core.state.view;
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
    this.#core.update({ view: next, openItemMenuId: null });
  }

  setViewQuery(query: string): void {
    this.#updateView({ query });
  }

  applyTagFilter(tag: string): void {
    const value = tag.trim();
    if (!value) return;
    this.#updateView({ query: value });
    this.#core.announce(`Nach Tag „${tag}“ gefiltert`);
  }

  setStatusFilter(status: StatusFilter): void {
    this.#updateView({
      status,
      ...(status === "done" ? { hideDone: false } : {}),
    });
    this.#core.announce(`Status: ${statusFilterLabel(status)}`);
  }

  setHideDone(value: boolean): void {
    this.#updateView({ hideDone: value });
    this.#core.announce(value ? "Erledigte ausgeblendet" : "Erledigte eingeblendet");
  }

  setSortMode(mode: SortMode): void {
    this.#updateView({
      sort: mode,
      shuffleOrder: null,
      ...(mode === "manual" ? { reverse: false } : {}),
    });
    this.#core.announce(
      mode === "manual"
        ? "Manuelle Reihenfolge"
        : `Ansicht: ${sortModeLabel(mode)} (nicht gespeichert)`,
    );
  }

  toggleReverse(): void {
    const reverse = !this.#core.state.view.reverse;
    this.#updateView({ reverse });
    this.#core.announce(
      reverse ? "Ansicht umgekehrt (nicht gespeichert)" : "Ansicht zurückgedreht",
    );
  }

  reshuffle(): void {
    if (this.#core.state.items.length < 2) return;
    const shuffleOrder = shuffleItems(this.#core.state.items).map((item) => item.id);
    this.#updateView({ sort: "manual", shuffleOrder, reverse: false });
    this.#core.announce("Ansicht gemischt (nicht gespeichert)");
  }

  clearViewFilters(): void {
    this.#updateView({ query: "", status: "all", hideDone: false });
    this.#core.announce("Filter zurückgesetzt");
  }

  setDoneSelected(done: boolean): void {
    if (this.#core.state.selectedItemIds.size === 0) return;
    const ids = new Set(
      this.#core.state.items
        .filter((item) => !isNestedListItem(item) && this.#core.state.selectedItemIds.has(item.id))
        .map((item) => item.id),
    );
    if (ids.size === 0) return;
    const items = setDoneByIds(this.#core.state.items, ids, done, this.#core.now());
    this.#document.applyEditorChange(
      { items },
      {
        fast: true,
        undo: { kind: done ? "bulkDone" : "bulkOpen", items: cloneItems(this.#core.state.items) },
        announce: `${ids.size} ${ids.size === 1 ? "Element" : "Elemente"} als ${
          done ? "erledigt" : "offen"
        } markiert`,
      },
    );
  }

  deleteSelected(): void {
    if (this.#core.state.selectedItemIds.size === 0) return;
    const result = removeItemsByIds(this.#core.state.items, this.#core.state.selectedItemIds);
    if (result.removed.length === 0) return;
    this.#document.applyEditorChange(
      { items: result.items, selectedItemIds: new Set() },
      {
        fast: true,
        undo: { kind: "deleteSelected", items: cloneItems(this.#core.state.items) },
        announce:
          result.removed.length === 1
            ? "Ausgewähltes Element gelöscht"
            : `${result.removed.length} ausgewählte Elemente gelöscht`,
      },
    );
  }

  clearDone(): void {
    const result = clearDoneItems(this.#core.state.items);
    if (result.removedIds.length === 0) return;
    const removed = new Set(result.removedIds);
    const selectedItemIds = new Set(
      [...this.#core.state.selectedItemIds].filter((id) => !removed.has(id)),
    );
    this.#document.applyEditorChange(
      { items: result.items, selectedItemIds },
      {
        fast: true,
        undo: { kind: "clearDone", items: cloneItems(this.#core.state.items) },
        announce: "Erledigte Elemente gelöscht",
      },
    );
  }

  requestClearAll(): void {
    const count = this.#core.state.items.length;
    if (count === 0) return;
    this.#core.update({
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
    const count = this.#core.state.items.length;
    if (count === 0) return;
    this.#document.applyEditorChange(
      { items: [], selectedItemIds: new Set() },
      {
        fast: true,
        undo: { kind: "clear", items: cloneItems(this.#core.state.items) },
        announce: count === 1 ? "Eintrag gelöscht" : `Alle ${count} Einträge gelöscht`,
      },
    );
  }

  resolveConfirm(accepted: boolean): void {
    const confirm = this.#core.state.confirmDialog;
    if (!confirm) return;
    this.#core.update({ confirmDialog: null });
    if (!accepted) return;
    if (confirm.action.kind === "clearAll") {
      this.#applyClearAll();
    } else if (confirm.action.kind === "copyInto") {
      void this.#transfer.copyOpenListInto(confirm.action.targetId, confirm.action.targetName);
    } else {
      void this.#transfer.mergeLists(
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
    if (this.#core.state.focusedItemId === id) return;
    this.#core.update({ focusedItemId: id });
  }

  grabItem(id: string): void {
    const index = this.#core.state.items.findIndex((item) => item.id === id);
    if (index === -1 || this.#core.state.grabbedId === id) return;
    this.#core.update({
      grabbedId: id,
      announcement: `Element aufgenommen, Position ${index + 1} von ${this.#core.state.items.length}`,
      announcementSeq: this.#core.state.announcementSeq + 1,
    });
  }

  dropGrabbed(): void {
    const id = this.#core.state.grabbedId;
    if (id === null) return;
    const index = this.#core.state.items.findIndex((item) => item.id === id);
    const position = index === -1 ? 1 : index + 1;
    this.#core.update({
      grabbedId: null,
      announcement: `Abgelegt an Position ${position} von ${this.#core.state.items.length}`,
      announcementSeq: this.#core.state.announcementSeq + 1,
    });
  }

  cancelGrab(): void {
    if (this.#core.state.grabbedId === null) return;
    this.#core.update({
      grabbedId: null,
      announcement: "Verschieben abgebrochen",
      announcementSeq: this.#core.state.announcementSeq + 1,
    });
  }

  moveItem(from: number, to: number, options: { fast?: boolean } = {}): boolean {
    if (this.#reorderLocked()) return false;
    const next = moveItemInArray(this.#core.state.items, from, to);
    if (next === this.#core.state.items) return false;
    this.#document.applyEditorChange({ items: next }, { fast: options.fast !== false });
    return true;
  }

  #visibleReorderLocked(): boolean {
    const view = this.#core.state.view;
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
    const items = this.#core.state.items;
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
    this.#document.applyEditorChange(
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
    if (this.#core.state.openItemMenuId === id) {
      this.#core.update({ openItemMenuId: null });
      return;
    }
    this.#core.update({ openItemMenuId: id });
  }

  closeItemMenu(): void {
    if (this.#core.state.openItemMenuId === null) return;
    this.#core.update({ openItemMenuId: null });
  }

  startItemDrag(itemId: string): void {
    if (!this.#core.state.items.some((item) => item.id === itemId)) return;
    if (this.#core.state.draggedItemId === itemId && this.#core.state.draggedListId === null) return;
    this.#core.update({ draggedItemId: itemId, draggedListId: null });
  }

  endItemDrag(): void {
    if (this.#core.state.draggedItemId === null) return;
    this.#core.update({ draggedItemId: null });
  }

  startListDrag(id: number): void {
    if (this.#core.state.draggedListId === id && this.#core.state.draggedItemId === null) return;
    this.#core.update({ draggedListId: id, draggedItemId: null });
  }

  endListDrag(): void {
    if (this.#core.state.draggedListId === null) return;
    this.#core.update({ draggedListId: null });
  }

  openHelp(): void {
    if (this.#core.state.helpOpen) return;
    this.#core.update({
      helpOpen: true,
      announcement:
        "Tastatur-Hilfe geöffnet: Enter nimmt ein Element auf, Pfeile verschieben es, Enter legt es ab, Strg oder Cmd plus Pfeile verschieben direkt, Escape bricht ab, Strg oder Cmd plus Z macht die letzte Aktion rückgängig, Doppelklick auf den Elementtext bearbeitet es.",
      announcementSeq: this.#core.state.announcementSeq + 1,
    });
  }

  closeHelp(): void {
    if (!this.#core.state.helpOpen) return;
    this.#core.update({
      helpOpen: false,
      announcement: "Tastatur-Hilfe geschlossen",
      announcementSeq: this.#core.state.announcementSeq + 1,
    });
  }

  toggleHelp(): void {
    if (this.#core.state.helpOpen) this.closeHelp();
    else this.openHelp();
  }

}
