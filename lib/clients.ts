import "server-only";
import {
  CLIENT_PAGE_SIZE,
  isClientSortColumn,
  isClientStatus,
  type ClientSortColumn,
  type ClientSortDirection,
  type ClientStatus,
  type ClientStatusFilter,
} from "@/lib/client-constants";
import {
  ClientValidationError,
  CLIENT_VALIDATION_MESSAGES,
  parseClientId,
  validateClientCreate,
  validateClientUpdate,
  type ClientFormInput,
} from "@/lib/client-validation";
import { getPool } from "@/lib/db";
import { ensureSchema } from "@/lib/schema";
import type { Client, ClientListResult } from "@/lib/types";
import { ValidationError } from "@/lib/validation";

export type {
  Client,
  ClientListResult,
} from "@/lib/types";
export type { ClientFormInput } from "@/lib/client-validation";
export { ClientValidationError } from "@/lib/client-validation";

type ClientRow = {
  id: number;
  name: string;
  email: string;
  role: string;
  status: string;
  registered: string | number;
  deleted_at: string | number | null;
};

type CountRow = {
  total: number;
};

type UpdateField = {
  column: "name" | "email" | "role" | "status" | "registered";
  value: string | number;
};

export interface ListClientsOptions {
  offset?: number;
  pageSize?: number;
  sort?: string;
  order?: string;
  filter?: string;
  status?: ClientStatusFilter;
}

interface WhereClause {
  sql: string;
  values: unknown[];
}

const CLIENT_COLUMNS = "id, name, email, role, status, registered, deleted_at";
const MAX_PAGE_SIZE = 100;
const MAX_INT4 = 2_147_483_647;

function toClient(row: ClientRow): Client {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    status: row.status,
    registered: Number(row.registered),
    deletedAt: row.deleted_at === null ? null : Number(row.deleted_at),
  };
}

/** Trim and escape LIKE wildcards so user text is matched literally. */
function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}

function buildClientsWhere(options: {
  filter?: string;
  status?: ClientStatusFilter;
  includeDeleted?: boolean;
}): WhereClause {
  const conditions: string[] = [];
  const values: unknown[] = [];

  if (!options.includeDeleted) {
    conditions.push("deleted_at IS NULL");
  }

  if (options.status === "active") {
    conditions.push("status = 'Active'");
  } else if (options.status === "inactive") {
    conditions.push("status = 'Inactive'");
  }

  const query = options.filter?.trim();
  if (query) {
    values.push(`%${escapeLikePattern(query)}%`);
    const patternPlaceholder = `$${values.length}`;
    const textMatch = `(name ILIKE ${patternPlaceholder} ESCAPE '\\' OR email ILIKE ${patternPlaceholder} ESCAPE '\\')`;
    const numericId = /^\d+$/.test(query) ? Number(query) : NaN;
    if (Number.isSafeInteger(numericId) && numericId > 0 && numericId <= MAX_INT4) {
      values.push(numericId);
      conditions.push(`(${textMatch} OR id = $${values.length})`);
    } else {
      conditions.push(textMatch);
    }
  }

  return {
    sql: conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "",
    values,
  };
}

function normalizePageSize(value: number | undefined): number {
  if (value === undefined || !Number.isSafeInteger(value) || value < 1) {
    return CLIENT_PAGE_SIZE;
  }
  return Math.min(value, MAX_PAGE_SIZE);
}

function normalizeOffset(value: number | undefined): number {
  return value !== undefined && Number.isSafeInteger(value) && value > 0 ? value : 0;
}

function normalizeSort(value: string | undefined): ClientSortColumn {
  return isClientSortColumn(value) ? value : "registered";
}

function normalizeOrder(value: string | undefined): ClientSortDirection {
  return value === "asc" || value === "desc" ? value : "desc";
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "23505"
  );
}

/** Lists one server-side page of non-deleted clients with total count and filters. */
export async function listClients(options: ListClientsOptions = {}): Promise<ClientListResult> {
  const offset = normalizeOffset(options.offset);
  const pageSize = normalizePageSize(options.pageSize);
  const sort = normalizeSort(options.sort);
  const order = normalizeOrder(options.order);
  const where = buildClientsWhere({
    ...(options.filter !== undefined ? { filter: options.filter } : {}),
    ...(options.status !== undefined ? { status: options.status } : {}),
  });

  await ensureSchema();
  const pool = getPool();
  const [countResult, rowsResult] = await Promise.all([
    pool.query<CountRow>(`SELECT COUNT(*)::int AS total FROM clients ${where.sql}`, where.values),
    (() => {
      const dataValues = [...where.values, pageSize, offset];
      const limitPlaceholder = `$${dataValues.length - 1}`;
      const offsetPlaceholder = `$${dataValues.length}`;
      return pool.query<ClientRow>(
        `SELECT ${CLIENT_COLUMNS}
         FROM clients
         ${where.sql}
         ORDER BY ${sort} ${order}, id ${order}
         LIMIT ${limitPlaceholder} OFFSET ${offsetPlaceholder}`,
        dataValues,
      );
    })(),
  ]);

  const total = countResult.rows[0]?.total ?? 0;
  const rows = rowsResult.rows.map(toClient);
  return {
    rows,
    total,
    hasMore: offset + rows.length < total,
  };
}

export async function getClientById(
  id: unknown,
  options: { includeDeleted?: boolean } = {},
): Promise<Client | null> {
  const clientId = parseClientId(id);
  if (clientId === null) {
    return null;
  }

  await ensureSchema();
  const result = await getPool().query<ClientRow>(
    `SELECT ${CLIENT_COLUMNS}
     FROM clients
     WHERE id = $1${options.includeDeleted ? "" : " AND deleted_at IS NULL"}`,
    [clientId],
  );
  const row = result.rows[0];
  return row ? toClient(row) : null;
}

export async function createClient(input: ClientFormInput): Promise<Client> {
  const parsed = validateClientCreate(input);
  if (!parsed.ok) {
    throw new ClientValidationError(parsed.fieldErrors);
  }
  const data = parsed.value;

  await ensureSchema();
  try {
    const result = await getPool().query<ClientRow>(
      `INSERT INTO clients (name, email, role, status, registered)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING ${CLIENT_COLUMNS}`,
      [data.name, data.email, data.role, data.status, data.registered],
    );
    const row = result.rows[0];
    if (!row) {
      throw new Error("The client could not be created.");
    }
    return toClient(row);
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new ClientValidationError({ email: CLIENT_VALIDATION_MESSAGES.emailTaken });
    }
    throw error;
  }
}

export async function updateClient(id: unknown, input: ClientFormInput): Promise<Client | null> {
  const clientId = parseClientId(id);
  if (clientId === null) {
    return null;
  }

  const parsed = validateClientUpdate(input);
  if (!parsed.ok) {
    throw new ClientValidationError(parsed.fieldErrors);
  }
  const data = parsed.value;

  // Column names come only from the fixed literals below; values are parameterized.
  const fields: UpdateField[] = [
    { column: "name", value: data.name },
    { column: "email", value: data.email },
    ...(data.role !== undefined ? [{ column: "role" as const, value: data.role }] : []),
    ...(data.status !== undefined ? [{ column: "status" as const, value: data.status }] : []),
    ...(data.registered !== undefined
      ? [{ column: "registered" as const, value: data.registered }]
      : []),
  ];
  const assignments = fields.map((field, index) => `${field.column} = $${index + 1}`);
  const idPlaceholder = fields.length + 1;
  const values = [...fields.map((field) => field.value), clientId];

  await ensureSchema();
  try {
    const result = await getPool().query<ClientRow>(
      `UPDATE clients
       SET ${assignments.join(", ")}
       WHERE id = $${idPlaceholder} AND deleted_at IS NULL
       RETURNING ${CLIENT_COLUMNS}`,
      values,
    );
    const row = result.rows[0];
    return row ? toClient(row) : null;
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new ClientValidationError({ email: CLIENT_VALIDATION_MESSAGES.emailTaken });
    }
    throw error;
  }
}

/** Soft-deletes a client by stamping deleted_at, returning the tombstoned row. */
export async function softDeleteClient(id: unknown): Promise<Client | null> {
  const clientId = parseClientId(id);
  if (clientId === null) {
    return null;
  }

  await ensureSchema();
  const result = await getPool().query<ClientRow>(
    `UPDATE clients
     SET deleted_at = $2
     WHERE id = $1 AND deleted_at IS NULL
     RETURNING ${CLIENT_COLUMNS}`,
    [clientId, Date.now()],
  );
  const row = result.rows[0];
  return row ? toClient(row) : null;
}

export type RestoreClientResult = "restored" | "already-active" | "not-found";

/** Clears a soft-delete tombstone. Repeating the restore is an idempotent success. */
export async function restoreClient(id: unknown): Promise<RestoreClientResult> {
  const clientId = parseClientId(id);
  if (clientId === null) {
    return "not-found";
  }

  await ensureSchema();
  const restored = await getPool().query<ClientRow>(
    `UPDATE clients
     SET deleted_at = NULL
     WHERE id = $1 AND deleted_at IS NOT NULL
     RETURNING ${CLIENT_COLUMNS}`,
    [clientId],
  );
  if ((restored.rowCount ?? 0) > 0) {
    return "restored";
  }

  const existing = await getClientById(clientId, { includeDeleted: true });
  return existing ? "already-active" : "not-found";
}

export async function setClientStatus(
  id: unknown,
  status: ClientStatus,
): Promise<Client | null> {
  const clientId = parseClientId(id);
  if (clientId === null) {
    return null;
  }
  if (!isClientStatus(status)) {
    throw new ValidationError(CLIENT_VALIDATION_MESSAGES.statusInvalid);
  }

  await ensureSchema();
  const result = await getPool().query<ClientRow>(
    `UPDATE clients
     SET status = $2
     WHERE id = $1 AND deleted_at IS NULL
     RETURNING ${CLIENT_COLUMNS}`,
    [clientId, status],
  );
  const row = result.rows[0];
  return row ? toClient(row) : null;
}
