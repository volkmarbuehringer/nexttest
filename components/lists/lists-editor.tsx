"use client";

import {
  useEffect,
  useRef,
  useState,
  type DragEvent as ReactDragEvent,
  type FocusEvent as ReactFocusEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { ListsConfirmDialog } from "@/components/lists/lists-confirm-dialog";
import { ListsHelpDialog } from "@/components/lists/lists-help-dialog";
import { ListsItemRow } from "@/components/lists/lists-item-row";
import { ListsTargetPicker } from "@/components/lists/lists-target-picker";
import {
  escapeCssId,
  focusItemTrigger,
} from "@/components/lists/lists-row-menu";
import { useTouchOnlyMenuItem } from "@/components/lists/lists-touch-menu";
import { findTypeaheadTarget, nextFocusIndex } from "@/lib/lists-keyboard";
import { isListsDirty, type ListsSnapshot, type ListsStore } from "@/lib/lists-store";
import { UNTITLED_LIST_LABEL } from "@/lib/list-types";
import {
  buildVisibleItems,
  countItemsByStatus,
  distinctTags,
  filterItems,
  findNestedItemLabel,
  sortModeLabel,
  statusFilterLabel,
  type SortMode,
} from "@/lib/lists-state";

const SECONDARY_BUTTON =
  "inline-flex min-h-10 items-center justify-center rounded-lg border border-border bg-background px-3 text-sm font-medium transition-colors hover:bg-surface-muted disabled:cursor-not-allowed disabled:opacity-50";

const BANNER_BUTTON =
  "inline-flex min-h-9 items-center justify-center rounded-lg border border-border bg-background px-2.5 text-xs font-medium transition-colors hover:bg-surface-muted disabled:cursor-not-allowed disabled:opacity-50";

const BANNER = "mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-border px-3 py-2.5 text-sm";

const MENU_ITEM =
  "flex min-h-10 w-full items-center rounded-md px-2 text-left text-sm transition-colors hover:bg-surface-muted disabled:cursor-not-allowed disabled:opacity-50";

function saveStatusLabel(snapshot: ListsSnapshot): string {
  if (snapshot.activeListId === null && snapshot.saveStatus === "saved") return "Nicht gespeichert";
  switch (snapshot.saveStatus) {
    case "saved":
      return "Gespeichert";
    case "saving":
      return "Speichern…";
    case "dirty":
      return "Ungespeichert";
    default:
      return "Fehler";
  }
}

function saveStatusClass(snapshot: ListsSnapshot): string {
  switch (snapshot.saveStatus) {
    case "saved":
      return "text-muted";
    case "saving":
      return "text-foreground/70";
    case "dirty":
      return "text-warning";
    default:
      return "text-danger";
  }
}

export function ListsEditor({
  store,
  snapshot,
}: {
  store: ListsStore;
  snapshot: ListsSnapshot;
}) {
  const moreRef = useRef<HTMLDetailsElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dropIndex, setDropIndex] = useState<number | null>(null);
  const reverseMenuItemRef = useTouchOnlyMenuItem<HTMLButtonElement>();
  const shuffleMenuItemRef = useTouchOnlyMenuItem<HTMLButtonElement>();
  const helpMenuItemRef = useTouchOnlyMenuItem<HTMLButtonElement>();
  const openItemMenuId = snapshot.openItemMenuId;

  // Dismiss the row action menu from anywhere outside its trigger/actions or
  // on Escape, restoring focus to the row/kebab that owned it.
  useEffect(() => {
    if (openItemMenuId === null) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (
        target.closest("[data-item-menu]") ||
        target.closest("[data-nested-item-menu]") ||
        target.closest("[data-item-actions]") ||
        target.closest("[data-item-menu-button]") ||
        target.closest("[data-nested-item-menu-button]")
      ) {
        return;
      }
      store.closeItemMenu();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      const id = openItemMenuId;
      store.closeItemMenu();
      focusItemTrigger(id);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [openItemMenuId, store]);

  // Once a row menu opens, move focus onto its first available action. On a
  // pointer desktop layout the floating action cluster is the visible target;
  // on narrow/touch layouts the inline menu below the row takes focus.
  useEffect(() => {
    if (openItemMenuId === null) return;
    const escaped = escapeCssId(openItemMenuId);
    const row = document.querySelector<HTMLElement>(`[data-item-id="${escaped}"]`);
    const menu = document.querySelector<HTMLElement>(
      `[data-item-menu="${escaped}"], [data-nested-item-menu="${escaped}"]`,
    );
    const nestedRow = document.querySelector<HTMLElement>(
      `[data-nested-item="${escaped}"], [data-nested-list-item="${escaped}"]`,
    );
    const desktopOverlay = window.matchMedia(
      "(hover: hover) and (min-width: 901px)",
    ).matches;
    if (desktopOverlay && row) {
      const firstAction = row.querySelector<HTMLButtonElement>(
        '[data-item-actions] button:not([aria-disabled="true"]):not(:disabled)',
      );
      if (firstAction) {
        firstAction.focus();
        return;
      }
    }
    const container = menu ?? nestedRow ?? row;
    container
      ?.querySelector<HTMLButtonElement>(
        'button:not([aria-disabled="true"]):not(:disabled)',
      )
      ?.focus();
  }, [openItemMenuId]);

  // Close the "Weitere Aktionen" details menu on outside pointerdown.
  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const details = moreRef.current;
      if (!details?.open) return;
      if (event.target instanceof Node && details.contains(event.target)) return;
      details.open = false;
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, []);

  if (snapshot.loadingList) {
    return (
      <section
        data-loading-list=""
        role="status"
        aria-live="polite"
        className="flex min-h-72 flex-col gap-4 rounded-2xl border border-border bg-surface p-4 shadow-sm sm:p-6"
      >
        <span className="sr-only">Liste wird geladen…</span>
        {[0, 1, 2].map((row) => (
          <span
            key={row}
            aria-hidden="true"
            className={`block rounded-lg bg-surface-muted motion-safe:animate-pulse ${
              row === 0 ? "h-8 w-3/5" : "h-12 w-full"
            }`}
          />
        ))}
      </section>
    );
  }

  const dirty = isListsDirty(snapshot);
  const saving = snapshot.saveStatus === "saving";
  const totalCount = snapshot.items.length;
  const doneCount = snapshot.items.filter((item) => item.done === true).length;
  const allTags = snapshot.editDraft !== null ? distinctTags(snapshot.items) : [];
  const view = snapshot.view;
  const selectedCount = snapshot.selectedItemIds.size;
  const visibleItems = buildVisibleItems(
    snapshot.items,
    {
      query: view.query,
      status: view.status,
      hideDone: view.hideDone,
      sort: view.sort,
      reverse: view.reverse,
      shuffleOrder: view.shuffleOrder,
    },
    snapshot.clock,
  );
  const visibleIds = visibleItems.map((item) => item.id);
  const statusCounts = countItemsByStatus(
    filterItems(snapshot.items, view.query),
    snapshot.clock,
  );
  const selectedVisibleCount = visibleIds.filter((id) =>
    snapshot.selectedItemIds.has(id),
  ).length;
  const allVisibleSelected =
    visibleIds.length > 0 && selectedVisibleCount === visibleIds.length;
  const someVisibleSelected = selectedVisibleCount > 0 && !allVisibleSelected;
  const hiddenSelectedCount = selectedCount - selectedVisibleCount;
  const closeMore = () => {
    if (moreRef.current) moreRef.current.open = false;
  };
  const viewFilterLocked =
    view.query.trim() !== "" ||
    view.status !== "all" ||
    view.sort !== "manual" ||
    view.reverse ||
    view.shuffleOrder !== null;
  const reorderLocked = viewFilterLocked || view.hideDone;
  const rowMovable = !viewFilterLocked;
  const activeItemId =
    snapshot.focusedItemId !== null &&
    visibleItems.some((item) => item.id === snapshot.focusedItemId)
      ? snapshot.focusedItemId
      : (visibleItems[0]?.id ?? null);

  function focusRow(id: string): void {
    requestAnimationFrame(() => {
      const container = listRef.current;
      if (!container) return;
      const rows = container.querySelectorAll<HTMLElement>("[data-item-id]");
      for (const row of rows) {
        if (row.dataset.itemId === id) {
          row.focus();
          return;
        }
      }
    });
  }

  function moveFocusTo(visibleIndex: number): void {
    const target = visibleItems[visibleIndex];
    if (!target) return;
    store.setFocusedItemId(target.id);
    focusRow(target.id);
  }

  function handleListFocus(event: ReactFocusEvent<HTMLDivElement>): void {
    const target = event.target as HTMLElement;
    if (!target.matches('[role="listitem"][data-item-id]')) return;
    const id = target.dataset.itemId;
    if (id) store.setFocusedItemId(id);
  }

  function handleListKeyDown(event: ReactKeyboardEvent<HTMLDivElement>): void {
    const target = event.target as HTMLElement;
    if (!target.matches('[role="listitem"][data-item-id]')) return;
    const id = target.dataset.itemId;
    if (!id) return;
    const realIndex = snapshot.items.findIndex((item) => item.id === id);
    const visibleIndex = visibleItems.findIndex((item) => item.id === id);
    if (realIndex === -1 || visibleIndex === -1) return;
    if (reorderLocked) {
      if (
        event.key === "ArrowDown" ||
        event.key === "ArrowUp" ||
        event.key === "Home" ||
        event.key === "End"
      ) {
        event.preventDefault();
        const next = nextFocusIndex(visibleItems.length, visibleIndex, event.key);
        if (next !== -1) moveFocusTo(next);
        return;
      }
      if (event.key.length === 1 && !event.altKey && !event.ctrlKey && !event.metaKey) {
        const next = findTypeaheadTarget(visibleItems, visibleIndex, event.key);
        if (next !== -1) {
          event.preventDefault();
          moveFocusTo(next);
        }
      }
      return;
    }
    if (event.ctrlKey || event.metaKey) {
      if (event.key === "ArrowUp" || event.key === "ArrowDown") {
        event.preventDefault();
        const targetIndex = event.key === "ArrowUp" ? realIndex - 1 : realIndex + 1;
        if (store.moveItem(realIndex, targetIndex, { fast: true })) {
          store.setFocusedItemId(id);
          focusRow(id);
        }
        return;
      }
    }
    const grabbedId = snapshot.grabbedId;
    if (grabbedId === null) {
      if (
        event.key === "ArrowDown" ||
        event.key === "ArrowUp" ||
        event.key === "Home" ||
        event.key === "End"
      ) {
        event.preventDefault();
        const next = nextFocusIndex(visibleItems.length, visibleIndex, event.key);
        if (next !== -1) moveFocusTo(next);
        return;
      }
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        store.setFocusedItemId(id);
        store.grabItem(id);
        return;
      }
      if (event.key.length === 1 && !event.altKey && !event.ctrlKey && !event.metaKey) {
        const next = findTypeaheadTarget(visibleItems, visibleIndex, event.key);
        if (next !== -1) {
          event.preventDefault();
          moveFocusTo(next);
        }
      }
      return;
    }
    const grabbedIndex = snapshot.items.findIndex((item) => item.id === grabbedId);
    if (grabbedIndex === -1) return;
    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      event.preventDefault();
      const targetIndex = event.key === "ArrowUp" ? grabbedIndex - 1 : grabbedIndex + 1;
      if (store.moveItem(grabbedIndex, targetIndex, { fast: true })) {
        store.setFocusedItemId(grabbedId);
        store.announce(
          `Position ${targetIndex + 1} von ${snapshot.items.length}`,
        );
        focusRow(grabbedId);
      }
      return;
    }
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      store.dropGrabbed();
      focusRow(grabbedId);
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      store.cancelGrab();
      focusRow(grabbedId);
    }
  }

  function handleListDragStart(event: ReactDragEvent<HTMLDivElement>): void {
    const target = event.target as HTMLElement;
    if (target.closest("button, input, textarea, select, a, summary")) {
      event.preventDefault();
      return;
    }
    if (reorderLocked) {
      event.preventDefault();
      return;
    }
    const row = target.closest<HTMLElement>('[role="listitem"][data-item-id]');
    if (!row) return;
    const id = row.dataset.itemId;
    if (!id) return;
    const index = snapshot.items.findIndex((item) => item.id === id);
    if (index === -1) return;
    const item = snapshot.items[index]!;
    if (
      snapshot.editDraft?.id === id ||
      (snapshot.editingNestedId !== null &&
        findNestedItemLabel([item], snapshot.editingNestedId) !== null)
    ) {
      event.preventDefault();
      return;
    }
    setDragIndex(index);
    setDropIndex(null);
    store.startItemDrag(id);
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("text/plain", id);
    }
  }

  function handleListDragOver(event: ReactDragEvent<HTMLDivElement>): void {
    if (dragIndex === null) return;
    event.preventDefault();
    const container = listRef.current;
    if (!container) return;
    const rows = Array.from(
      container.querySelectorAll<HTMLElement>(':scope > [role="listitem"][data-item-id]'),
    );
    let nextDrop = snapshot.items.length;
    for (let i = 0; i < rows.length; i++) {
      const rect = rows[i]!.getBoundingClientRect();
      if (event.clientY < rect.top + rect.height / 2) {
        nextDrop = i;
        break;
      }
    }
    const isNoop = nextDrop === dragIndex || nextDrop === dragIndex + 1;
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = isNoop ? "none" : "move";
    }
    if (nextDrop !== dropIndex) setDropIndex(nextDrop);
    const edge = 80;
    if (event.clientY < edge) window.scrollBy(0, -14);
    else if (event.clientY > window.innerHeight - edge) window.scrollBy(0, 14);
  }

  function handleListDrop(event: ReactDragEvent<HTMLDivElement>): void {
    event.preventDefault();
    const currentDrag = dragIndex;
    const currentDrop = dropIndex;
    setDragIndex(null);
    setDropIndex(null);
    store.endItemDrag();
    if (currentDrag === null || currentDrop === null) return;
    if (currentDrop === currentDrag || currentDrop === currentDrag + 1) return;
    const adjusted = currentDrop > currentDrag ? currentDrop - 1 : currentDrop;
    if (store.moveItem(currentDrag, adjusted, { fast: true })) {
      store.announce(`Position ${adjusted + 1} von ${snapshot.items.length}`);
    }
  }

  function handleListDragEnd(): void {
    setDragIndex(null);
    setDropIndex(null);
    store.endItemDrag();
  }
  const contextLabel =
    snapshot.activeListId === null
      ? "Neue Liste"
      : snapshot.title.trim()
        ? "Liste"
        : UNTITLED_LIST_LABEL;

  return (
    <section
      data-lists-ready="true"
      data-lists-active-id={
        snapshot.activeListId === null ? undefined : String(snapshot.activeListId)
      }
      className="lists-card"
    >
      <div className="lists-card-header">
        <div className="lists-card-title-wrap">
          <span
            data-list-context=""
            className="text-xs font-semibold uppercase tracking-[0.18em] text-muted"
          >
            {contextLabel}
          </span>
          <h1 className="mt-1">
            <label className="sr-only" htmlFor="lists-title">
              Titel der Liste
            </label>
            <input
              id="lists-title"
              type="text"
              value={snapshot.title}
              onChange={(event) => store.setTitle(event.target.value)}
              onBlur={() => store.blurEditorField()}
              placeholder={
                snapshot.activeListId === null
                  ? "Kurzer Titel für diese Liste…"
                  : "Titel der Liste…"
              }
              maxLength={200}
              className="lists-title-input w-full rounded-lg border border-transparent bg-transparent px-1 py-0.5 text-2xl font-semibold tracking-tight outline-none transition-colors hover:border-border focus:border-accent sm:text-3xl"
            />
          </h1>
        </div>
        <div className="lists-card-header-actions flex flex-wrap items-center gap-2 sm:justify-end">
          {snapshot.activeListId === null ? (
            <button
              type="button"
              onClick={() => void store.create()}
              disabled={saving}
              className="inline-flex min-h-10 items-center justify-center rounded-lg bg-accent px-4 text-sm font-semibold text-accent-foreground transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-50"
            >
              {saving ? "Speichert…" : "+ Liste hinzufügen"}
            </button>
          ) : (
            <>
              {dirty ? (
                <button
                  type="button"
                  onClick={() => store.discardChanges()}
                  disabled={saving}
                  title="Ungespeicherte Änderungen verwerfen"
                  className={SECONDARY_BUTTON}
                >
                  ↶ Verwerfen
                </button>
              ) : null}
              <button
                type="button"
                data-manual-save=""
                onClick={() => void store.flushNow()}
                disabled={!dirty || saving}
                title="Jetzt speichern — Änderungen werden sonst automatisch gespeichert"
                className={SECONDARY_BUTTON}
              >
                Speichern
              </button>
            </>
          )}
          {snapshot.saveError !== "" ? (
            <button
              type="button"
              data-save-status-retry=""
              onClick={() => store.retrySave()}
              title={snapshot.saveError}
              aria-label={`Speichern fehlgeschlagen: ${snapshot.saveError}. Erneut versuchen`}
              className={`inline-flex min-h-9 items-center rounded-full bg-surface-muted px-3 text-xs font-semibold ${saveStatusClass(snapshot)}`}
            >
              Fehler – Erneut versuchen
            </button>
          ) : (
            <span
              role="status"
              data-save-status=""
              aria-live="polite"
              title="Speicherstatus dieser Liste"
              className={`inline-flex min-h-9 items-center rounded-full bg-surface-muted px-3 text-xs font-semibold ${saveStatusClass(snapshot)}`}
            >
              {saveStatusLabel(snapshot)}
            </span>
          )}
          <button
            type="button"
            data-help-button=""
            onClick={() => store.toggleHelp()}
            aria-label="Tastatur-Hilfe"
            aria-expanded={snapshot.helpOpen}
            aria-controls="lists-help-dialog"
            title="Tastatur- und Maus-Hilfe"
            className="lists-touch-only-toolbar-action inline-flex size-10 shrink-0 items-center justify-center rounded-lg border border-border bg-background text-sm font-semibold text-muted transition-colors hover:bg-surface-muted hover:text-foreground"
          >
            ?
          </button>
        </div>
      </div>

      <div className="lists-card-body">
        <div aria-live="polite" className="sr-only">
          <span key={snapshot.announcementSeq}>{snapshot.announcement}</span>
        </div>

        {snapshot.loadError !== "" ? (
          <div role="alert" className={`${BANNER} bg-danger-surface text-danger`}>
            <span className="min-w-0 flex-1">{snapshot.loadError}</span>
            {snapshot.failedLoadId !== null ? (
              <button
                type="button"
                onClick={() => store.retryLoad()}
                className={BANNER_BUTTON}
              >
                Erneut versuchen
              </button>
            ) : null}
          </div>
        ) : null}

        {snapshot.conflict !== null ? (
          <div role="alert" className={`${BANNER} bg-danger-surface text-danger`}>
            <span className="min-w-0 flex-1">
              Die Liste wurde in einem anderen Tab geändert.
            </span>
            <button
              type="button"
              onClick={() => store.reloadFromServer()}
              className={BANNER_BUTTON}
            >
              Verwerfen &amp; neu laden
            </button>
            <button
              type="button"
              onClick={() => store.forceOverwrite()}
              className="inline-flex min-h-9 items-center justify-center rounded-lg bg-danger px-2.5 text-xs font-semibold text-background transition-colors hover:opacity-90"
            >
              Trotzdem speichern
            </button>
          </div>
        ) : null}

        {snapshot.saveError !== "" ? (
          <div
            role="alert"
            data-save-error-banner=""
            className={`${BANNER} bg-danger-surface text-danger`}
          >
            <span className="min-w-0 flex-1">{snapshot.saveError}</span>
            <button
              type="button"
              data-save-retry=""
              onClick={() => store.retrySave()}
              className={BANNER_BUTTON}
            >
              Erneut versuchen
            </button>
            <button
              type="button"
              onClick={() => store.dismissSaveError()}
              aria-label="Fehlermeldung schließen"
              title="Schließen"
              className={BANNER_BUTTON}
            >
              ×
            </button>
          </div>
        ) : null}

        {snapshot.offline ? (
          <div role="status" data-offline-banner="" className={`${BANNER} bg-warning-surface text-warning`}>
            <span className="min-w-0 flex-1">
              Offline — Änderungen werden gespeichert, sobald die Verbindung wieder da ist.
            </span>
          </div>
        ) : null}

        {snapshot.draftRestored && snapshot.activeListId === null ? (
          <div className={`${BANNER} bg-surface-muted`}>
            <span className="min-w-0 flex-1">
              Ein ungespeicherter Entwurf wurde wiederhergestellt.
            </span>
            <button
              type="button"
              onClick={() => store.discardDraft()}
              className={BANNER_BUTTON}
            >
              Entwurf verwerfen
            </button>
          </div>
        ) : null}

        {snapshot.undoItem !== null ? (
          <div className={`${BANNER} bg-surface-muted`}>
            <span className="min-w-0 flex-1">
              {snapshot.undoItem.kind === "clear"
                ? "Alle Elemente gelöscht."
                : snapshot.undoItem.kind === "clearDone"
                  ? "Erledigte Elemente gelöscht."
                  : snapshot.undoItem.kind === "deleteSelected"
                    ? "Ausgewählte Elemente gelöscht."
                    : snapshot.undoItem.kind === "bulkDone"
                      ? "Auswahl als erledigt markiert."
                      : snapshot.undoItem.kind === "bulkOpen"
                        ? "Auswahl als offen markiert."
                        : "Element gelöscht."}
            </span>
            <button
              type="button"
              onClick={() => store.undoItemChange()}
              title="Rückgängig"
              className={BANNER_BUTTON}
            >
              ↶ Rückgängig
            </button>
          </div>
        ) : null}

        {snapshot.transferError !== "" ? (
          <div
            role="alert"
            data-transfer-error=""
            className={`${BANNER} bg-danger-surface text-danger`}
          >
            <span className="min-w-0 flex-1">{snapshot.transferError}</span>
            <button
              type="button"
              onClick={() => store.dismissTransferError()}
              aria-label="Fehlermeldung schließen"
              title="Schließen"
              className={BANNER_BUTTON}
            >
              ×
            </button>
          </div>
        ) : null}

        {snapshot.transferNotice !== "" ? (
          <div
            role="status"
            data-transfer-notice=""
            className={`${BANNER} bg-surface-muted`}
          >
            <span className="min-w-0 flex-1">{snapshot.transferNotice}</span>
            <button
              type="button"
              onClick={() => store.dismissTransferNotice()}
              aria-label="Hinweis schließen"
              title="Schließen"
              className={BANNER_BUTTON}
            >
              ×
            </button>
          </div>
        ) : null}

        {snapshot.activeListId === null ? (
          <p className="mb-3 text-xs text-muted">
            {!snapshot.title.trim() && !snapshot.description.trim()
              ? "Gib deiner Liste einen Titel oder eine Beschreibung."
              : "Bereit — klicke auf „+ Liste hinzufügen“, um die Liste zu speichern."}
          </p>
        ) : null}

        <div className="mb-4">
          {snapshot.descriptionOpen ? (
            <>
              <div className="mb-1 flex items-center justify-between gap-2">
                <label
                  className="text-xs font-semibold uppercase tracking-[0.14em] text-muted"
                  htmlFor="lists-description"
                >
                  Beschreibung
                </label>
                <button
                  type="button"
                  onClick={() => store.setDescriptionOpen(false)}
                  aria-label="Beschreibung ausblenden"
                  title="Beschreibung ausblenden"
                  className="inline-flex size-10 items-center justify-center rounded-lg text-muted transition-colors hover:bg-surface-muted hover:text-foreground"
                >
                  −
                </button>
              </div>
              <textarea
                id="lists-description"
                rows={2}
                wrap="soft"
                maxLength={500}
                value={snapshot.description}
                onChange={(event) => store.setDescription(event.target.value)}
                onBlur={() => store.blurEditorField()}
                placeholder="Beschreibung für diese Liste eingeben…"
                className="min-h-16 w-full resize-y rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none transition-colors focus:border-accent"
              />
            </>
          ) : (
            <button
              type="button"
              data-lists-description-toggle=""
              onClick={() => store.setDescriptionOpen(true)}
              className="text-sm font-medium text-accent underline-offset-2 hover:underline"
            >
              {snapshot.description.trim()
                ? "Beschreibung bearbeiten"
                : "+ Beschreibung hinzufügen"}
            </button>
          )}
        </div>

        <div className="lists-add-item-row mb-4 flex flex-wrap items-center gap-2">
          <textarea
            rows={1}
            wrap="soft"
            maxLength={2000}
            value={snapshot.newItemLabel}
            onChange={(event) => store.setNewItemLabel(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                store.addItem();
              }
            }}
            placeholder="Neues Element eingeben…"
            aria-label="Neues Element"
            className="lists-add-item-input min-h-10 min-w-0 flex-[1_1_220px] resize-y rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none transition-colors focus:border-accent"
          />
          <button
            type="button"
            onClick={() => store.addItem()}
            className="lists-add-item-button inline-flex min-h-10 shrink-0 items-center justify-center rounded-lg bg-accent px-4 text-sm font-semibold text-accent-foreground transition-colors hover:bg-accent-hover"
          >
            + Element hinzufügen
          </button>
          <button
            type="button"
            data-insert-list-trigger=""
            onClick={() => store.openInsertPicker()}
            disabled={
              snapshot.activeListId === null || saving || snapshot.transferBusy
            }
            title={
              snapshot.activeListId === null
                ? "Liste zuerst speichern, um eine andere Liste einzufügen"
                : "Eine andere Liste als Kopie in diese Liste einfügen"
            }
            className={`${SECONDARY_BUTTON} lists-add-item-button shrink-0`}
          >
            ⧉ Liste einfügen
          </button>
        </div>

        <div className="overflow-hidden rounded-xl border border-border">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2">
            <div className="flex items-center gap-2">
              <h2 className="text-xs font-semibold uppercase tracking-[0.14em] text-muted">
                Elemente
              </h2>
              <input
                type="checkbox"
                checked={allVisibleSelected}
                ref={(el) => {
                  if (el) el.indeterminate = someVisibleSelected;
                }}
                disabled={visibleIds.length === 0}
                onChange={() => store.toggleSelectAllVisible()}
                aria-label="Alle sichtbaren Elemente auswählen"
                title="Alle sichtbaren Elemente auswählen"
                className="size-4"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="lists-count-text text-xs text-muted tabular-nums">
                {totalCount > 0
                  ? `${doneCount} von ${totalCount} erledigt`
                  : "0 Einträge"}
              </span>
              <details
                ref={moreRef}
                className="relative"
                onKeyDown={(event) => {
                  if (event.key !== "Escape" || !moreRef.current?.open) return;
                  event.preventDefault();
                  closeMore();
                  moreRef.current.querySelector("summary")?.focus();
                }}
              >
                <summary
                  data-lists-more-trigger=""
                  aria-label="Weitere Aktionen"
                  title="Weitere Aktionen"
                  className="lists-more-trigger flex size-9 cursor-pointer list-none items-center justify-center rounded-lg text-base text-muted transition-colors hover:bg-surface-muted hover:text-foreground [&::-webkit-details-marker]:hidden"
                >
                  <span aria-hidden="true">⋯</span>
                </summary>
                <div
                  data-lists-more-menu=""
                  role="group"
                  aria-label="Weitere Aktionen"
                  className="absolute right-0 top-full z-30 mt-1 flex w-56 flex-col gap-0.5 rounded-lg border border-border bg-surface p-1 shadow-lg"
                >
                  <button
                    ref={reverseMenuItemRef}
                    type="button"
                    data-reverse-menu-action=""
                    onClick={() => {
                      closeMore();
                      store.toggleReverse();
                    }}
                    title="Ansicht umkehren (nicht gespeichert)"
                    className={`${MENU_ITEM} lists-more-menu-item text-foreground`}
                  >
                    ↺ Ansicht umkehren
                  </button>
                  <button
                    ref={shuffleMenuItemRef}
                    type="button"
                    data-shuffle-menu-action=""
                    onClick={() => {
                      closeMore();
                      store.reshuffle();
                    }}
                    title="Ansicht mischen (nicht gespeichert)"
                    className={`${MENU_ITEM} lists-more-menu-item text-foreground`}
                  >
                    ⇄ Ansicht mischen
                  </button>
                  <button
                    ref={helpMenuItemRef}
                    type="button"
                    data-help-menu-item=""
                    onClick={() => {
                      const trigger =
                        moreRef.current?.querySelector<HTMLElement>("summary") ?? null;
                      closeMore();
                      trigger?.focus();
                      store.openHelp();
                    }}
                    title="Tastatur- und Maus-Hilfe"
                    className={`${MENU_ITEM} lists-more-menu-item text-foreground`}
                  >
                    ? Tastatur-Hilfe
                  </button>
                  <button
                    type="button"
                    data-clear-done=""
                    disabled={doneCount === 0}
                    onClick={() => {
                      closeMore();
                      store.clearDone();
                    }}
                    title="Alle erledigten Elemente aus der Liste entfernen"
                    className={`${MENU_ITEM} lists-more-menu-item text-foreground`}
                  >
                    ✔ Nur Erledigte löschen
                  </button>
                  <button
                    type="button"
                    data-delete-selected=""
                    disabled={selectedCount === 0}
                    onClick={() => {
                      closeMore();
                      store.deleteSelected();
                    }}
                    title="Ausgewählte Elemente aus der Liste entfernen (auch verborgene)"
                    className={`${MENU_ITEM} lists-more-menu-item text-danger hover:bg-danger-surface`}
                  >
                    {selectedCount > 0
                      ? `✕ Auswahl löschen (${selectedCount})`
                      : "✕ Auswahl löschen"}
                  </button>
                  <button
                    type="button"
                    data-clear-all=""
                    disabled={totalCount === 0}
                    onClick={() => {
                      closeMore();
                      store.requestClearAll();
                    }}
                    title="Alle Elemente dieser Liste löschen"
                    className={`${MENU_ITEM} lists-more-menu-item text-danger hover:bg-danger-surface`}
                  >
                    ✕ Alle löschen
                  </button>
                </div>
              </details>
            </div>
          </div>
          {selectedCount > 0 ? (
            <div
              data-bulk-bar=""
              className="flex flex-wrap items-center gap-2 border-b border-border bg-surface-muted/50 px-3 py-2 text-xs"
            >
              <span
                data-bulk-count={String(selectedCount)}
                data-bulk-hidden={
                  hiddenSelectedCount > 0 ? String(hiddenSelectedCount) : undefined
                }
                title={
                  hiddenSelectedCount > 0
                    ? `${hiddenSelectedCount} ausgewählte Elemente sind in dieser Ansicht verborgen`
                    : undefined
                }
                className="font-semibold"
              >
                {selectedCount} ausgewählt
                {hiddenSelectedCount > 0
                  ? ` (inkl. ${hiddenSelectedCount} verborgener)`
                  : ""}
              </span>
              <button
                type="button"
                data-select-visible=""
                onClick={() => store.toggleSelectAllVisible()}
                className={BANNER_BUTTON}
              >
                {allVisibleSelected
                  ? hiddenSelectedCount > 0
                    ? "Sichtbare abwählen"
                    : "Auswahl aufheben"
                  : "Alle sichtbaren auswählen"}
              </button>
              <button
                type="button"
                data-bulk-done=""
                onClick={() => store.setDoneSelected(true)}
                disabled={snapshot.transferBusy}
                title="Alle ausgewählten Elemente als erledigt markieren (auch verborgene)"
                className={BANNER_BUTTON}
              >
                ✓ Als erledigt
              </button>
              <button
                type="button"
                data-bulk-open=""
                onClick={() => store.setDoneSelected(false)}
                disabled={snapshot.transferBusy}
                title="Alle ausgewählten Elemente als offen markieren (auch verborgene)"
                className={BANNER_BUTTON}
              >
                ○ Als offen
              </button>
              <span className="flex-1" />
              <button
                type="button"
                data-bulk-copy=""
                onClick={() =>
                  store.openTargetPicker("copy", [...snapshot.selectedItemIds])
                }
                disabled={snapshot.transferBusy}
                title="Ausgewählte Elemente in eine andere Liste kopieren"
                className={BANNER_BUTTON}
              >
                ⧉ In Liste kopieren
              </button>
              <button
                type="button"
                data-bulk-move=""
                onClick={() =>
                  store.openTargetPicker("move", [...snapshot.selectedItemIds])
                }
                disabled={snapshot.transferBusy}
                title="Ausgewählte Elemente in eine andere Liste verschieben"
                className="inline-flex min-h-9 items-center justify-center rounded-lg bg-accent px-2.5 text-xs font-semibold text-accent-foreground transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-50"
              >
                → In Liste verschieben
              </button>
              <button
                type="button"
                data-bulk-delete=""
                onClick={() => store.deleteSelected()}
                disabled={snapshot.transferBusy}
                title="Ausgewählte Elemente löschen"
                className="inline-flex min-h-9 items-center justify-center rounded-lg border border-danger px-2.5 text-xs font-medium text-danger transition-colors hover:bg-danger-surface disabled:cursor-not-allowed disabled:opacity-50"
              >
                ✕ Auswahl löschen
              </button>
              <button
                type="button"
                onClick={() => store.clearSelection()}
                title="Auswahl aufheben"
                aria-label="Auswahl aufheben"
                className={BANNER_BUTTON}
              >
                ✕
              </button>
            </div>
          ) : null}
          {totalCount > 0 ? (
            <>
              <div className="lists-filter-row flex flex-wrap items-center gap-2 border-b border-border px-3 py-2">
                <input
                  id="lists-inner-filter"
                  type="search"
                  value={view.query}
                  onChange={(event) => store.setViewQuery(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Escape" && view.query !== "") {
                      event.preventDefault();
                      store.setViewQuery("");
                    }
                  }}
                  placeholder="Elemente durchsuchen…"
                  maxLength={200}
                  aria-label="Elemente durchsuchen"
                  className="min-h-9 min-w-0 flex-[1_1_180px] rounded-lg border border-border bg-background px-3 text-sm outline-none transition-colors focus:border-accent"
                />
                <select
                  aria-label="Sortieren"
                  value={view.sort}
                  onChange={(event) =>
                    store.setSortMode(event.target.value as SortMode)
                  }
                  title="Ansicht sortieren (nicht gespeichert)"
                  className="min-h-9 rounded-lg border border-border bg-background px-2 text-xs outline-none transition-colors focus:border-accent"
                >
                  {(["manual", "az", "done", "due", "updated"] as const).map((mode) => (
                    <option key={mode} value={mode}>
                      {sortModeLabel(mode)}
                    </option>
                  ))}
                </select>
                {viewFilterLocked ? (
                  <span
                    data-view-only-hint=""
                    title="Nur Ansicht – die gespeicherte Reihenfolge bleibt unverändert"
                    className="inline-flex items-center rounded-full bg-surface-muted px-1.5 py-0.5 text-[0.65rem] font-semibold uppercase tracking-wide text-muted"
                  >
                    Ansicht
                  </span>
                ) : null}
                <button
                  type="button"
                  data-reverse-view=""
                  data-reverse-toggle=""
                  aria-label="Ansicht umkehren"
                  aria-pressed={view.reverse}
                  onClick={() => store.toggleReverse()}
                  title="Ansicht umkehren (nicht gespeichert)"
                  className={`lists-touch-only-toolbar-action min-h-9 rounded-lg border px-2.5 text-xs font-medium transition-colors ${
                    view.reverse
                      ? "border-accent bg-accent text-accent-foreground"
                      : "border-border bg-background text-muted hover:bg-surface-muted"
                  }`}
                >
                  ↺ Umkehren
                </button>
                <button
                  type="button"
                  data-shuffle-view=""
                  aria-label="Ansicht mischen"
                  disabled={totalCount < 2}
                  onClick={() => store.reshuffle()}
                  title="Ansicht mischen (nicht gespeichert)"
                  className="lists-touch-only-toolbar-action min-h-9 rounded-lg border border-border bg-background px-2.5 text-xs font-medium text-muted transition-colors hover:bg-surface-muted disabled:cursor-not-allowed disabled:opacity-50"
                >
                  ⇄ Mischen
                </button>
              </div>
              <div
                data-status-bar=""
                className="lists-status-bar flex flex-wrap items-center gap-2 border-b border-border px-3 py-2"
              >
                <div
                  role="group"
                  aria-label="Nach Status filtern"
                  className="lists-status-tabs flex flex-wrap items-center gap-1"
                >
                  {(["all", "open", "done", "overdue"] as const).map((status) => {
                    const count =
                      status === "all" && view.hideDone && view.status !== "done"
                        ? statusCounts.open
                        : statusCounts[status];
                    return (
                      <button
                        key={status}
                        type="button"
                        data-status-filter={status}
                        data-status-count={String(count)}
                        aria-pressed={view.status === status}
                        onClick={() => store.setStatusFilter(status)}
                        className={`inline-flex min-h-8 items-center gap-1 rounded-full border px-2.5 text-xs font-medium transition-colors ${
                          view.status === status
                            ? "border-accent bg-accent text-accent-foreground"
                            : "border-border bg-background text-muted hover:bg-surface-muted"
                        }`}
                      >
                        {statusFilterLabel(status)}
                        <span className="tabular-nums opacity-80">{count}</span>
                      </button>
                    );
                  })}
                </div>
                <label
                  className="lists-status-hide-done ml-auto flex items-center gap-1.5 text-xs text-muted"
                  title={
                    view.status === "done"
                      ? "Im Tab „Erledigt“ nicht verfügbar"
                      : "Erledigte Elemente ausblenden"
                  }
                >
                  <input
                    type="checkbox"
                    checked={view.hideDone}
                    disabled={view.status === "done"}
                    data-hide-done=""
                    onChange={(event) => store.setHideDone(event.target.checked)}
                    className="size-4"
                  />
                  Erledigte ausblenden
                </label>
              </div>
            </>
          ) : null}
          {totalCount === 0 ? (
            <p className="px-3 py-10 text-center text-sm text-muted">
              Noch keine Elemente. Füge oben eines hinzu.
            </p>
          ) : visibleItems.length === 0 ? (
            <div className="flex flex-col items-center gap-3 px-3 py-10 text-center text-sm text-muted">
              <p>
                {view.query.trim()
                  ? `Keine Treffer für „${view.query.trim()}“.`
                  : "Keine Elemente in dieser Ansicht."}
              </p>
              <button
                type="button"
                onClick={() => store.clearViewFilters()}
                className="inline-flex min-h-9 items-center rounded-lg border border-border bg-background px-3 text-sm font-medium text-foreground transition-colors hover:bg-surface-muted"
              >
                Filter zurücksetzen
              </button>
            </div>
          ) : (
            <div
              ref={listRef}
              role="list"
              className="divide-y divide-border"
              onKeyDown={handleListKeyDown}
              onFocus={handleListFocus}
              onDragStart={handleListDragStart}
              onDragOver={handleListDragOver}
              onDrop={handleListDrop}
              onDragEnd={handleListDragEnd}
              onDragLeave={(event) => {
                const related = event.relatedTarget as Node | null;
                if (related && event.currentTarget.contains(related)) return;
                setDropIndex(null);
              }}
            >
              {visibleItems.map((item, visibleIndex) => {
                const realIndex = snapshot.items.findIndex(
                  (entry) => entry.id === item.id,
                );
                const editing = snapshot.editDraft?.id === item.id;
                const nestedEditing =
                  snapshot.editingNestedId !== null &&
                  findNestedItemLabel([item], snapshot.editingNestedId) !== null;
                const noopDrop =
                  dropIndex === dragIndex || dropIndex === dragIndex! + 1;
                const dropIndicator =
                  dragIndex !== null && dropIndex !== null && !noopDrop
                    ? realIndex === dropIndex
                      ? ("before" as const)
                      : dropIndex === snapshot.items.length &&
                          realIndex === snapshot.items.length - 1
                        ? ("after" as const)
                        : null
                    : null;
                const dragging =
                  realIndex !== -1 &&
                  (dragIndex === realIndex || snapshot.draggedItemId === item.id);
                return (
                  <ListsItemRow
                    key={item.id}
                    item={item}
                    store={store}
                    editDraft={editing ? snapshot.editDraft ?? undefined : undefined}
                    tagOptions={editing ? allTags : undefined}
                    editingNestedId={nestedEditing ? snapshot.editingNestedId : null}
                    nestedEditText={nestedEditing ? snapshot.nestedEditText : undefined}
                    selected={snapshot.selectedItemIds.has(item.id)}
                    tabIndex={activeItemId === item.id ? 0 : -1}
                    draggable={!reorderLocked && !editing && !nestedEditing}
                    grabbed={snapshot.grabbedId === item.id}
                    dragging={dragging}
                    dropIndicator={dropIndicator}
                    openItemMenuId={openItemMenuId}
                    rowMovable={rowMovable}
                    canMoveUp={rowMovable && visibleIndex > 0}
                    canMoveDown={
                      rowMovable && visibleIndex < visibleItems.length - 1
                    }
                  />
                );
              })}
            </div>
          )}
        </div>
      </div>
      {snapshot.picker !== null ? (
        <ListsTargetPicker store={store} snapshot={snapshot} />
      ) : null}
      {snapshot.confirmDialog !== null ? <ListsConfirmDialog store={store} /> : null}
      {snapshot.helpOpen ? <ListsHelpDialog store={store} /> : null}
    </section>
  );
}
