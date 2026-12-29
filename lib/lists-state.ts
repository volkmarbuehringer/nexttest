import { parseIsoDateUtc } from "@/lib/client-validation";
import type { ItemPriority, ListItem } from "@/lib/list-types";

export type { ItemPriority, ListItem } from "@/lib/list-types";
export type SortMode = "manual" | "az" | "done" | "due" | "updated";

/** Nested list snapshots are containers, not tasks; inner text rows are tasks. */
export function isNestedListItem(
  item: Pick<ListItem, "kind"> | undefined | null,
): item is Pick<ListItem, "kind" | "items"> & { kind: "list" } {
  return item?.kind === "list";
}

export interface ListInitialState {
  id: number;
  title: string;
  description: string;
  items: ListItem[];
  updated_at: number;
}

export type UndoKind = "delete" | "clear" | "clearDone" | "deleteSelected" | "bulkDone" | "bulkOpen";

export interface ListConflictState {
  show: boolean;
  serverState: ListInitialState | null;
}

export function priorityLabel(p: ItemPriority): string {
  return p === "high" ? "Hoch" : p === "medium" ? "Mittel" : "Niedrig";
}

/** German label for a status tab, shared by the editor and the PDF export. */
export function statusFilterLabel(status: StatusFilter): string {
  return status === "open"
    ? "Offen"
    : status === "done"
      ? "Erledigt"
      : status === "overdue"
        ? "Überfällig"
        : "Alle";
}

/** German label for a view-only sort mode. */
export function sortModeLabel(mode: SortMode): string {
  return mode === "az"
    ? "A–Z"
    : mode === "done"
      ? "Nach Erledigt"
      : mode === "due"
        ? "Nach Fälligkeit"
        : mode === "updated"
          ? "Nach Änderung"
          : "Manuell";
}

/** Local calendar date key ("YYYY-MM-DD") for a due-date comparison. */
function localDateKey(date: Date): string {
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${m}-${d}`;
}

/**
 * Humanize a `due` date ("YYYY-MM-DD") for the badge: "heute" / "morgen" /
 * "überfällig", else a short "18.10." (with year when it differs from the
 * current one). Done items never read "überfällig".
 */
export function dueBadge(
  due: string,
  done = false,
  nowMs: number = Date.now(),
): { text: string; overdue: boolean } {
  if (parseIsoDateUtc(due) === null) return { text: due, overdue: false };
  const now = new Date(nowMs);
  const today = localDateKey(now);
  if (due < today && !done) return { text: "überfällig", overdue: true };
  if (due === today) return { text: "heute", overdue: false };
  const tomorrow = localDateKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));
  if (due === tomorrow) return { text: "morgen", overdue: false };
  const short = `${due.slice(8, 10)}.${due.slice(5, 7)}.`;
  return due.slice(0, 4) === today.slice(0, 4)
    ? { text: short, overdue: false }
    : { text: `${short}${due.slice(0, 4)}`, overdue: false };
}

/** Recursive copy used for undo snapshots and hydration. */
export function cloneItems(items: ListItem[]): ListItem[] {
  return items.map((item) => ({
    ...item,
    ...(Array.isArray(item.tags) ? { tags: [...item.tags] } : {}),
    ...(isNestedListItem(item) ? { items: cloneItems(item.items ?? []) } : {}),
  }));
}

export function createItem(label: string, id: string, now: number): ListItem {
  return { id, label: label.trim(), updatedAt: now };
}

export function addItem(items: ListItem[], item: ListItem): ListItem[] {
  return [...items, item];
}

export function deleteItemAt(items: ListItem[], index: number): ListItem[] {
  if (!items[index]) return items;
  return items.filter((_, i) => i !== index);
}

export function toggleDoneAt(items: ListItem[], index: number, now: number): ListItem[] {
  return items.map((item, i) =>
    i === index && !isNestedListItem(item)
      ? { ...item, done: !(item.done === true), updatedAt: now }
      : item,
  );
}

export function setDoneByIds(
  items: ListItem[],
  ids: ReadonlySet<string>,
  done: boolean,
  now: number,
): ListItem[] {
  return items.map((item) =>
    ids.has(item.id) && !isNestedListItem(item) ? { ...item, done, updatedAt: now } : item,
  );
}

export function toggleNestedItemDone(items: ListItem[], id: string, now: number): ListItem[] {
  let changed = false;
  function walk(list: ListItem[], depth: number): ListItem[] {
    let next: ListItem[] | null = null;
    for (let i = 0; i < list.length; i++) {
      const item = list[i]!;
      if (isNestedListItem(item)) {
        const children = item.items ?? [];
        const nextChildren = walk(children, depth + 1);
        if (nextChildren !== children) {
          next ??= list.slice();
          next[i] = { ...item, items: nextChildren, updatedAt: now };
        }
      } else if (depth > 0 && !changed && item.id === id) {
        changed = true;
        next ??= list.slice();
        next[i] = { ...item, done: !(item.done === true), updatedAt: now };
      }
    }
    return next ?? list;
  }
  const next = walk(items, 0);
  return changed ? next : items;
}

export function deleteNestedItem(items: ListItem[], id: string, now: number): ListItem[] {
  function walk(list: ListItem[], depth: number): ListItem[] {
    let next: ListItem[] | null = null;
    for (let i = 0; i < list.length; i++) {
      const item = list[i]!;
      if (depth > 0 && item.id === id) {
        next ??= list.slice(0, i);
        continue;
      }
      if (isNestedListItem(item)) {
        const children = item.items ?? [];
        const nextChildren = walk(children, depth + 1);
        if (nextChildren !== children) {
          next ??= list.slice(0, i);
          next.push({ ...item, items: nextChildren, updatedAt: now });
          continue;
        }
      }
      if (next) next.push(item);
    }
    return next ?? list;
  }
  return walk(items, 0);
}

export function moveNestedItem(
  items: ListItem[],
  id: string,
  direction: -1 | 1,
  now: number,
): ListItem[] {
  function walk(list: ListItem[], depth: number): ListItem[] {
    if (depth > 0) {
      const index = list.findIndex((item) => item.id === id);
      if (index !== -1) {
        const target = index + direction;
        if (target < 0 || target >= list.length) return list;
        const next = list.slice();
        [next[index], next[target]] = [next[target]!, next[index]!];
        return next;
      }
    }
    let next: ListItem[] | null = null;
    for (let i = 0; i < list.length; i++) {
      const item = list[i]!;
      if (!isNestedListItem(item)) continue;
      const children = item.items ?? [];
      const nextChildren = walk(children, depth + 1);
      if (nextChildren !== children) {
        next ??= list.slice();
        next[i] = { ...item, items: nextChildren, updatedAt: now };
      }
    }
    return next ?? list;
  }
  return walk(items, 0);
}

export function appendNestedItem(
  items: ListItem[],
  parentId: string,
  item: ListItem,
  now: number,
): ListItem[] {
  function walk(list: ListItem[]): ListItem[] {
    let next: ListItem[] | null = null;
    for (let i = 0; i < list.length; i++) {
      const entry = list[i]!;
      if (!isNestedListItem(entry)) continue;
      if (entry.id === parentId) {
        next ??= list.slice();
        next[i] = { ...entry, items: [...(entry.items ?? []), item], updatedAt: now };
        continue;
      }
      const children = entry.items ?? [];
      const nextChildren = walk(children);
      if (nextChildren !== children) {
        next ??= list.slice();
        next[i] = { ...entry, items: nextChildren, updatedAt: now };
      }
    }
    return next ?? list;
  }
  return walk(items);
}

export function editNestedItemLabel(
  items: ListItem[],
  id: string,
  label: string,
  now: number,
): ListItem[] {
  const trimmed = label.trim();
  if (!trimmed) return items;
  function walk(list: ListItem[], depth: number): ListItem[] {
    let next: ListItem[] | null = null;
    for (let i = 0; i < list.length; i++) {
      const item = list[i]!;
      if (depth > 0 && !isNestedListItem(item) && item.id === id) {
        next ??= list.slice();
        next[i] = { ...item, label: trimmed, updatedAt: now };
        continue;
      }
      if (isNestedListItem(item)) {
        const children = item.items ?? [];
        const nextChildren = walk(children, depth + 1);
        if (nextChildren !== children) {
          next ??= list.slice();
          next[i] = { ...item, items: nextChildren, updatedAt: now };
        }
      }
    }
    return next ?? list;
  }
  return walk(items, 0);
}

export function findNestedItemLabel(items: ListItem[], id: string): string | null {
  function walk(list: ListItem[], depth: number): string | null {
    for (const item of list) {
      if (depth > 0 && !isNestedListItem(item) && item.id === id) return item.label;
      if (isNestedListItem(item)) {
        const found = walk(item.items ?? [], depth + 1);
        if (found !== null) return found;
      }
    }
    return null;
  }
  return walk(items, 0);
}

export function findNestedItemNeighbors(
  items: ListItem[],
  id: string,
): { parentId: string | null; prevId: string | null; nextId: string | null } | null {
  let found: { parentId: string | null; prevId: string | null; nextId: string | null } | null = null;
  function walk(list: ListItem[], depth: number, parentId: string | null): void {
    if (found) return;
    if (depth > 0) {
      const index = list.findIndex((item) => item.id === id);
      if (index !== -1) {
        found = {
          parentId,
          prevId: list[index - 1]?.id ?? null,
          nextId: list[index + 1]?.id ?? null,
        };
        return;
      }
    }
    for (const item of list) {
      if (!isNestedListItem(item)) continue;
      walk(item.items ?? [], depth + 1, item.id);
      if (found) return;
    }
  }
  walk(items, 0, null);
  return found;
}

export function reverseItems(items: ListItem[]): ListItem[] {
  return items.toReversed();
}

export function shuffleItems(items: ListItem[], rand: () => number = Math.random): ListItem[] {
  const next = [...items];
  for (let i = next.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [next[i], next[j]] = [next[j]!, next[i]!];
  }
  return next;
}

export function sortItems(items: ListItem[], mode: SortMode): ListItem[] {
  const next = [...items];
  switch (mode) {
    case "az":
      next.sort((a, b) => a.label.localeCompare(b.label, "de"));
      break;
    case "done":
      next.sort((a, b) => (a.done === true ? 1 : 0) - (b.done === true ? 1 : 0));
      break;
    case "updated":
      next.sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
      break;
    case "due":
      next.sort((a, b) => {
        if (!a.due && !b.due) return 0;
        if (!a.due) return 1;
        if (!b.due) return -1;
        return a.due < b.due ? -1 : a.due > b.due ? 1 : 0;
      });
      break;
    case "manual":
      break;
  }
  return next;
}

export type StatusFilter = "all" | "open" | "done" | "overdue";

export interface StatusCounts {
  all: number;
  open: number;
  done: number;
  overdue: number;
}

export function isOverdueItem(
  item: ListItem,
  todayKey: string = localDateKey(new Date()),
): boolean {
  return (
    item.done !== true &&
    typeof item.due === "string" &&
    parseIsoDateUtc(item.due) !== null &&
    item.due < todayKey
  );
}

export function filterItemsByStatus(
  items: ListItem[],
  status: StatusFilter,
  hideDone = false,
  nowMs: number = Date.now(),
): ListItem[] {
  const today = localDateKey(new Date(nowMs));
  switch (status) {
    case "done":
      return items.filter((item) => item.done === true);
    case "overdue":
      return items.filter((item) => isOverdueItem(item, today));
    case "open":
      return items.filter((item) => item.done !== true);
    case "all":
      return hideDone ? items.filter((item) => item.done !== true) : items;
    default:
      return items;
  }
}

export function countItemsByStatus(items: ListItem[], nowMs: number = Date.now()): StatusCounts {
  const today = localDateKey(new Date(nowMs));
  const counts: StatusCounts = { all: items.length, open: 0, done: 0, overdue: 0 };
  for (const item of items) {
    if (item.done === true) {
      counts.done++;
    } else {
      counts.open++;
      if (isOverdueItem(item, today)) counts.overdue++;
    }
  }
  return counts;
}

interface ViewOrderOptions {
  reverse?: boolean;
  shuffleOrder?: readonly string[] | null;
}

export function orderViewItems(
  items: ListItem[],
  mode: SortMode,
  options: ViewOrderOptions = {},
): ListItem[] {
  let next: ListItem[];
  const shuffleOrder = options.shuffleOrder;
  if (shuffleOrder && shuffleOrder.length > 0) {
    const rank = new Map(shuffleOrder.map((id, index) => [id, index]));
    next = items.toSorted(
      (a, b) =>
        (rank.get(a.id) ?? Number.MAX_SAFE_INTEGER) -
        (rank.get(b.id) ?? Number.MAX_SAFE_INTEGER),
    );
  } else {
    next = sortItems(items, mode);
  }
  return options.reverse ? reverseItems(next) : next;
}

interface ItemViewOptions extends ViewOrderOptions {
  query?: string;
  status?: StatusFilter;
  hideDone?: boolean;
  sort?: SortMode;
}

export function buildVisibleItems(
  items: ListItem[],
  options: ItemViewOptions = {},
  nowMs: number = Date.now(),
): ListItem[] {
  let filtered = filterItems(items, options.query ?? "");
  filtered = filterItemsByStatus(
    filtered,
    options.status ?? "all",
    options.hideDone ?? false,
    nowMs,
  );
  return orderViewItems(filtered, options.sort ?? "manual", {
    reverse: options.reverse ?? false,
    shuffleOrder: options.shuffleOrder ?? null,
  });
}

export function clearDoneItems(items: ListItem[]): { items: ListItem[]; removedIds: string[] } {
  const removedIds = items
    .filter((item) => !isNestedListItem(item) && item.done === true)
    .map((item) => item.id);
  return {
    items: items.filter((item) => isNestedListItem(item) || item.done !== true),
    removedIds,
  };
}

export function removeItemsByIds(
  items: ListItem[],
  ids: ReadonlySet<string>,
): { items: ListItem[]; removed: ListItem[] } {
  const removed = items.filter((item) => ids.has(item.id));
  return { items: items.filter((item) => !ids.has(item.id)), removed };
}

export function toggleSelected(selected: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(selected);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

export function toggleAllVisible(selected: ReadonlySet<string>, visibleIds: string[]): Set<string> {
  const all = visibleIds.length > 0 && visibleIds.every((id) => selected.has(id));
  const next = new Set(selected);
  if (all) {
    for (const id of visibleIds) next.delete(id);
  } else {
    for (const id of visibleIds) next.add(id);
  }
  return next;
}

export interface ItemEdit {
  label: string;
  priority: "" | ItemPriority;
  due: string;
  tags: string;
}

export function editItemFields(item: ListItem, edit: ItemEdit, now: number): ListItem {
  if (isNestedListItem(item)) return item;
  // Keep the original row (including done and unknown fields) and only touch
  // the fields the editor owns; emptied metadata is deleted, not stored empty.
  const next: ListItem = { ...item, label: edit.label.trim(), updatedAt: now };
  if (edit.priority) next.priority = edit.priority;
  else delete next.priority;
  if (edit.due.trim()) next.due = edit.due.trim();
  else delete next.due;
  const tags = [
    ...new Set(
      edit.tags
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean),
    ),
  ];
  if (tags.length > 0) next.tags = tags;
  else delete next.tags;
  return next;
}

export function itemsFingerprint(items: ListItem[]): string {
  return JSON.stringify(items);
}

export function parseItemsFingerprint(fingerprint: string): ListItem[] {
  return JSON.parse(fingerprint) as ListItem[];
}

export function filterItems(items: ListItem[], query: string): ListItem[] {
  const q = query.trim().toLowerCase();
  if (!q) return items;
  return items.filter(
    (item) =>
      item.label.toLowerCase().includes(q) ||
      (item.tags ?? []).some((t) => t.toLowerCase().includes(q)),
  );
}

export function distinctTags(items: ListItem[]): string[] {
  return [...new Set(items.flatMap((item) => item.tags ?? []))];
}

export function currentTagToken(value: string): string {
  return value.slice(value.lastIndexOf(",") + 1).trim();
}

export function replaceCurrentTag(value: string, tag: string): string {
  const comma = value.lastIndexOf(",");
  const head = comma === -1 ? "" : value.slice(0, comma + 1);
  const token = comma === -1 ? value : value.slice(comma + 1);
  const leading = token.slice(0, token.length - token.trimStart().length);
  const prefix = head ? head + (head.endsWith(" ") ? "" : " ") : leading;
  return `${prefix}${tag}, `;
}
