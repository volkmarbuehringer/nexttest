import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ClientsServiceError,
  createClient,
  deleteClient,
  getClient,
  listClients,
  updateClient,
  type ServiceClient,
  type ServiceClientInput,
} from "@/lib/clients-service";

const SAMPLE_CLIENT: ServiceClient = {
  id: 1,
  name: "Ada Lovelace",
  email: "ada@example.com",
  role: "Viewer",
  status: "Active",
  registered: 1_780_000_000_000,
};

const SAMPLE_INPUT: ServiceClientInput = {
  name: "Grace Hopper",
  email: "grace@example.com",
  role: "Admin",
  status: "Inactive",
  registered: 1_780_000_000_000,
};

interface CapturedRequest {
  method: string;
  pathname: string;
  search: URLSearchParams;
  contentType: string | undefined;
  body?: unknown;
}

let serviceServer: ReturnType<typeof createServer>;
let previousServiceUrl: string | undefined;
let requests: CapturedRequest[] = [];

async function readJsonBody(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString("utf8");
  return raw ? JSON.parse(raw) : undefined;
}

function sendJson(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { "Content-Type": "application/json" });
  response.end(status === 204 ? undefined : JSON.stringify(body));
}

function handleServiceRequest(request: IncomingMessage, response: ServerResponse): void {
  void (async () => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    const captured: CapturedRequest = {
      method: request.method ?? "GET",
      pathname: url.pathname,
      search: url.searchParams,
      contentType: request.headers["content-type"],
    };
    if (request.method === "POST" || request.method === "PUT") {
      captured.body = await readJsonBody(request);
    }
    requests.push(captured);

    if (request.method === "GET" && url.pathname === "/clients") {
      const page = Number(url.searchParams.get("page") ?? "1");
      const pageSize = Number(url.searchParams.get("page_size") ?? "20");
      sendJson(response, 200, {
        clients: [SAMPLE_CLIENT],
        pagination: {
          page,
          page_size: pageSize,
          total: 42,
          total_pages: Math.ceil(42 / pageSize),
        },
        sort: {
          field: url.searchParams.get("sort") ?? "id",
          order: url.searchParams.get("order") ?? "asc",
        },
        filters: {},
      });
      return;
    }

    if (request.method === "POST" && url.pathname === "/clients") {
      const input = captured.body as ServiceClientInput;
      if (input.email === "dupe@example.com") {
        sendJson(response, 409, { error: "client already exists" });
        return;
      }
      sendJson(response, 201, { id: 500, ...input });
      return;
    }

    const match = /^\/clients\/(\d+)$/.exec(url.pathname);
    if (match) {
      const id = Number(match[1]);
      if (id === 404) {
        sendJson(response, 404, { error: "client not found" });
        return;
      }
      if (id === 777) {
        sendJson(response, 200, { id, name: "Missing fields" });
        return;
      }
      if (id === 888) {
        response.writeHead(200, { "Content-Type": "application/json" });
        response.end("{not json");
        return;
      }
      if (id === 500) {
        response.writeHead(500, { "Content-Type": "text/plain" });
        response.end("upstream exploded");
        return;
      }
      if (request.method === "GET") {
        sendJson(response, 200, { ...SAMPLE_CLIENT, id });
        return;
      }
      if (request.method === "PUT") {
        sendJson(response, 200, { id, ...(captured.body as ServiceClientInput) });
        return;
      }
      if (request.method === "DELETE") {
        sendJson(response, 204, undefined);
        return;
      }
    }

    sendJson(response, 404, { error: "not found" });
  })().catch((error: unknown) => {
    response.writeHead(500, { "Content-Type": "application/json" });
    response.end(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }));
  });
}

beforeAll(async () => {
  previousServiceUrl = process.env.CLIENT_SERVICE_URL;
  await new Promise<void>((resolve) => {
    serviceServer = createServer(handleServiceRequest);
    serviceServer.listen(0, "127.0.0.1", () => {
      const address = serviceServer.address() as AddressInfo;
      process.env.CLIENT_SERVICE_URL = `http://127.0.0.1:${address.port}`;
      resolve();
    });
  });
});

afterAll(async () => {
  if (previousServiceUrl === undefined) {
    delete process.env.CLIENT_SERVICE_URL;
  } else {
    process.env.CLIENT_SERVICE_URL = previousServiceUrl;
  }
  await new Promise<void>((resolve, reject) => {
    serviceServer.close((error) => (error ? reject(error) : resolve()));
  });
});

beforeEach(() => {
  requests = [];
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("clients-service HTTP adapter", () => {
  it("lists a page with pagination, sort, filter, and status query parameters", async () => {
    const page = await listClients({
      page: 2,
      pageSize: 15,
      sort: "name",
      order: "asc",
      filter: "Ada",
      status: "active",
    });

    expect(page.clients).toEqual([SAMPLE_CLIENT]);
    expect(page.pagination).toEqual({
      page: 2,
      page_size: 15,
      total: 42,
      total_pages: 3,
    });
    const request = requests.at(-1);
    expect(request?.method).toBe("GET");
    expect(request?.pathname).toBe("/clients");
    expect(request?.search.get("page")).toBe("2");
    expect(request?.search.get("page_size")).toBe("15");
    expect(request?.search.get("sort")).toBe("name");
    expect(request?.search.get("order")).toBe("asc");
    expect(request?.search.get("filter")).toBe("Ada");
    expect(request?.search.get("status")).toBe("active");
  });

  it("omits empty filter and status parameters", async () => {
    await listClients({
      page: 1,
      pageSize: 15,
      sort: "registered",
      order: "desc",
    });

    const request = requests.at(-1);
    expect(request?.search.has("filter")).toBe(false);
    expect(request?.search.has("status")).toBe(false);
  });

  it("gets, creates, updates, and deletes through the service", async () => {
    const client = await getClient(1);
    expect(client).toEqual(SAMPLE_CLIENT);
    expect(requests.at(-1)?.pathname).toBe("/clients/1");

    const created = await createClient(SAMPLE_INPUT);
    expect(created).toEqual({ id: 500, ...SAMPLE_INPUT });
    const createRequest = requests.at(-1);
    expect(createRequest?.method).toBe("POST");
    expect(createRequest?.pathname).toBe("/clients");
    expect(createRequest?.contentType).toContain("application/json");
    expect(createRequest?.body).toEqual(SAMPLE_INPUT);

    await expect(updateClient(1, SAMPLE_INPUT)).resolves.toBeUndefined();
    const updateRequest = requests.at(-1);
    expect(updateRequest?.method).toBe("PUT");
    expect(updateRequest?.pathname).toBe("/clients/1");
    expect(updateRequest?.body).toEqual(SAMPLE_INPUT);

    await expect(deleteClient(1)).resolves.toBeUndefined();
    const deleteRequest = requests.at(-1);
    expect(deleteRequest?.method).toBe("DELETE");
    expect(deleteRequest?.pathname).toBe("/clients/1");
  });

  it("maps service HTTP failures to ClientsServiceError with status and message", async () => {
    await expect(getClient(404)).rejects.toMatchObject({
      name: "ClientsServiceError",
      status: 404,
      message: "client not found",
    });
    await expect(
      createClient({ ...SAMPLE_INPUT, email: "dupe@example.com" }),
    ).rejects.toMatchObject({
      status: 409,
      message: "client already exists",
    });
    await expect(deleteClient(500)).rejects.toMatchObject({
      status: 500,
      message: "upstream exploded",
    });
  });

  it("rejects malformed service responses with a 502", async () => {
    await expect(getClient(888)).rejects.toMatchObject({
      status: 502,
      message: "Client service returned invalid JSON.",
    });
    await expect(getClient(777)).rejects.toMatchObject({
      status: 502,
      message: "Client service returned an invalid client.",
    });

    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ clients: "not an array" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    await expect(
      listClients({ page: 1, pageSize: 15, sort: "id", order: "asc" }),
    ).rejects.toBeInstanceOf(ClientsServiceError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("wraps network failures as a 502 unavailable error", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(new TypeError("fetch failed"));

    await expect(getClient(1)).rejects.toMatchObject({
      status: 502,
      message: "Client service is unavailable.",
    });
  });

  it("lets Next prerender rejections propagate unchanged", async () => {
    const rejection = Object.assign(new Error("prerender complete"), {
      digest: "HANGING_PROMISE_REJECTION",
    });
    vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(rejection);

    await expect(getClient(1)).rejects.toBe(rejection);
  });
});

describe("clients-service request cancellation", () => {
  function jsonResponse(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  }

  it("forwards the caller abort signal to fetch for every operation", async () => {
    const capturedSignals: Array<AbortSignal | undefined> = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      capturedSignals.push(init?.signal ?? undefined);
      const url = new URL(String(input));
      if (url.pathname === "/clients" && (init?.method ?? "GET") === "GET") {
        return jsonResponse({
          clients: [SAMPLE_CLIENT],
          pagination: { page: 1, page_size: 15, total: 1, total_pages: 1 },
        });
      }
      if ((init?.method ?? "GET") === "DELETE") {
        return new Response(null, { status: 204 });
      }
      return jsonResponse(SAMPLE_CLIENT);
    });

    const operations: Array<{
      name: string;
      run: (signal: AbortSignal) => Promise<unknown>;
    }> = [
      {
        name: "listClients",
        run: (signal) =>
          listClients({ page: 1, pageSize: 15, sort: "id", order: "asc" }, { signal }),
      },
      { name: "getClient", run: (signal) => getClient(1, { signal }) },
      { name: "createClient", run: (signal) => createClient(SAMPLE_INPUT, { signal }) },
      { name: "updateClient", run: (signal) => updateClient(1, SAMPLE_INPUT, { signal }) },
      { name: "deleteClient", run: (signal) => deleteClient(1, { signal }) },
    ];

    for (const operation of operations) {
      const controller = new AbortController();
      await operation.run(controller.signal);
      const signal = capturedSignals.at(-1);
      expect(signal, `${operation.name} must pass an AbortSignal to fetch`).toBeDefined();
      expect(signal?.aborted, `${operation.name} starts un-aborted`).toBe(false);
      controller.abort();
      expect(
        signal?.aborted,
        `${operation.name} must combine the caller signal with the timeout`,
      ).toBe(true);
    }
  });

  it("rethrows the caller abort reason instead of wrapping it as a 502", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(
      (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          const signal = init?.signal;
          if (!signal) {
            reject(new Error("expected a fetch signal"));
            return;
          }
          signal.addEventListener("abort", () => reject(signal.reason), { once: true });
          setTimeout(() => reject(new Error("fetch signal was not aborted")), 200);
        }),
    );

    const controller = new AbortController();
    const reason = new DOMException("client disconnected", "AbortError");
    const pending = listClients(
      { page: 1, pageSize: 15, sort: "id", order: "asc" },
      { signal: controller.signal },
    );
    controller.abort(reason);

    const error = await pending.then(
      () => undefined,
      (caught: unknown) => caught,
    );
    expect(error).toBe(reason);
  });
});
