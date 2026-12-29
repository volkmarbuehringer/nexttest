import { flushSync } from "react-dom";
import { buildVisibleItems, findNestedItemNeighbors } from "@/lib/lists-state";
import type { ListItem } from "@/lib/list-types";
import type { ListsStore } from "@/lib/lists-store";
import { applyListReorder } from "@/lib/lists-view-transition";

/** CSS.escape fallback for older/embedded engines (item ids are usually UUIDs). */
export function escapeCssId(value: string): string {
  if (typeof CSS !== "undefined" && typeof CSS.escape === "function") {
    return CSS.escape(value);
  }
  return value.replace(/["\\]/g, "\\$&");
}

function itemMenuTrigger(id: string): HTMLElement | null {
  const escaped = escapeCssId(id);
  return document.querySelector<HTMLElement>(
    `[data-item-menu-button="${escaped}"], [data-nested-item-menu-button="${escaped}"]`,
  );
}

/** Focus the new-item composer as the last-resort focus fallback. */
export function focusNewItem(): void {
  document
    .querySelector<HTMLTextAreaElement>('textarea[placeholder="Neues Element eingeben…"]')
    ?.focus();
}

/**
 * Move focus back to the row that owned the menu after it closes, or to a
 * neighbouring row after a delete. On touch the kebab is the control the menu
 * was opened from and the row itself is a poor focus target; on a pointer
 * device the row is better because it keeps the arrow-key flow working.
 */
export function focusItemTrigger(id: string | null): void {
  window.setTimeout(() => {
    if (id) {
      const escaped = escapeCssId(id);
      const trigger = itemMenuTrigger(id);
      const touchPointer = window.matchMedia("(hover: none)").matches;
      if (touchPointer && trigger && trigger.offsetParent !== null) {
        trigger.focus();
        return;
      }
      const row = document.querySelector<HTMLElement>(`[data-item-id="${escaped}"]`);
      if (row) {
        row.focus();
        return;
      }
      // Nested rows are not in the roving top-level tab order, so restore
      // focus to their kebab trigger instead of the next top-level row.
      const nestedRow = document.querySelector<HTMLElement>(
        `[data-nested-item="${escaped}"], [data-nested-list-item="${escaped}"]`,
      );
      if (nestedRow && trigger) {
        trigger.focus();
        return;
      }
    }
    focusNewItem();
  }, 0);
}

/** Restore focus to a nested row's kebab trigger (after a nested move/delete). */
export function focusNestedTrigger(id: string | null): void {
  window.setTimeout(() => {
    if (id) {
      const escaped = escapeCssId(id);
      const trigger =
        document.querySelector<HTMLElement>(`[data-nested-item-menu-button="${escaped}"]`) ??
        document.querySelector<HTMLElement>(`[data-item-menu-button="${escaped}"]`);
      if (trigger) {
        trigger.focus();
        return;
      }
    }
    focusNewItem();
  }, 0);
}

/** Re-focus the same move button in the moved top-level row. */
export function focusItemAction(id: string, label: "Nach oben" | "Nach unten"): void {
  window.setTimeout(() => {
    const escaped = escapeCssId(id);
    const row = document.querySelector<HTMLElement>(`[data-item-id="${escaped}"]`);
    const button = row?.querySelector<HTMLButtonElement>(
      `[data-item-actions] button[aria-label="${label}"]`,
    );
    if (button && button.getAttribute("aria-disabled") !== "true") {
      button.focus();
      return;
    }
    row?.focus();
  }, 0);
}

/** Focus a top-level row's kebab immediately (used before opening a dialog). */
export function focusItemKebabNow(id: string): void {
  const escaped = escapeCssId(id);
  const trigger = document.querySelector<HTMLElement>(
    `[data-item-menu-button="${escaped}"]`,
  );
  if (trigger) trigger.focus();
}

export function moveTopLevelItemWithFocus(
  store: ListsStore,
  id: string,
  direction: -1 | 1,
  focus: "action" | "trigger",
): void {
  store.closeItemMenu();
  const escaped = escapeCssId(id);
  const row = document.querySelector<HTMLElement>(`[data-item-id="${escaped}"]`);
  const container =
    row?.closest<HTMLElement>('[role="list"]') ??
    document.querySelector<HTMLElement>('[role="list"]');
  applyListReorder(container, () => {
    let moved = false;
    flushSync(() => {
      moved = store.moveItemVisible(id, direction);
    });
    if (!moved) return;
    if (focus === "action") {
      focusItemAction(id, direction < 0 ? "Nach oben" : "Nach unten");
    } else {
      focusItemTrigger(id);
    }
  });
}

export function deleteTopLevelItemWithFocus(
  store: ListsStore,
  id: string,
  onBeforeDelete?: (item: ListItem) => void,
): void {
  const snapshot = store.getSnapshot();
  const visible = buildVisibleItems(
    snapshot.items,
    {
      query: snapshot.view.query,
      status: snapshot.view.status,
      hideDone: snapshot.view.hideDone,
      sort: snapshot.view.sort,
      reverse: snapshot.view.reverse,
      shuffleOrder: snapshot.view.shuffleOrder,
    },
    snapshot.clock,
  );
  const index = visible.findIndex((item) => item.id === id);
  if (index === -1) {
    store.closeItemMenu();
    return;
  }
  const nextFocusId = visible[index + 1]?.id ?? visible[index - 1]?.id ?? null;
  onBeforeDelete?.(visible[index]!);
  store.closeItemMenu();
  store.deleteItem(id);
  focusItemTrigger(nextFocusId);
}

export function moveNestedItemWithFocus(
  store: ListsStore,
  id: string,
  direction: -1 | 1,
): void {
  store.closeItemMenu();
  const before = store.getSnapshot().items;
  store.moveNestedItem(id, direction);
  if (store.getSnapshot().items === before) return;
  focusNestedTrigger(id);
}

export function deleteNestedItemWithFocus(store: ListsStore, id: string): void {
  const snapshot = store.getSnapshot();
  const neighbors = findNestedItemNeighbors(snapshot.items, id);
  const nextFocusId = neighbors?.nextId ?? neighbors?.prevId ?? neighbors?.parentId ?? null;
  store.closeItemMenu();
  store.deleteNestedItem(id);
  focusNestedTrigger(nextFocusId);
}
