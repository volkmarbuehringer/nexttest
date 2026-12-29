import "server-only";
import type {
  ClientSortColumn,
  ClientSortDirection,
  ClientStatusFilter,
} from "@/lib/client-constants";

/**
 * HTTP adapter for the Go clients webservice used by `/clients-service`.
 *
 * This mirrors the webservice contract used by remix3test's
 * `/admin/clients-service`: all reads, writes, sorting, filtering and
 * pagination are delegated to the service instead of touching PostgreSQL
 * directly.
 */

const DEFAULT_BASE_URL = "http://localhost:8080";
const REQUEST_TIMEOUT_MS = 5_000;

export interface ServiceClient {
  id: number;
  name: string;
  email: string;
  role: string;
  status: string;
  registered: number;
}

export interface ServiceClientsPage {
  clients: ServiceClient[];
  pagination: {
    page: number;
    page_size: number;
    total: number;
    total_pages: number;
  };
}

export interface ServiceClientInput {
  name: string;
  email: string;
  role: string;
  status: string;
  registered: number;
}

export interface ServiceClientListOptions {
  page: number;
  pageSize: number;
  sort: ClientSortColumn;
  order: ClientSortDirection;
  filter?: string | undefined;
  status?: ClientStatusFilter | undefined;
}

export class ClientsServiceError extends Error {
  readonly status: number;
  readonly details?: unknown;

  constructor(message: string, status: number, details?: unknown) {
    super(message);
    this.name = "ClientsServiceError";
    this.status = status;
    this.details = details;
  }
}

/** Per-call cancellation hook; combines with the service's own timeout. */
interface ClientsServiceRequestOptions {
  signal?: AbortSignal | undefined;
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (!signal?.aborted) {
    return;
  }
  throw signal.reason ?? new DOMException("The operation was aborted", "AbortError");
}

function serviceBaseUrl(): string {
  return (process.env.CLIENT_SERVICE_URL ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Next.js rejects pending fetches with this digest while prerendering so React
 * can defer the dynamic content. It must propagate instead of becoming a
 * displayed service-unavailable banner.
 */
export function isPrerenderRejection(error: unknown): boolean {
  return isRecord(error) && error.digest === "HANGING_PROMISE_REJECTION";
}

function parseFiniteNumber(value: unknown, field: string): number {
  const number = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  if (typeof number !== "number" || !Number.isFinite(number)) {
    throw new ClientsServiceError(`Client service returned an invalid ${field}.`, 502);
  }
  return number;
}

function parseClient(value: unknown): ServiceClient {
  if (!isRecord(value)) {
    throw new ClientsServiceError("Client service returned an invalid client.", 502);
  }

  if (
    typeof value.name !== "string" ||
    typeof value.email !== "string" ||
    typeof value.role !== "string" ||
    typeof value.status !== "string"
  ) {
    throw new ClientsServiceError("Client service returned an invalid client.", 502);
  }

  return {
    id: parseFiniteNumber(value.id, "client id"),
    name: value.name,
    email: value.email,
    role: value.role,
    status: value.status,
    registered: parseFiniteNumber(value.registered, "registered timestamp"),
  };
}

function parseClientsPage(value: unknown): ServiceClientsPage {
  if (!isRecord(value) || !Array.isArray(value.clients) || !isRecord(value.pagination)) {
    throw new ClientsServiceError("Client service returned an invalid clients response.", 502);
  }

  const pagination = value.pagination;
  return {
    clients: value.clients.map(parseClient),
    pagination: {
      page: parseFiniteNumber(pagination.page, "pagination page"),
      page_size: parseFiniteNumber(pagination.page_size, "pagination page_size"),
      total: parseFiniteNumber(pagination.total, "pagination total"),
      total_pages: parseFiniteNumber(pagination.total_pages, "pagination total_pages"),
    },
  };
}

async function errorMessageFrom(response: Response): Promise<string> {
  const text = await response.text().catch(() => "");
  const trimmed = text.trim();
  if (trimmed) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (isRecord(parsed) && typeof parsed.error === "string" && parsed.error.trim()) {
        return parsed.error.trim();
      }
    } catch {
      // Fall back to the raw response body when the error is not JSON.
    }
    return trimmed;
  }
  return `Client service responded with ${response.status}.`;
}

async function request(
  path: string,
  init: RequestInit = {},
  options?: ClientsServiceRequestOptions,
): Promise<Response> {
  const callerSignal = options?.signal;
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  const signal = callerSignal ? AbortSignal.any([timeout, callerSignal]) : timeout;
  let response: Response;

  try {
    response = await fetch(serviceBaseUrl() + path, {
      ...init,
      headers: {
        Accept: "application/json",
        ...(init.headers ?? {}),
      },
      signal,
    });
  } catch (error) {
    throwIfAborted(callerSignal);
    if (isPrerenderRejection(error)) {
      throw error;
    }
    throw new ClientsServiceError("Client service is unavailable.", 502, error);
  }

  if (!response.ok) {
    const message = await errorMessageFrom(response);
    throwIfAborted(callerSignal);
    throw new ClientsServiceError(message, response.status);
  }

  throwIfAborted(callerSignal);
  return response;
}

async function readJson(response: Response, signal: AbortSignal | undefined): Promise<unknown> {
  try {
    return await response.json();
  } catch (error) {
    throwIfAborted(signal);
    throw new ClientsServiceError("Client service returned invalid JSON.", 502, error);
  }
}

export async function listClients(
  options: ServiceClientListOptions,
  requestOptions?: ClientsServiceRequestOptions,
): Promise<ServiceClientsPage> {
  const params = new URLSearchParams({
    page: String(options.page),
    page_size: String(options.pageSize),
    sort: options.sort,
    order: options.order,
  });
  if (options.filter) {
    params.set("filter", options.filter);
  }
  if (options.status) {
    params.set("status", options.status);
  }

  const response = await request(`/clients?${params.toString()}`, {}, requestOptions);
  const body = await readJson(response, requestOptions?.signal);
  return parseClientsPage(body);
}

export async function getClient(
  id: number,
  requestOptions?: ClientsServiceRequestOptions,
): Promise<ServiceClient> {
  const response = await request(
    `/clients/${encodeURIComponent(String(id))}`,
    {},
    requestOptions,
  );
  const body = await readJson(response, requestOptions?.signal);
  return parseClient(body);
}

export async function createClient(
  input: ServiceClientInput,
  requestOptions?: ClientsServiceRequestOptions,
): Promise<ServiceClient> {
  const response = await request(
    "/clients",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    },
    requestOptions,
  );
  const body = await readJson(response, requestOptions?.signal);
  return parseClient(body);
}

export async function updateClient(
  id: number,
  input: ServiceClientInput,
  requestOptions?: ClientsServiceRequestOptions,
): Promise<void> {
  await request(
    `/clients/${encodeURIComponent(String(id))}`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    },
    requestOptions,
  );
}

export async function deleteClient(
  id: number,
  requestOptions?: ClientsServiceRequestOptions,
): Promise<void> {
  await request(
    `/clients/${encodeURIComponent(String(id))}`,
    { method: "DELETE" },
    requestOptions,
  );
}
