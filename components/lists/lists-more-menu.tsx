"use client";

import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { Tooltip } from "@/components/lists/lists-tooltip";
import { useTouchOnlyMenuItem } from "@/components/lists/lists-touch-menu";
import { useListsExitRegistrar } from "@/components/lists/lists-row-exit";
import {
  findMenuTypeaheadTarget,
  nextMenuFocusIndex,
} from "@/lib/lists-menu";
import { isNestedListItem } from "@/lib/lists-state";
import type { ListsStore, ListsViewState } from "@/lib/lists-store";

const MENU_ITEM =
  "flex min-h-10 w-full items-center rounded-md px-2 text-left text-sm transition-colors hover:bg-surface-muted aria-disabled:cursor-not-allowed aria-disabled:opacity-50";

function enabledMenuItems(menu: HTMLElement | null): HTMLElement[] {
  if (!menu) return [];
  return Array.from(
    menu.querySelectorAll<HTMLElement>('[role^="menuitem"]'),
  ).filter(
    (item) =>
      !item.hidden && item.getAttribute("aria-disabled") !== "true",
  );
}

export function ListsMoreMenu({
  store,
  view,
  doneCount,
  totalCount,
  selectedCount,
}: {
  store: ListsStore;
  view: ListsViewState;
  doneCount: number;
  totalCount: number;
  selectedCount: number;
}) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const reverseRef = useTouchOnlyMenuItem<HTMLButtonElement>();
  const shuffleRef = useTouchOnlyMenuItem<HTMLButtonElement>();
  const helpRef = useTouchOnlyMenuItem<HTMLButtonElement>();
  const registerExit = useListsExitRegistrar();

  useEffect(() => {
    if (!open) return undefined;
    menuRef.current?.focus({ preventScroll: true });
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (containerRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setOpen(false);
      containerRef.current
        ?.querySelector<HTMLButtonElement>("[data-lists-more-trigger]")
        ?.focus();
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  function closeAndRestoreFocus() {
    setOpen(false);
    containerRef.current
      ?.querySelector<HTMLButtonElement>("[data-lists-more-trigger]")
      ?.focus();
  }

  function handleTriggerClick() {
    if (open) {
      setOpen(false);
      return;
    }
    setOpen(true);
  }

  function handleTriggerKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>) {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    if (!open) setOpen(true);
  }

  function handleMenuKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.defaultPrevented) return;
    const menu = menuRef.current;
    const items = enabledMenuItems(menu);
    if (items.length === 0) return;
    const active =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const currentIndex = active ? items.indexOf(active) : -1;

    if (
      event.key === "ArrowDown" ||
      event.key === "ArrowUp" ||
      event.key === "Home" ||
      event.key === "End"
    ) {
      event.preventDefault();
      const target = nextMenuFocusIndex(items.length, currentIndex, event.key);
      if (target !== -1) items[target]?.focus();
      return;
    }

    if (
      event.key.length === 1 &&
      !event.altKey &&
      !event.ctrlKey &&
      !event.metaKey
    ) {
      const labels = items.map((item): string | string[] => {
        const custom = item.dataset.menuSearch;
        return custom ? custom.split("|") : item.textContent ?? "";
      });
      const target = findMenuTypeaheadTarget(labels, currentIndex, event.key);
      if (target !== -1) {
        event.preventDefault();
        items[target]?.focus();
      }
    }
  }

  function handleReverse() {
    closeAndRestoreFocus();
    store.toggleReverse();
  }

  function handleShuffle() {
    closeAndRestoreFocus();
    store.reshuffle();
  }

  function handleHelp() {
    closeAndRestoreFocus();
    store.openHelp();
  }

  function handleClearDone() {
    if (doneCount === 0) return;
    const snapshot = store.getSnapshot();
    registerExit?.(
      snapshot.items.filter(
        (item) => !isNestedListItem(item) && item.done === true,
      ),
    );
    closeAndRestoreFocus();
    store.clearDone();
  }

  function handleDeleteSelected() {
    if (selectedCount === 0) return;
    const snapshot = store.getSnapshot();
    registerExit?.(
      snapshot.items.filter((item) => snapshot.selectedItemIds.has(item.id)),
    );
    closeAndRestoreFocus();
    store.deleteSelected();
  }

  function handleClearAll() {
    if (totalCount === 0) return;
    closeAndRestoreFocus();
    store.requestClearAll();
  }

  return (
    <div ref={containerRef} className="relative">
      <Tooltip
        label="Weitere Aktionen"
        type="button"
        data-lists-more-trigger=""
        aria-label="Weitere Aktionen"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls="lists-more-menu"
        onClick={handleTriggerClick}
        onKeyDown={handleTriggerKeyDown}
        className="lists-more-trigger flex size-9 cursor-pointer items-center justify-center rounded-lg text-base text-muted transition-colors hover:bg-surface-muted hover:text-foreground"
      >
        <span aria-hidden="true">⋯</span>
      </Tooltip>
      <div
        ref={menuRef}
        id="lists-more-menu"
        data-lists-more-menu=""
        role="menu"
        aria-label="Weitere Aktionen"
        tabIndex={-1}
        hidden={!open}
        onKeyDown={handleMenuKeyDown}
        className={`absolute right-0 top-full z-30 mt-1 w-56 flex-col gap-0.5 rounded-lg border border-border bg-surface p-1 shadow-lg outline-none ${
          open ? "flex" : "hidden"
        }`}
      >
          <button
            ref={reverseRef}
            type="button"
            role="menuitemcheckbox"
            aria-checked={view.reverse}
            tabIndex={-1}
            data-reverse-menu-action=""
            data-menu-search="Ansicht umkehren|umkehren"
            onClick={handleReverse}
            title="Ansicht umkehren (nicht gespeichert)"
            className={`${MENU_ITEM} lists-more-menu-item text-foreground`}
          >
            ↺ Ansicht umkehren
          </button>
          <button
            ref={shuffleRef}
            type="button"
            role="menuitem"
            tabIndex={-1}
            data-shuffle-menu-action=""
            data-menu-search="Ansicht mischen|mischen"
            onClick={handleShuffle}
            title="Ansicht mischen (nicht gespeichert)"
            className={`${MENU_ITEM} lists-more-menu-item text-foreground`}
          >
            ⇄ Ansicht mischen
          </button>
          <button
            ref={helpRef}
            type="button"
            role="menuitem"
            tabIndex={-1}
            data-help-menu-item=""
            data-menu-search="Tastatur-Hilfe|hilfe"
            onClick={handleHelp}
            title="Tastatur- und Maus-Hilfe"
            className={`${MENU_ITEM} lists-more-menu-item text-foreground`}
          >
            ? Tastatur-Hilfe
          </button>
          <button
            type="button"
            role="menuitem"
            tabIndex={-1}
            data-clear-done=""
            aria-disabled={doneCount === 0 ? "true" : undefined}
            data-disabled={doneCount === 0 ? "" : undefined}
            onClick={handleClearDone}
            title="Alle erledigten Elemente aus der Liste entfernen"
            className={`${MENU_ITEM} lists-more-menu-item text-foreground`}
          >
            ✔ Nur Erledigte löschen
          </button>
          <button
            type="button"
            role="menuitem"
            tabIndex={-1}
            data-delete-selected=""
            aria-disabled={selectedCount === 0 ? "true" : undefined}
            data-disabled={selectedCount === 0 ? "" : undefined}
            onClick={handleDeleteSelected}
            title="Ausgewählte Elemente aus der Liste entfernen (auch verborgene)"
            className={`${MENU_ITEM} lists-more-menu-item text-danger hover:bg-danger-surface`}
          >
            {selectedCount > 0
              ? `✕ Auswahl löschen (${selectedCount})`
              : "✕ Auswahl löschen"}
          </button>
          <button
            type="button"
            role="menuitem"
            tabIndex={-1}
            data-clear-all=""
            aria-disabled={totalCount === 0 ? "true" : undefined}
            data-disabled={totalCount === 0 ? "" : undefined}
            onClick={handleClearAll}
            title="Alle Elemente dieser Liste löschen"
            className={`${MENU_ITEM} lists-more-menu-item text-danger hover:bg-danger-surface`}
          >
            ✕ Alle löschen
          </button>
        </div>
    </div>
  );
}
