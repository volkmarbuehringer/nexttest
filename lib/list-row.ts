import "server-only";
import type { PoolClient } from "pg";
import { toListItems } from "@/lib/list-json";
import type { ListRow } from "@/lib/list-types";

export const LIST_COLUMNS = "id, user_id, list, title, description, created_at, updated_at";

export type ListDbRow = {
  id: number;
  user_id: number | null;
  list: unknown;
  title: string | null;
  description: string | null;
  created_at: string | number;
  updated_at: string | number;
};

/** Convert a pg row into the typed list row, tolerating malformed JSON payloads. */
export function parseListRow(row: ListDbRow): ListRow {
  return {
    id: Number(row.id),
    user_id: row.user_id === null || row.user_id === undefined ? null : Number(row.user_id),
    list: toListItems(row.list),
    title: String(row.title ?? ""),
    description: String(row.description ?? ""),
    created_at: Number(row.created_at),
    updated_at: Number(row.updated_at),
  };
}

/** Values + owner predicate for a single-id query ($1 = id, $2 = owner when scoped). */
export function listOwnerScope(
  id: number,
  scopeUserId?: number,
): { values: unknown[]; ownerClause: string } {
  const values: unknown[] = [id];
  if (scopeUserId === undefined) {
    return { values, ownerClause: "" };
  }
  values.push(scopeUserId);
  return { values, ownerClause: " AND user_id = $2" };
}

/** Lock one active list row and return it parsed, or null when missing/deleted/out of scope. */
export async function lockListRow(
  client: PoolClient,
  id: number,
  scopeUserId?: number,
): Promise<ListRow | null> {
  const { values, ownerClause } = listOwnerScope(id, scopeUserId);
  const result = await client.query<ListDbRow>(
    `SELECT ${LIST_COLUMNS}
     FROM lists
     WHERE id = $1${ownerClause} AND deleted_at IS NULL
     FOR UPDATE`,
    values,
  );
  const row = result.rows[0];
  return row ? parseListRow(row) : null;
}

/**
 * Lock the requested active rows in deterministic id order and return them
 * keyed by id. Returns null if any id is missing, deleted, or outside the
 * caller's owner scope. Must be called inside a transaction.
 */
export async function lockListRows(
  client: PoolClient,
  ids: readonly number[],
  scopeUserId?: number,
): Promise<Map<number, ListRow> | null> {
  const rows = new Map<number, ListRow>();
  const sortedIds = [...new Set(ids)].toSorted((a, b) => a - b);
  for (const id of sortedIds) {
    const row = await lockListRow(client, id, scopeUserId);
    if (!row) {
      return null;
    }
    rows.set(id, row);
  }
  return rows;
}

/** Update one list's item array inside a transaction and return the new row. */
export async function updateListItems(
  client: PoolClient,
  id: number,
  items: ListRow["list"],
  updatedAt: number,
): Promise<ListRow | null> {
  const result = await client.query<ListDbRow>(
    `UPDATE lists
     SET list = $1::jsonb, updated_at = $2
     WHERE id = $3 AND deleted_at IS NULL
     RETURNING ${LIST_COLUMNS}`,
    [JSON.stringify(items), updatedAt, id],
  );
  const row = result.rows[0];
  return row ? parseListRow(row) : null;
}
