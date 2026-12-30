const ITEM_PRIORITIES = ["low", "medium", "high"] as const;

export type ItemPriority = (typeof ITEM_PRIORITIES)[number];

export const LIST_TITLE_MAX_LENGTH = 200;
export const LIST_DESCRIPTION_MAX_LENGTH = 500;
export const LIST_ITEM_LABEL_MAX_LENGTH = 2_000;
export const LIST_FILTER_MAX_LENGTH = 200;
export const MAX_LIST_NESTING_DEPTH = 5;

export const UNTITLED_LIST_LABEL = "Unbenannte Liste";

/** Display label for a list: trimmed title, else trimmed description, else fallback. */
export function listLabel(
  title: string,
  description: string,
  fallback: string = UNTITLED_LIST_LABEL,
): string {
  return title.trim() || description.trim() || fallback;
}

interface ListItemFields {
  label: string;
  /** Present only for a copied list snapshot; absent means a normal text item. */
  kind?: "list";
  done?: boolean;
  priority?: ItemPriority;
  due?: string;
  tags?: string[];
  updatedAt?: number;
}

export interface ListItem extends ListItemFields {
  id: string;
  /** Copied source-list item snapshot (present when `kind === "list"`). */
  items?: ListItem[];
}

export interface ListItemInput extends ListItemFields {
  id?: string;
  items?: ListItemInput[];
}

export interface ListRow {
  id: number;
  user_id: number | null;
  list: ListItem[];
  title: string;
  description: string;
  created_at: number;
  updated_at: number;
}

export interface ListSummary {
  id: number;
  title: string;
  description: string;
  updated_at: number;
  count: number;
  doneCount: number;
}

/** Client-facing list state used by the editor and JSON endpoints. */
export interface ListState {
  id: number;
  title: string;
  description: string;
  items: ListItem[];
  updated_at: number;
}

export interface ListPatchInput {
  title?: string;
  description?: string;
  items?: ListItemInput[];
}

export type ListStateInput = ListPatchInput;

const SIDEBAR_SORTS = ["recent", "name", "count"] as const;

export type SidebarSort = (typeof SIDEBAR_SORTS)[number];

export interface ListSummaryResult {
  data: ListSummary[];
  hasMore: boolean;
  offset: number;
  total: number;
}

export interface ListResult {
  data: ListRow[];
  hasMore: boolean;
  offset: number;
}

export function toListState(row: ListRow): ListState {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    items: row.list,
    updated_at: row.updated_at,
  };
}

export function isItemPriority(value: unknown): value is ItemPriority {
  return typeof value === "string" && (ITEM_PRIORITIES as readonly string[]).includes(value);
}

export function isSidebarSort(value: unknown): value is SidebarSort {
  return typeof value === "string" && (SIDEBAR_SORTS as readonly string[]).includes(value);
}
