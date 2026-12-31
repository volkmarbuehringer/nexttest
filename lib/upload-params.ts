/**
 * Pure URL/form state helpers for the `/admin/upload` grid: search filter,
 * MIME-kind tabs, whitelisted sort columns, and page-based pagination. Ported
 * from remix3test's uploads grid query contract (`page`, `sort`, `order`,
 * `filter`, `kind`).
 */

export const UPLOADS_PATH = "/admin/upload";
export const UPLOAD_PAGE_SIZE = 15;

export const UPLOAD_SORT_FIELDS = [
  "id",
  "filename",
  "mime_type",
  "size",
  "created_at",
] as const;

export type UploadSortField = (typeof UPLOAD_SORT_FIELDS)[number];
export type UploadSortDirection = "asc" | "desc";

export const UPLOAD_KINDS = ["pdf", "image", "text"] as const;
export type UploadKind = (typeof UPLOAD_KINDS)[number];

export const UPLOAD_KIND_LABELS: Record<UploadKind, string> = {
  pdf: "PDF",
  image: "Images",
  text: "Text",
};

export interface UploadsGridState {
  page: number;
  sort: UploadSortField;
  order: UploadSortDirection;
  filter: string;
  kind: UploadKind | undefined;
}

export const DEFAULT_UPLOADS_GRID_STATE: UploadsGridState = {
  page: 1,
  sort: "created_at",
  order: "desc",
  filter: "",
  kind: undefined,
};

export interface UploadSearchParams {
  [key: string]: string | string[] | undefined;
}

export interface UploadGridStateFormEntry {
  name: "_page" | "_sort" | "_order" | "_filter" | "_kind";
  value: string;
}

export interface UploadsHrefExtras {
  uploaded?: number;
  uploadError?: string;
  deleted?: number;
}

export function isUploadSortField(value: unknown): value is UploadSortField {
  return (
    typeof value === "string" && (UPLOAD_SORT_FIELDS as readonly string[]).includes(value)
  );
}

export function normalizeUploadSort(value: unknown): UploadSortField {
  return isUploadSortField(value) ? value : "created_at";
}

export function normalizeUploadOrder(value: unknown): UploadSortDirection {
  return value === "asc" || value === "desc" ? value : "desc";
}

export function parseUploadKind(value: unknown): UploadKind | undefined {
  return typeof value === "string" && (UPLOAD_KINDS as readonly string[]).includes(value)
    ? (value as UploadKind)
    : undefined;
}

export function parseUploadPage(value: unknown): number {
  if (typeof value === "number") {
    return Number.isSafeInteger(value) && value > 0 ? value : 1;
  }
  if (typeof value !== "string") {
    return 1;
  }
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) {
    return 1;
  }
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : 1;
}

export function parseUploadFilter(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function singleParam(
  params: UploadSearchParams,
  key: string,
): string | undefined {
  const value = params[key];
  if (Array.isArray(value)) {
    return value[0];
  }
  return value;
}

export function parseUploadsGridState(search: URLSearchParams): UploadsGridState {
  return {
    page: parseUploadPage(search.get("page") ?? undefined),
    sort: normalizeUploadSort(search.get("sort") ?? undefined),
    order: normalizeUploadOrder(search.get("order") ?? undefined),
    filter: parseUploadFilter(search.get("filter") ?? undefined),
    kind: parseUploadKind(search.get("kind") ?? undefined),
  };
}

export function parseUploadsGridStateFromRecord(params: UploadSearchParams): UploadsGridState {
  const search = new URLSearchParams();
  for (const key of ["page", "sort", "order", "filter", "kind"]) {
    const value = singleParam(params, key);
    if (value !== undefined) {
      search.set(key, value);
    }
  }
  return parseUploadsGridState(search);
}

export function parseUploadsGridStateFromFormData(formData: FormData): UploadsGridState {
  const value = (name: string): string | undefined => {
    const raw = formData.get(name);
    return typeof raw === "string" ? raw : undefined;
  };
  return {
    page: parseUploadPage(value("_page")),
    sort: normalizeUploadSort(value("_sort")),
    order: normalizeUploadOrder(value("_order")),
    filter: parseUploadFilter(value("_filter")),
    kind: parseUploadKind(value("_kind")),
  };
}

/** Hidden form inputs carrying the current grid state through a server action. */
export function uploadGridStateFormEntries(
  state: UploadsGridState,
): UploadGridStateFormEntry[] {
  const entries: UploadGridStateFormEntry[] = [
    { name: "_page", value: String(state.page) },
    { name: "_sort", value: state.sort },
    { name: "_order", value: state.order },
  ];
  if (state.filter) {
    entries.push({ name: "_filter", value: state.filter });
  }
  if (state.kind) {
    entries.push({ name: "_kind", value: state.kind });
  }
  return entries;
}

export function buildUploadsHref(
  state: UploadsGridState,
  overrides: Partial<UploadsGridState> = {},
  extras: UploadsHrefExtras = {},
): string {
  const next: UploadsGridState = { ...state, ...overrides };
  const params = new URLSearchParams();
  params.set("page", String(next.page));
  params.set("sort", next.sort);
  params.set("order", next.order);
  if (next.filter) {
    params.set("filter", next.filter);
  }
  if (next.kind) {
    params.set("kind", next.kind);
  }
  if (extras.uploaded !== undefined && extras.uploaded > 0) {
    params.set("uploaded", String(extras.uploaded));
  }
  if (extras.uploadError) {
    params.set("uploadError", extras.uploadError);
  }
  if (extras.deleted !== undefined && extras.deleted > 0) {
    params.set("deleted", "1");
  }
  return `${UPLOADS_PATH}?${params.toString()}`;
}

/** Kind-tab link: selecting a MIME grouping resets to page 1. */
export function uploadKindHref(
  state: UploadsGridState,
  kind: UploadKind | undefined,
): string {
  return buildUploadsHref(state, { page: 1, kind });
}

/** Sort-header link: flipping the sort resets to page 1; new columns sort asc. */
export function uploadSortHref(
  state: UploadsGridState,
  field: UploadSortField,
): string {
  const order: UploadSortDirection =
    field === state.sort ? (state.order === "asc" ? "desc" : "asc") : "asc";
  return buildUploadsHref(state, { page: 1, sort: field, order });
}
