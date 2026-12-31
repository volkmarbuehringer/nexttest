import "server-only";
import { getPool, withTransaction } from "@/lib/db";
import { assertSchemaReady } from "@/lib/schema";
import { escapeLikePattern } from "@/lib/sql";
import {
  UPLOAD_KINDS,
  UPLOAD_PAGE_SIZE,
  normalizeUploadOrder,
  normalizeUploadSort,
  parseUploadFilter,
  parseUploadKind,
  parseUploadPage,
  type UploadKind,
  type UploadSortDirection,
  type UploadSortField,
} from "@/lib/upload-params";
import {
  MAX_POSTGRES_INT4,
  MAX_UPLOAD_BYTES,
  MAX_UPLOAD_FILES,
  normalizeMimeType,
  parseUploadId,
  validateUploadMetadata,
} from "@/lib/upload-validation";

export const UPLOAD_LIST_LIMIT = 100;
const MAX_LIST_LIMIT = 500;
const MAX_PAGE_SIZE = 100;

export interface UploadSummary {
  id: number;
  filename: string;
  mimeType: string;
  size: number;
  createdAt: string;
}

export interface UploadDownload extends UploadSummary {
  data: Buffer;
}

export interface NewUpload {
  filename: string;
  mimeType: string;
  data: Buffer;
  size: number;
}

export interface UploadsPage {
  rows: UploadSummary[];
  total: number;
  totalPages: number;
  page: number;
}

export type UploadKindCounts = Record<UploadKind, number> & { all: number };

export interface ListUploadsOptions {
  limit?: number;
  offset?: number;
  sortColumn?: UploadSortField;
  sortDirection?: UploadSortDirection;
  filter?: string;
  kind?: UploadKind;
}

export interface UploadsFilterOptions {
  filter?: string;
  kind?: UploadKind;
}

export interface UploadsPageOptions {
  page?: number;
  pageSize?: number;
  sort?: UploadSortField;
  order?: UploadSortDirection;
  filter?: string;
  kind?: UploadKind;
}

type UploadSummaryRow = {
  id: number;
  filename: string;
  mime_type: string;
  size: string | number;
  created_at: Date | string;
};

type UploadDownloadRow = UploadSummaryRow & {
  data: Buffer;
};

type CountRow = {
  total: number;
};

type KindCountsRow = {
  all_count: number;
  pdf: number;
  image: number;
  text: number;
};

interface UploadWhere {
  sql: string;
  values: unknown[];
}

const SUMMARY_COLUMNS = "id, filename, mime_type, size, created_at";

const SORT_COLUMNS: Record<UploadSortField, string> = {
  id: "id",
  filename: "filename",
  mime_type: "mime_type",
  size: "size",
  created_at: "created_at",
};

/** Static WHERE fragments for the whitelisted MIME groupings. */
const KIND_CONDITIONS: Record<UploadKind, string> = {
  pdf: "mime_type = 'application/pdf'",
  image: "mime_type LIKE 'image/%'",
  text: "mime_type IN ('text/plain', 'text/csv', 'application/json', 'application/xml', 'text/xml')",
};

function toSummary(row: UploadSummaryRow): UploadSummary {
  const createdAt = row.created_at instanceof Date ? row.created_at : new Date(row.created_at);
  return {
    id: row.id,
    filename: row.filename,
    mimeType: row.mime_type,
    size: Number(row.size),
    createdAt: createdAt.toISOString(),
  };
}

function normalizeLimit(limit: number | undefined): number {
  if (limit === undefined || !Number.isSafeInteger(limit) || limit < 1) {
    return UPLOAD_LIST_LIMIT;
  }
  return Math.min(limit, MAX_LIST_LIMIT);
}

function normalizeOffset(offset: number | undefined): number {
  return offset !== undefined && Number.isSafeInteger(offset) && offset > 0 ? offset : 0;
}

function normalizePageSize(pageSize: number | undefined): number {
  if (pageSize === undefined || !Number.isSafeInteger(pageSize) || pageSize < 1) {
    return UPLOAD_PAGE_SIZE;
  }
  return Math.min(pageSize, MAX_PAGE_SIZE);
}

/**
 * Builds the parameterized WHERE clause for the uploads grid. Numeric searches
 * match the row id exactly; other text matches filename or mime_type with an
 * escaped case-insensitive substring search. Kind filters use static fragments.
 */
function buildUploadsWhere(options: UploadsFilterOptions): UploadWhere {
  const conditions: string[] = [];
  const values: unknown[] = [];

  const trimmed = parseUploadFilter(options.filter);
  if (trimmed) {
    if (/^\d+$/.test(trimmed)) {
      const id = Number(trimmed);
      if (Number.isSafeInteger(id) && id >= 1 && id <= MAX_POSTGRES_INT4) {
        values.push(id);
        conditions.push(`id = $${values.length}`);
      } else {
        conditions.push("FALSE");
      }
    } else {
      values.push(`%${escapeLikePattern(trimmed)}%`);
      const placeholder = `$${values.length}`;
      conditions.push(
        `(filename ILIKE ${placeholder} ESCAPE '\\' OR mime_type ILIKE ${placeholder} ESCAPE '\\')`,
      );
    }
  }

  const kind = parseUploadKind(options.kind);
  if (kind !== undefined) {
    conditions.push(KIND_CONDITIONS[kind]);
  }

  return {
    sql: conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "",
    values,
  };
}

function buildOrderBy(sortColumn: unknown, sortDirection: unknown): string {
  const sort = normalizeUploadSort(sortColumn);
  const direction = normalizeUploadOrder(sortDirection) === "asc" ? "ASC" : "DESC";
  return `ORDER BY ${SORT_COLUMNS[sort]} ${direction}, id ${direction}`;
}

/** Filtered, sorted, paginated upload metadata; BYTEA payloads are never listed. */
export async function listUploads(
  options: ListUploadsOptions = {},
): Promise<UploadSummary[]> {
  await assertSchemaReady();
  const where = buildUploadsWhere({ filter: options.filter, kind: options.kind });
  const limit = normalizeLimit(options.limit);
  const offset = normalizeOffset(options.offset);
  const limitPlaceholder = `$${where.values.length + 1}`;
  const offsetPlaceholder = `$${where.values.length + 2}`;
  const result = await getPool().query<UploadSummaryRow>(
    `SELECT ${SUMMARY_COLUMNS}
     FROM uploads
     ${where.sql}
     ${buildOrderBy(options.sortColumn, options.sortDirection)}
     LIMIT ${limitPlaceholder} OFFSET ${offsetPlaceholder}`,
    [...where.values, limit, offset],
  );
  return result.rows.map(toSummary);
}

/** Total number of uploads, optionally narrowed by search and MIME kind. */
export async function countUploads(options: UploadsFilterOptions = {}): Promise<number> {
  await assertSchemaReady();
  const where = buildUploadsWhere(options);
  const result = await getPool().query<CountRow>(
    `SELECT COUNT(*)::int AS total FROM uploads ${where.sql}`,
    where.values,
  );
  return result.rows[0]?.total ?? 0;
}

/** Per-kind counts narrowed by the same search filter as the grid. */
export async function getUploadKindCounts(
  options: { filter?: string } = {},
): Promise<UploadKindCounts> {
  await assertSchemaReady();
  const where = buildUploadsWhere({ filter: options.filter });
  const filters = UPLOAD_KINDS.map(
    (kind) => `(COUNT(*) FILTER (WHERE ${KIND_CONDITIONS[kind]}))::int AS ${kind}`,
  ).join(", ");
  const result = await getPool().query<KindCountsRow>(
    `SELECT COUNT(*)::int AS all_count, ${filters} FROM uploads ${where.sql}`,
    where.values,
  );
  const row = result.rows[0];
  return {
    all: row?.all_count ?? 0,
    pdf: row?.pdf ?? 0,
    image: row?.image ?? 0,
    text: row?.text ?? 0,
  };
}

/**
 * One page of the uploads grid plus total counts. The page is clamped to the
 * valid range and the effective page is returned so controls render against the
 * page actually displayed.
 */
export async function getUploadsPage(options: UploadsPageOptions = {}): Promise<UploadsPage> {
  const filter = parseUploadFilter(options.filter);
  const kind = parseUploadKind(options.kind);
  const sort = normalizeUploadSort(options.sort);
  const order = normalizeUploadOrder(options.order);
  const pageSize = normalizePageSize(options.pageSize);
  const requestedPage = parseUploadPage(options.page);

  const total = await countUploads({ filter, kind });
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const offset = (page - 1) * pageSize;
  const rows = await listUploads({
    limit: pageSize,
    offset,
    sortColumn: sort,
    sortDirection: order,
    filter,
    kind,
  });
  return { rows, total, totalPages, page };
}

/**
 * Stores a batch of already-parsed uploads for one admin in a single
 * transaction. Enforces the per-request file count and re-validates each
 * candidate's metadata and size here so the service layer remains an
 * enforcement point even if a caller skips the transport checks; invalid
 * entries are skipped and an oversized batch is rejected outright.
 */
export async function saveUploads(ownerId: number, uploads: NewUpload[]): Promise<UploadSummary[]> {
  if (uploads.length === 0 || uploads.length > MAX_UPLOAD_FILES) {
    return [];
  }
  await assertSchemaReady();
  return withTransaction(async (client) => {
    const created: UploadSummary[] = [];
    for (const upload of uploads) {
      const metadataError = validateUploadMetadata({
        name: upload.filename,
        type: upload.mimeType,
      });
      if (
        metadataError !== null ||
        upload.size > MAX_UPLOAD_BYTES ||
        upload.size !== upload.data.byteLength
      ) {
        continue;
      }
      const result = await client.query<UploadSummaryRow>(
        `INSERT INTO uploads (filename, mime_type, data, size, uploaded_by)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING ${SUMMARY_COLUMNS}`,
        [
          upload.filename,
          normalizeMimeType(upload.mimeType),
          upload.data,
          upload.size,
          ownerId,
        ],
      );
      const row = result.rows[0];
      if (row !== undefined) {
        created.push(toSummary(row));
      }
    }
    return created;
  });
}

/** Loads one upload including its BYTEA payload for an admin download. */
export async function getUploadDownload(idInput: unknown): Promise<UploadDownload | null> {
  const id = parseUploadId(idInput);
  if (id === null) {
    return null;
  }
  await assertSchemaReady();
  const result = await getPool().query<UploadDownloadRow>(
    `SELECT ${SUMMARY_COLUMNS}, data FROM uploads WHERE id = $1`,
    [id],
  );
  const row = result.rows[0];
  if (row === undefined) {
    return null;
  }
  return {
    ...toSummary(row),
    data: Buffer.isBuffer(row.data) ? row.data : Buffer.from(row.data),
  };
}

/** Deletes one upload; returns false when the row no longer exists. */
export async function deleteUpload(idInput: unknown): Promise<boolean> {
  const id = parseUploadId(idInput);
  if (id === null) {
    return false;
  }
  await assertSchemaReady();
  const result = await getPool().query("DELETE FROM uploads WHERE id = $1", [id]);
  return (result.rowCount ?? 0) > 0;
}
