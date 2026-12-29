import {
  CLIENT_PAGE_SIZE,
  CLIENT_STATUS_FILTERS,
  isClientSortColumn,
  type ClientSortColumn,
  type ClientSortDirection,
  type ClientStatusFilter,
} from "@/lib/client-constants";

export const CLIENTS_PATH = "/clients";
export const CLIENTS_SERVICE_PATH = "/clients-service";

export interface ClientsGridState {
  offset: number;
  sort: ClientSortColumn;
  order: ClientSortDirection;
  filter: string;
  status: ClientStatusFilter | undefined;
}

export const DEFAULT_CLIENTS_GRID_STATE: ClientsGridState = {
  offset: 0,
  sort: "registered",
  order: "desc",
  filter: "",
  status: undefined,
};

export type ClientsSearchParams = Record<string, string | string[] | undefined>;

export function singleSearchParam(
  params: ClientsSearchParams,
  key: string,
): string | undefined {
  const value = params[key];
  return typeof value === "string" ? value : undefined;
}

export function parseClientsOffset(raw: string | null | undefined): number {
  if (raw === null || raw === undefined || raw.trim() === "") {
    return 0;
  }
  const value = Number(raw);
  return Number.isSafeInteger(value) && value > 0 ? value : 0;
}

export function parseClientsSort(raw: string | null | undefined): ClientSortColumn {
  return isClientSortColumn(raw) ? raw : DEFAULT_CLIENTS_GRID_STATE.sort;
}

export function parseClientsOrder(raw: string | null | undefined): ClientSortDirection {
  return raw === "asc" || raw === "desc" ? raw : DEFAULT_CLIENTS_GRID_STATE.order;
}

export function parseClientsFilter(raw: string | null | undefined): string {
  return raw?.trim() ?? "";
}

export function parseClientsStatusFilter(
  raw: string | null | undefined,
): ClientStatusFilter | undefined {
  return (CLIENT_STATUS_FILTERS as readonly string[]).includes(raw ?? "")
    ? (raw as ClientStatusFilter)
    : undefined;
}

function parseParams(params: URLSearchParams): ClientsGridState {
  return {
    offset: parseClientsOffset(params.get("offset")),
    sort: parseClientsSort(params.get("sort")),
    order: parseClientsOrder(params.get("order")),
    filter: parseClientsFilter(params.get("filter")),
    status: parseClientsStatusFilter(params.get("status")),
  };
}

export function parseClientsGridStateFromRecord(params: ClientsSearchParams): ClientsGridState {
  return parseParams(
    new URLSearchParams({
      offset: singleSearchParam(params, "offset") ?? "",
      sort: singleSearchParam(params, "sort") ?? "",
      order: singleSearchParam(params, "order") ?? "",
      filter: singleSearchParam(params, "filter") ?? "",
      status: singleSearchParam(params, "status") ?? "",
    }),
  );
}

function getFormString(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === "string" ? value : "";
}

export function parseClientsGridStateFromFormData(formData: FormData): ClientsGridState {
  return parseParams(
    new URLSearchParams({
      offset: getFormString(formData, "_offset"),
      sort: getFormString(formData, "_sort"),
      order: getFormString(formData, "_order"),
      filter: getFormString(formData, "_filter"),
      status: getFormString(formData, "_status"),
    }),
  );
}

export interface GridStateFormEntry {
  name: "_offset" | "_sort" | "_order" | "_filter" | "_status";
  value: string;
}

/**
 * Hidden inputs needed to round-trip grid state through a form submission.
 * Defaults are omitted so the common page does not repeat five hidden fields
 * per row form; `parseClientsGridStateFromFormData` restores the defaults.
 */
export function gridStateFormEntries(state: ClientsGridState): GridStateFormEntry[] {
  const entries: GridStateFormEntry[] = [];
  if (state.offset > 0) {
    entries.push({ name: "_offset", value: String(state.offset) });
  }
  if (state.sort !== DEFAULT_CLIENTS_GRID_STATE.sort) {
    entries.push({ name: "_sort", value: state.sort });
  }
  if (state.order !== DEFAULT_CLIENTS_GRID_STATE.order) {
    entries.push({ name: "_order", value: state.order });
  }
  if (state.filter) {
    entries.push({ name: "_filter", value: state.filter });
  }
  if (state.status) {
    entries.push({ name: "_status", value: state.status });
  }
  return entries;
}

export interface ClientsHrefExtras {
  editing?: number | null;
  creating?: boolean;
  flash?: string;
  undo?: number;
}

export function buildClientsHrefForPath(
  basePath: string,
  state: ClientsGridState,
  overrides: Partial<ClientsGridState> = {},
  extras: ClientsHrefExtras = {},
): string {
  const next: ClientsGridState = { ...state, ...overrides };
  const params = new URLSearchParams();
  params.set("offset", String(next.offset));
  params.set("sort", next.sort);
  params.set("order", next.order);
  if (next.filter) {
    params.set("filter", next.filter);
  }
  if (next.status) {
    params.set("status", next.status);
  }
  if (extras.editing != null && extras.editing > 0) {
    params.set("editing", String(extras.editing));
  }
  if (extras.creating) {
    params.set("creating", "true");
  }
  if (extras.flash) {
    params.set("flash", extras.flash);
  }
  if (extras.undo != null && extras.undo > 0) {
    params.set("undo", String(extras.undo));
  }
  return `${basePath}?${params.toString()}`;
}

export function buildClientsHref(
  state: ClientsGridState,
  overrides: Partial<ClientsGridState> = {},
  extras: ClientsHrefExtras = {},
): string {
  return buildClientsHrefForPath(CLIENTS_PATH, state, overrides, extras);
}

/** Converts an offset-based grid position to the webservice's 1-based page. */
export function clientsOffsetToPage(offset: number, pageSize: number): number {
  const safePageSize =
    Number.isSafeInteger(pageSize) && pageSize > 0 ? pageSize : CLIENT_PAGE_SIZE;
  const safeOffset = Number.isSafeInteger(offset) && offset > 0 ? offset : 0;
  return Math.floor(safeOffset / safePageSize) + 1;
}

/** Converts the webservice's 1-based page back to an offset for the grid. */
export function clientsPageToOffset(page: number, pageSize: number): number {
  const safePageSize =
    Number.isSafeInteger(pageSize) && pageSize > 0 ? pageSize : CLIENT_PAGE_SIZE;
  const safePage = Number.isSafeInteger(page) && page > 0 ? page : 1;
  return (safePage - 1) * safePageSize;
}
