export const CLIENT_ROLES = ["Admin", "Editor", "Viewer"] as const;

export type ClientRole = (typeof CLIENT_ROLES)[number];

export const CLIENT_STATUSES = ["Active", "Inactive"] as const;

export type ClientStatus = (typeof CLIENT_STATUSES)[number];

export const CLIENT_STATUS_FILTERS = ["active", "inactive"] as const;

export type ClientStatusFilter = (typeof CLIENT_STATUS_FILTERS)[number];

export const CLIENT_SORTABLE_FIELDS = [
  "id",
  "name",
  "email",
  "role",
  "status",
  "registered",
] as const;

export type ClientSortColumn = (typeof CLIENT_SORTABLE_FIELDS)[number];

export type ClientSortDirection = "asc" | "desc";

export const CLIENT_PAGE_SIZE = 15;
export const CLIENT_MOBILE_PAGE_SIZE = 5;
export const CLIENT_UNDO_WINDOW_MS = 5000;

export const CLIENT_NAME_MIN_LENGTH = 8;
export const CLIENT_NAME_MAX_LENGTH = 100;
export const CLIENT_EMAIL_MAX_LENGTH = 100;
export const CLIENT_REGISTERED_YEAR = 2026;

export const CLIENT_DEFAULT_ROLE: ClientRole = "Viewer";
export const CLIENT_DEFAULT_STATUS: ClientStatus = "Active";

export function isClientRole(value: unknown): value is ClientRole {
  return typeof value === "string" && (CLIENT_ROLES as readonly string[]).includes(value);
}

export function isClientStatus(value: unknown): value is ClientStatus {
  return typeof value === "string" && (CLIENT_STATUSES as readonly string[]).includes(value);
}

function isClientSortColumn(value: unknown): value is ClientSortColumn {
  return (
    typeof value === "string" && (CLIENT_SORTABLE_FIELDS as readonly string[]).includes(value)
  );
}

export function normalizeClientSort(value: unknown): ClientSortColumn {
  return isClientSortColumn(value) ? value : "registered";
}

export function normalizeClientOrder(value: unknown): ClientSortDirection {
  return value === "asc" || value === "desc" ? value : "desc";
}

/** Normalizes legacy status casing so "active" cannot render or toggle as inactive. */
export function isClientStatusActive(status: string): boolean {
  return status.trim().toLowerCase() === "active";
}

export function clientStatusLabel(status: string): string {
  const normalized = status.trim().toLowerCase();
  if (normalized === "active") {
    return "Active";
  }
  if (normalized === "inactive") {
    return "Inactive";
  }
  return status;
}
