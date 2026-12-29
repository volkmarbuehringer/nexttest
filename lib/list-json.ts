import {
  isItemPriority,
  MAX_LIST_NESTING_DEPTH,
  type ListItem,
  type ListItemInput,
} from "@/lib/list-types";

/**
 * Tolerant projection for the JSONB `lists.list` column.
 *
 * Stored payloads are user data: they can be a JSON string, an object, or an
 * array containing non-object elements. Reads narrow to a usable item array
 * instead of failing the whole row; writes normalize through
 * `normalizeListItems` in `lib/list-validation.ts`.
 */
export function toListItems(value: unknown): ListItem[] {
  return toListItemsAtDepth(value, 0);
}

function toListItemsAtDepth(value: unknown, depth: number): ListItem[] {
  let candidate = value;
  while (typeof candidate === "string") {
    try {
      candidate = JSON.parse(candidate);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(candidate)) {
    return [];
  }

  const items: ListItem[] = [];
  for (const raw of candidate) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      continue;
    }
    const item = raw as Record<string, unknown>;
    const id = typeof item.id === "string" ? item.id : "";
    const label = typeof item.label === "string" ? item.label : "";
    const updatedAt =
      typeof item.updatedAt === "number" && Number.isFinite(item.updatedAt)
        ? item.updatedAt
        : undefined;

    if (item.kind === "list") {
      items.push({
        id,
        label,
        kind: "list",
        items: depth < MAX_LIST_NESTING_DEPTH ? toListItemsAtDepth(item.items, depth + 1) : [],
        ...(updatedAt !== undefined ? { updatedAt } : {}),
      });
      continue;
    }

    const tags = Array.isArray(item.tags)
      ? item.tags.filter((tag): tag is string => typeof tag === "string")
      : [];
    items.push({
      id,
      label,
      ...(typeof item.done === "boolean" ? { done: item.done } : {}),
      ...(isItemPriority(item.priority) ? { priority: item.priority } : {}),
      ...(typeof item.due === "string" && item.due.length > 0 ? { due: item.due } : {}),
      ...(tags.length > 0 ? { tags } : {}),
      ...(updatedAt !== undefined ? { updatedAt } : {}),
    });
  }
  return items;
}

/**
 * Guard the `list` JSONB column for reads used in SQL expressions/filters.
 * `column` is always an internal column reference, never user input.
 */
export function listItemsArraySql(column: string): string {
  return `CASE WHEN jsonb_typeof(${column}) = 'array' THEN ${column} ELSE '[]'::jsonb END`;
}

/** Deep-copy a stored item with fresh ids at every nesting level. */
export function cloneItemWithFreshId(item: ListItem): ListItem {
  if (item.kind === "list") {
    return {
      id: crypto.randomUUID(),
      label: item.label,
      kind: "list",
      items: (item.items ?? []).map(cloneItemWithFreshId),
      ...(typeof item.updatedAt === "number" && Number.isFinite(item.updatedAt)
        ? { updatedAt: item.updatedAt }
        : {}),
    };
  }
  return {
    id: crypto.randomUUID(),
    label: item.label,
    ...(typeof item.done === "boolean" ? { done: item.done } : {}),
    ...(item.priority != null ? { priority: item.priority } : {}),
    ...(typeof item.due === "string" && item.due.length > 0 ? { due: item.due } : {}),
    ...(Array.isArray(item.tags) && item.tags.length > 0 ? { tags: [...item.tags] } : {}),
    ...(typeof item.updatedAt === "number" && Number.isFinite(item.updatedAt)
      ? { updatedAt: item.updatedAt }
      : {}),
  };
}

/**
 * Assign stable ids to incoming items and drop empty/unset metadata so stored
 * JSONB stays clean and deterministic. Nested snapshots recurse with the same
 * depth cap used by the reader.
 */
export function normalizeListItems(items: ListItemInput[], depth = 0): ListItem[] {
  return items.map((item) => {
    const id =
      typeof item.id === "string" && item.id.length > 0 ? item.id : crypto.randomUUID();
    if (item.kind === "list") {
      return {
        id,
        label: item.label,
        kind: "list",
        items:
          depth < MAX_LIST_NESTING_DEPTH
            ? normalizeListItems(Array.isArray(item.items) ? item.items : [], depth + 1)
            : [],
        ...(typeof item.updatedAt === "number" && Number.isFinite(item.updatedAt)
          ? { updatedAt: item.updatedAt }
          : {}),
      };
    }
    return {
      id,
      label: item.label,
      ...(typeof item.done === "boolean" ? { done: item.done } : {}),
      ...(item.priority != null ? { priority: item.priority } : {}),
      ...(typeof item.due === "string" && item.due.length > 0 ? { due: item.due } : {}),
      ...(Array.isArray(item.tags) && item.tags.length > 0 ? { tags: item.tags } : {}),
      ...(typeof item.updatedAt === "number" && Number.isFinite(item.updatedAt)
        ? { updatedAt: item.updatedAt }
        : {}),
    };
  });
}
