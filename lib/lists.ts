import "server-only";
import { withTransaction } from "@/lib/db";
import { cloneItemWithFreshId, listItemsArraySql, normalizeListItems } from "@/lib/list-json";
import {
  buildListSearchPattern,
  parseLimitParam,
  parseOffsetParam,
  parseSidebarSort,
} from "@/lib/list-params";
import { LIST_COLUMNS, parseListRow, type ListDbRow } from "@/lib/list-row";
import type {
  ListPatchInput,
  ListResult,
  ListRow,
  ListStateInput,
  ListSummary,
  ListSummaryResult,
  SidebarSort,
} from "@/lib/list-types";
import { getPool } from "@/lib/db";

const LIST_EXPR = listItemsArraySql("list");

interface SummaryDbRow {
  id: number;
  title: string | null;
  description: string | null;
  updated_at: string | number;
  item_count: string | number;
  done_count: string | number;
}

interface WhereClause {
  sql: string;
  values: unknown[];
}

function normalizeLimit(value: number | undefined): number {
  if (value === undefined) return 20;
  return parseLimitParam(String(value), 20, 100);
}

function normalizeOffset(value: number | undefined): number {
  if (value === undefined) return 0;
  return parseOffsetParam(String(value));
}

function normalizeSort(value: string | undefined): SidebarSort {
  return parseSidebarSort(value);
}

function toSummary(row: SummaryDbRow): ListSummary {
  return {
    id: Number(row.id),
    title: String(row.title ?? ""),
    description: String(row.description ?? ""),
    updated_at: Number(row.updated_at),
    count: Number(row.item_count),
    doneCount: Number(row.done_count),
  };
}

function buildWhere(options: { filter?: string }, scopeUserId?: number): WhereClause {
  const pattern = buildListSearchPattern(options.filter);
  const values: unknown[] = [];
  const conditions: string[] = ["deleted_at IS NULL"];

  if (pattern) {
    values.push(pattern);
    const p = `$${values.length}`;
    conditions.push(
      `(title ILIKE ${p} ESCAPE '\\' OR description ILIKE ${p} ESCAPE '\\' OR EXISTS (
         SELECT 1 FROM jsonb_array_elements(${LIST_EXPR}) item
         WHERE item->>'label' ILIKE ${p} ESCAPE '\\'
       ))`,
    );
  }
  if (scopeUserId !== undefined) {
    values.push(scopeUserId);
    conditions.push(`user_id = $${values.length}`);
  }
  return { sql: `WHERE ${conditions.join(" AND ")}`, values };
}

const SUMMARY_SELECT = `SELECT id, title, description, updated_at,
       COALESCE(jsonb_array_length(${LIST_EXPR}), 0) AS item_count,
       COALESCE((
         SELECT count(*) FROM jsonb_array_elements(${LIST_EXPR}) e
         WHERE e->>'done' = 'true'
       ), 0) AS done_count
    FROM lists`;

const SUMMARY_ORDER: Record<SidebarSort, string> = {
  recent: "updated_at DESC, id DESC",
  name: "LOWER(COALESCE(NULLIF(title, ''), NULLIF(description, ''), '')) ASC, id ASC",
  count: "item_count DESC, updated_at DESC, id DESC",
};

/** Full-row paginated list search (legacy/API view, newest-created first). */
export async function getAllLists(
  options: { offset?: number; limit?: number; filter?: string } = {},
  scopeUserId?: number,
): Promise<ListResult> {
  const offset = normalizeOffset(options.offset);
  const limit = normalizeLimit(options.limit);
  const where = buildWhere(options, scopeUserId);
  const values = [...where.values, limit + 1, offset];
  const limitPlaceholder = `$${values.length - 1}`;
  const offsetPlaceholder = `$${values.length}`;
  const result = await getPool().query<ListDbRow>(
    `SELECT ${LIST_COLUMNS}
     FROM lists
     ${where.sql}
     ORDER BY created_at DESC, id DESC
     LIMIT ${limitPlaceholder} OFFSET ${offsetPlaceholder}`,
    values,
  );
  const rows = result.rows.map(parseListRow);
  const hasMore = rows.length > limit;
  if (hasMore) rows.pop();
  return { data: rows, hasMore, offset };
}

/** Lean sidebar summaries with SQL-computed item/done counts. */
export async function getListSummaries(
  options: {
    offset?: number;
    limit?: number;
    filter?: string;
    sort?: string;
  } = {},
  scopeUserId?: number,
): Promise<ListSummaryResult> {
  const offset = normalizeOffset(options.offset);
  const limit = normalizeLimit(options.limit);
  const sort = normalizeSort(options.sort);
  const where = buildWhere(options, scopeUserId);
  const values = [...where.values, limit + 1, offset];
  const limitPlaceholder = `$${values.length - 1}`;
  const offsetPlaceholder = `$${values.length}`;

  const [rowsResult, countResult] = await Promise.all([
    getPool().query<SummaryDbRow>(
      `${SUMMARY_SELECT}
       ${where.sql}
       ORDER BY ${SUMMARY_ORDER[sort]}
       LIMIT ${limitPlaceholder} OFFSET ${offsetPlaceholder}`,
      values,
    ),
    getPool().query<{ total: number }>(
      `SELECT COUNT(*)::int AS total FROM lists ${where.sql}`,
      where.values,
    ),
  ]);

  const data = rowsResult.rows.map(toSummary);
  const hasMore = data.length > limit;
  if (hasMore) data.pop();
  return {
    data,
    hasMore,
    offset,
    total: countResult.rows[0]?.total ?? 0,
  };
}

export async function getListSummariesByIds(
  ids: readonly number[],
  scopeUserId?: number,
): Promise<ListSummary[]> {
  const cleanIds = [...new Set(ids.filter((id) => Number.isInteger(id) && id >= 1))].slice(
    0,
    100,
  );
  if (cleanIds.length === 0) {
    return [];
  }
  const values: unknown[] = [cleanIds];
  let ownerClause = "";
  if (scopeUserId !== undefined) {
    values.push(scopeUserId);
    ownerClause = " AND user_id = $2";
  }
  const result = await getPool().query<SummaryDbRow>(
    `${SUMMARY_SELECT}
     WHERE id = ANY($1::integer[]) AND deleted_at IS NULL${ownerClause}
     ORDER BY array_position($1::integer[], id)`,
    values,
  );
  return result.rows.map(toSummary);
}

export async function getListById(
  id: number,
  scopeUserId?: number,
): Promise<ListRow | null> {
  if (!Number.isInteger(id) || id < 1) {
    return null;
  }
  const values: unknown[] = [id];
  let ownerClause = "";
  if (scopeUserId !== undefined) {
    values.push(scopeUserId);
    ownerClause = " AND user_id = $2";
  }
  const result = await getPool().query<ListDbRow>(
    `SELECT ${LIST_COLUMNS}
     FROM lists
     WHERE id = $1${ownerClause} AND deleted_at IS NULL`,
    values,
  );
  const row = result.rows[0];
  return row ? parseListRow(row) : null;
}

export async function createList(
  input: ListStateInput,
  ownerId?: number,
): Promise<ListRow> {
  const now = Date.now();
  const items = normalizeListItems(input.items ?? []);
  const title = (input.title ?? "").trim();
  const description = (input.description ?? "").trim();
  const result = await getPool().query<ListDbRow>(
    `INSERT INTO lists (list, title, description, user_id, created_at, updated_at)
     VALUES ($1::jsonb, $2, $3, $4, $5, $6)
     RETURNING ${LIST_COLUMNS}`,
    [JSON.stringify(items), title, description, ownerId ?? null, now, now],
  );
  const row = result.rows[0];
  if (!row) {
    throw new Error("The list could not be created.");
  }
  return parseListRow(row);
}

export type PatchListResult =
  | { ok: true; row: ListRow }
  | { ok: false; reason: "not_found" }
  | { ok: false; reason: "conflict"; current: ListRow };

export async function patchList(
  id: number,
  partial: ListPatchInput,
  scopeUserId?: number,
  options: { expectedUpdatedAt?: number } = {},
): Promise<PatchListResult> {
  if (!Number.isInteger(id) || id < 1) {
    return { ok: false, reason: "not_found" };
  }
  return withTransaction(async (client) => {
    const lockValues: unknown[] = [id];
    let ownerClause = "";
    if (scopeUserId !== undefined) {
      lockValues.push(scopeUserId);
      ownerClause = " AND user_id = $2";
    }
    const lockedResult = await client.query<ListDbRow>(
      `SELECT ${LIST_COLUMNS}
       FROM lists
       WHERE id = $1${ownerClause} AND deleted_at IS NULL
       FOR UPDATE`,
      lockValues,
    );
    const lockedRow = lockedResult.rows[0];
    if (!lockedRow) {
      return { ok: false, reason: "not_found" } as const;
    }
    const current = parseListRow(lockedRow);
    if (
      options.expectedUpdatedAt !== undefined &&
      current.updated_at !== options.expectedUpdatedAt
    ) {
      return { ok: false, reason: "conflict", current } as const;
    }

    const assignments: string[] = [];
    const values: unknown[] = [];
    if (partial.title !== undefined) {
      values.push(partial.title.trim());
      assignments.push(`title = $${values.length}`);
    }
    if (partial.description !== undefined) {
      values.push(partial.description.trim());
      assignments.push(`description = $${values.length}`);
    }
    if (partial.items !== undefined) {
      values.push(JSON.stringify(normalizeListItems(partial.items)));
      assignments.push(`list = $${values.length}::jsonb`);
    }
    values.push(Math.max(Date.now(), current.updated_at + 1));
    assignments.push(`updated_at = $${values.length}`);

    values.push(id);
    const idPlaceholder = `$${values.length}`;
    let updateOwnerClause = "";
    if (scopeUserId !== undefined) {
      values.push(scopeUserId);
      updateOwnerClause = ` AND user_id = $${values.length}`;
    }
    const updatedResult = await client.query<ListDbRow>(
      `UPDATE lists
       SET ${assignments.join(", ")}
       WHERE id = ${idPlaceholder}${updateOwnerClause} AND deleted_at IS NULL
       RETURNING ${LIST_COLUMNS}`,
      values,
    );
    const updated = updatedResult.rows[0];
    if (!updated) {
      throw new Error("The locked list disappeared during update.");
    }
    return { ok: true, row: parseListRow(updated) } as const;
  });
}

export interface SoftDeletedList {
  id: number;
  title: string;
  description: string;
}

/** Look up a soft-deleted list inside the caller's scope (for the undo notice). */
export async function getDeletedListInfoById(
  id: number,
  scopeUserId?: number,
): Promise<SoftDeletedList | null> {
  if (!Number.isInteger(id) || id < 1) {
    return null;
  }
  const values: unknown[] = [id];
  let ownerClause = "";
  if (scopeUserId !== undefined) {
    values.push(scopeUserId);
    ownerClause = ` AND user_id = $2`;
  }
  const result = await getPool().query<{
    id: number;
    title: string | null;
    description: string | null;
  }>(
    `SELECT id, title, description
     FROM lists
     WHERE id = $1${ownerClause} AND deleted_at IS NOT NULL`,
    values,
  );
  const row = result.rows[0];
  if (!row) {
    return null;
  }
  return {
    id: Number(row.id),
    title: String(row.title ?? ""),
    description: String(row.description ?? ""),
  };
}

export async function softDeleteList(
  id: number,
  scopeUserId?: number,
): Promise<SoftDeletedList | null> {
  if (!Number.isInteger(id) || id < 1) {
    return null;
  }
  return withTransaction(async (client) => {
    const values: unknown[] = [id];
    let ownerClause = "";
    if (scopeUserId !== undefined) {
      values.push(scopeUserId);
      ownerClause = " AND user_id = $2";
    }
    const existing = await client.query<{ id: number; title: string | null; description: string | null }>(
      `SELECT id, title, description
       FROM lists
       WHERE id = $1${ownerClause} AND deleted_at IS NULL
       FOR UPDATE`,
      values,
    );
    const row = existing.rows[0];
    if (!row) {
      return null;
    }
    const updateValues = [...values, Date.now()];
    await client.query(
      `UPDATE lists
       SET deleted_at = $${updateValues.length}
       WHERE id = $1${ownerClause} AND deleted_at IS NULL`,
      updateValues,
    );
    return {
      id: Number(row.id),
      title: String(row.title ?? ""),
      description: String(row.description ?? ""),
    };
  });
}

export type RestoreListResult = "restored" | "already_active" | "not_found";

export async function restoreList(
  id: number,
  scopeUserId?: number,
): Promise<RestoreListResult> {
  if (!Number.isInteger(id) || id < 1) {
    return "not_found";
  }
  return withTransaction(async (client) => {
    const values: unknown[] = [id];
    let ownerClause = "";
    if (scopeUserId !== undefined) {
      values.push(scopeUserId);
      ownerClause = " AND user_id = $2";
    }
    const existing = await client.query<{ id: number; deleted_at: string | number | null }>(
      `SELECT id, deleted_at
       FROM lists
       WHERE id = $1${ownerClause}
       FOR UPDATE`,
      values,
    );
    const row = existing.rows[0];
    if (!row) {
      return "not_found" as const;
    }
    if (row.deleted_at === null || row.deleted_at === undefined) {
      return "already_active" as const;
    }
    await client.query(
      `UPDATE lists
       SET deleted_at = NULL
       WHERE id = $1${ownerClause} AND deleted_at IS NOT NULL`,
      values,
    );
    return "restored" as const;
  });
}

/**
 * Duplicate a list with fresh item ids and a " (Kopie)" title suffix. The
 * source read respects `scopeUserId`; the copy is owned by `ownerId` when
 * given, otherwise by the scope user (or unowned for global copies).
 */
export async function copyList(
  id: number,
  scopeUserId?: number,
  ownerId?: number,
): Promise<ListRow | null> {
  if (!Number.isInteger(id) || id < 1) {
    return null;
  }
  return withTransaction(async (client) => {
    const values: unknown[] = [id];
    let ownerClause = "";
    if (scopeUserId !== undefined) {
      values.push(scopeUserId);
      ownerClause = " AND user_id = $2";
    }
    const existing = await client.query<ListDbRow>(
      `SELECT ${LIST_COLUMNS}
       FROM lists
       WHERE id = $1${ownerClause} AND deleted_at IS NULL
       FOR UPDATE`,
      values,
    );
    const row = existing.rows[0];
    if (!row) {
      return null;
    }
    const source = parseListRow(row);
    const baseTitle = source.title.trim() || source.description.trim() || "Liste";
    const now = Date.now();
    const copied = source.list.map(cloneItemWithFreshId);
    const created = await client.query<ListDbRow>(
      `INSERT INTO lists (list, title, description, user_id, created_at, updated_at)
       VALUES ($1::jsonb, $2, $3, $4, $5, $6)
       RETURNING ${LIST_COLUMNS}`,
      [
        JSON.stringify(copied),
        `${baseTitle} (Kopie)`,
        source.description,
        ownerId ?? scopeUserId ?? null,
        now,
        now,
      ],
    );
    const createdRow = created.rows[0];
    return createdRow ? parseListRow(createdRow) : null;
  });
}

export * from "@/lib/list-transfers";
