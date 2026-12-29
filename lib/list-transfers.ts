import "server-only";
import { withTransaction } from "@/lib/db";
import { cloneItemWithFreshId } from "@/lib/list-json";
import { lockListRows, updateListItems } from "@/lib/list-row";
import {
  LIST_ITEM_LABEL_MAX_LENGTH,
  UNTITLED_LIST_LABEL,
  type ListItem,
  type ListRow,
} from "@/lib/list-types";

interface PreconditionOptions {
  expectedUpdatedAt?: number | undefined;
}

export type MergeResult =
  | { ok: true; target: ListRow }
  | { ok: false; reason: "not_found" }
  | { ok: false; reason: "conflict"; current: ListRow }
  | { ok: false; reason: "same_list" }
  | { ok: false; reason: "empty_source" };

export type CopyItemsResult =
  | { ok: true; target: ListRow; copied: number }
  | { ok: false; reason: "not_found" }
  | { ok: false; reason: "conflict"; current: ListRow }
  | { ok: false; reason: "same_list" }
  | { ok: false; reason: "item_not_found" };

export type InsertListResult =
  | { ok: true; target: ListRow }
  | { ok: false; reason: "not_found" }
  | { ok: false; reason: "conflict"; current: ListRow }
  | { ok: false; reason: "same_list" }
  | { ok: false; reason: "empty_source" };

export type MoveResult =
  | { ok: true; source: ListRow; target: ListRow }
  | { ok: false; reason: "not_found" }
  | { ok: false; reason: "conflict"; current: ListRow }
  | { ok: false; reason: "same_list" }
  | { ok: false; reason: "item_not_found" };

export type MoveItemsResult =
  | { ok: true; source: ListRow; target: ListRow; moved: number }
  | { ok: false; reason: "not_found" }
  | { ok: false; reason: "conflict"; current: ListRow }
  | { ok: false; reason: "same_list" }
  | { ok: false; reason: "item_not_found" };

function nextStamp(...rows: readonly ListRow[]): number {
  return Math.max(Date.now(), ...rows.map((row) => row.updated_at + 1));
}

async function writeItems(
  client: Parameters<typeof updateListItems>[0],
  id: number,
  items: ListItem[],
  updatedAt: number,
): Promise<ListRow> {
  const updated = await updateListItems(client, id, items, updatedAt);
  if (!updated) {
    throw new Error(`Locked list ${id} disappeared during update.`);
  }
  return updated;
}

/**
 * Copy every item of the source list into the target list, appended after the
 * target's items. Source is untouched; copies get fresh ids. The If-Match
 * precondition applies to the source row.
 */
export async function mergeListIntoList(
  sourceId: number,
  targetId: number,
  scopeUserId?: number,
  options: PreconditionOptions = {},
): Promise<MergeResult> {
  if (sourceId === targetId) {
    return { ok: false, reason: "same_list" };
  }
  return withTransaction(async (client) => {
    const locked = await lockListRows(client, [sourceId, targetId], scopeUserId);
    if (!locked) {
      return { ok: false, reason: "not_found" } as const;
    }
    const source = locked.get(sourceId)!;
    const target = locked.get(targetId)!;
    if (options.expectedUpdatedAt !== undefined && source.updated_at !== options.expectedUpdatedAt) {
      return { ok: false, reason: "conflict", current: source } as const;
    }
    if (source.list.length === 0) {
      return { ok: false, reason: "empty_source" } as const;
    }
    const copied = source.list.map(cloneItemWithFreshId);
    const updatedTarget = await writeItems(
      client,
      targetId,
      [...target.list, ...copied],
      nextStamp(source, target),
    );
    return { ok: true, target: updatedTarget } as const;
  });
}

/**
 * Copy only the identified items from the source list into the target list,
 * preserving source order and assigning fresh ids. Every requested id must
 * exist. The If-Match precondition applies to the source row.
 */
export async function copyItemsToList(
  sourceId: number,
  targetId: number,
  itemIds: readonly string[],
  scopeUserId?: number,
  options: PreconditionOptions = {},
): Promise<CopyItemsResult> {
  if (sourceId === targetId) {
    return { ok: false, reason: "same_list" };
  }
  const wanted = new Set(itemIds);
  return withTransaction(async (client) => {
    const locked = await lockListRows(client, [sourceId, targetId], scopeUserId);
    if (!locked) {
      return { ok: false, reason: "not_found" } as const;
    }
    const source = locked.get(sourceId)!;
    const target = locked.get(targetId)!;
    if (options.expectedUpdatedAt !== undefined && source.updated_at !== options.expectedUpdatedAt) {
      return { ok: false, reason: "conflict", current: source } as const;
    }
    const selected = source.list.filter((item) => wanted.has(item.id));
    if (wanted.size === 0 || selected.length !== wanted.size) {
      return { ok: false, reason: "item_not_found" } as const;
    }
    const copied = selected.map(cloneItemWithFreshId);
    const updatedTarget = await writeItems(
      client,
      targetId,
      [...target.list, ...copied],
      nextStamp(source, target),
    );
    return { ok: true, target: updatedTarget, copied: copied.length } as const;
  });
}

/**
 * Append a snapshot copy of the source list's items as one nested list item
 * on the target list. The source is untouched; the If-Match precondition
 * applies to the target row.
 */
export async function insertListIntoList(
  targetId: number,
  sourceId: number,
  scopeUserId?: number,
  options: PreconditionOptions = {},
): Promise<InsertListResult> {
  if (targetId === sourceId) {
    return { ok: false, reason: "same_list" };
  }
  return withTransaction(async (client) => {
    const locked = await lockListRows(client, [targetId, sourceId], scopeUserId);
    if (!locked) {
      return { ok: false, reason: "not_found" } as const;
    }
    const target = locked.get(targetId)!;
    const source = locked.get(sourceId)!;
    if (options.expectedUpdatedAt !== undefined && target.updated_at !== options.expectedUpdatedAt) {
      return { ok: false, reason: "conflict", current: target } as const;
    }
    if (source.list.length === 0) {
      return { ok: false, reason: "empty_source" } as const;
    }
    const now = nextStamp(target, source);
    const label = (
      source.title.trim() ||
      source.description.trim() ||
      `${UNTITLED_LIST_LABEL} (#${sourceId})`
    ).slice(0, LIST_ITEM_LABEL_MAX_LENGTH);
    const snapshot: ListItem = {
      id: crypto.randomUUID(),
      label,
      kind: "list",
      items: source.list.map(cloneItemWithFreshId),
      updatedAt: now,
    };
    const updatedTarget = await writeItems(client, targetId, [...target.list, snapshot], now);
    return { ok: true, target: updatedTarget } as const;
  });
}

/**
 * Move several identified items from the source list into the target list in
 * one transaction. Every requested id must exist. The If-Match precondition
 * applies to the source row.
 */
export async function moveItemsBetweenLists(
  sourceId: number,
  targetId: number,
  itemIds: readonly string[],
  scopeUserId?: number,
  options: PreconditionOptions = {},
): Promise<MoveItemsResult> {
  if (sourceId === targetId) {
    return { ok: false, reason: "same_list" };
  }
  const wanted = new Set(itemIds);
  if (wanted.size === 0) {
    return { ok: false, reason: "item_not_found" };
  }
  return withTransaction(async (client) => {
    const locked = await lockListRows(client, [sourceId, targetId], scopeUserId);
    if (!locked) {
      return { ok: false, reason: "not_found" } as const;
    }
    const source = locked.get(sourceId)!;
    const target = locked.get(targetId)!;
    if (options.expectedUpdatedAt !== undefined && source.updated_at !== options.expectedUpdatedAt) {
      return { ok: false, reason: "conflict", current: source } as const;
    }
    const selected = source.list.filter((item) => wanted.has(item.id));
    if (selected.length !== wanted.size) {
      return { ok: false, reason: "item_not_found" } as const;
    }
    const nextSource = source.list.filter((item) => !wanted.has(item.id));
    const now = nextStamp(source, target);
    const updatedSource = await writeItems(client, sourceId, nextSource, now);
    const updatedTarget = await writeItems(client, targetId, [...target.list, ...selected], now);
    return { ok: true, source: updatedSource, target: updatedTarget, moved: selected.length } as const;
  });
}

/**
 * Move one item from the source list into the target list, appended at the
 * end. Moving the last item is allowed. The If-Match precondition applies to
 * the source row.
 */
export async function moveItemBetweenLists(
  sourceId: number,
  targetId: number,
  itemId: string,
  scopeUserId?: number,
  options: PreconditionOptions = {},
): Promise<MoveResult> {
  if (sourceId === targetId) {
    return { ok: false, reason: "same_list" };
  }
  return withTransaction(async (client) => {
    const locked = await lockListRows(client, [sourceId, targetId], scopeUserId);
    if (!locked) {
      return { ok: false, reason: "not_found" } as const;
    }
    const source = locked.get(sourceId)!;
    const target = locked.get(targetId)!;
    if (options.expectedUpdatedAt !== undefined && source.updated_at !== options.expectedUpdatedAt) {
      return { ok: false, reason: "conflict", current: source } as const;
    }
    const index = source.list.findIndex((item) => item.id === itemId);
    if (index === -1) {
      return { ok: false, reason: "item_not_found" } as const;
    }
    const item = source.list[index]!;
    const nextSource = [...source.list];
    nextSource.splice(index, 1);
    const now = nextStamp(source, target);
    const updatedSource = await writeItems(client, sourceId, nextSource, now);
    const updatedTarget = await writeItems(client, targetId, [...target.list, item], now);
    return { ok: true, source: updatedSource, target: updatedTarget } as const;
  });
}
