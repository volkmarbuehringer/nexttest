import { afterEach, describe, expect, it, vi } from "vitest";
import {
  listsApi,
  toClientListState,
  toClientListSummary,
} from "@/lib/lists-api";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function stubFetch(
  handler: (url: string, init: RequestInit) => Response | Promise<Response>,
) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    return handler(String(input), init ?? {});
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function requestInit(fetchMock: ReturnType<typeof stubFetch>, call = 0): RequestInit {
  return fetchMock.mock.calls[call]![1] ?? {};
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("client list payload parsers", () => {
  it("sanitizes list state and filters unusable items", () => {
    const state = toClientListState({
      id: "3",
      title: "Titel",
      description: "Beschreibung",
      items: [
        { id: "a", label: "A", done: true, priority: "high", tags: ["x", 2] },
        "bad",
        { id: "b", label: "B", priority: "urgent", due: "2026-01-01" },
      ],
      updated_at: "123",
    });
    expect(state).not.toBeNull();
    expect(state!.id).toBe(3);
    expect(state!.title).toBe("Titel");
    expect(state!.description).toBe("Beschreibung");
    expect(state!.updated_at).toBe(123);
    expect(state!.items).toHaveLength(2);
    expect(state!.items[0]).toMatchObject({ id: "a", label: "A", done: true, priority: "high", tags: ["x"] });
    expect(state!.items[1]).not.toHaveProperty("priority");
    expect(state!.items[1]!.due).toBe("2026-01-01");
  });

  it("rejects missing ids and fills summary defaults", () => {
    expect(toClientListState(null)).toBeNull();
    expect(toClientListState({ id: 0 })).toBeNull();
    expect(toClientListState({ id: "abc" })).toBeNull();
    expect(toClientListSummary({ id: 4, title: "Vier" })).toEqual({
      id: 4,
      title: "Vier",
      description: "",
      updated_at: 0,
      count: 0,
      doneCount: 0,
    });
    expect(toClientListSummary({ title: "no id" })).toBeNull();
  });
});

describe("listsApi.getList", () => {
  it("fetches a list with JSON headers and no-store caching", async () => {
    const fetchMock = stubFetch(() =>
      jsonResponse({ id: 5, title: "Fünf", description: "", items: [], updated_at: 10 }),
    );
    const outcome = await listsApi.getList(5);
    expect(outcome).toEqual({
      status: "ok",
      state: { id: 5, title: "Fünf", description: "", items: [], updated_at: 10 },
    });
    expect(fetchMock.mock.calls[0]![0]).toBe("/api/lists/5");
    const init = requestInit(fetchMock);
    expect(init.method).toBe("GET");
    expect(init.cache).toBe("no-store");
    expect((init.headers as Record<string, string>).Accept).toBe("application/json");
    expect(init.signal).toBeUndefined();
  });

  it("maps 404, server errors, malformed payloads and network failures", async () => {
    stubFetch(() => jsonResponse({ error: "List not found." }, 404));
    expect(await listsApi.getList(9)).toEqual({ status: "not_found" });

    stubFetch(() => jsonResponse({ error: "boom" }, 500));
    expect(await listsApi.getList(9)).toEqual({ status: "error", network: false });

    stubFetch(() => jsonResponse({ id: "nope" }, 200));
    expect(await listsApi.getList(9)).toEqual({ status: "error", network: false });

    stubFetch(() => Promise.reject(new TypeError("offline")));
    expect(await listsApi.getList(9)).toEqual({ status: "error", network: true });
  });

  it("passes an abort signal through", async () => {
    const controller = new AbortController();
    const fetchMock = stubFetch(() =>
      jsonResponse({ id: 5, title: "", description: "", items: [], updated_at: 1 }),
    );
    await listsApi.getList(5, controller.signal);
    expect(requestInit(fetchMock).signal).toBe(controller.signal);
  });
});

describe("listsApi.getSummaries", () => {
  it("serializes query parameters and parses the envelope", async () => {
    const fetchMock = stubFetch(() =>
      jsonResponse({
        data: [
          { id: 1, title: "A", description: "", updated_at: 10, count: 2, doneCount: 1 },
          { id: "bad" },
          { id: 2, title: "B", description: "D", updated_at: 20, count: 0, doneCount: 0 },
        ],
        hasMore: true,
        offset: 15,
        total: 42,
      }),
    );
    const outcome = await listsApi.getSummaries({
      offset: 15,
      limit: 30,
      filter: "  foo  ",
      sort: "name",
    });
    expect(outcome).toEqual({
      status: "ok",
      data: [
        { id: 1, title: "A", description: "", updated_at: 10, count: 2, doneCount: 1 },
        { id: 2, title: "B", description: "D", updated_at: 20, count: 0, doneCount: 0 },
      ],
      hasMore: true,
      offset: 15,
      total: 42,
    });
    expect(fetchMock.mock.calls[0]![0]).toBe(
      "/api/lists?offset=15&limit=30&sort=name&filter=foo",
    );
  });

  it("omits a blank filter and defaults the sort", async () => {
    const fetchMock = stubFetch(() =>
      jsonResponse({ data: [], hasMore: false, offset: 0, total: 0 }),
    );
    const outcome = await listsApi.getSummaries({ offset: 0, limit: 15, filter: "   " });
    expect(outcome.status).toBe("ok");
    expect(fetchMock.mock.calls[0]![0]).toBe("/api/lists?offset=0&limit=15&sort=recent");
  });

  it("reports HTTP and network failures", async () => {
    stubFetch(() => jsonResponse({}, 401));
    expect(await listsApi.getSummaries({ offset: 0, limit: 15 })).toEqual({
      status: "error",
      network: false,
    });
    stubFetch(() => Promise.reject(new Error("down")));
    expect(await listsApi.getSummaries({ offset: 0, limit: 15 })).toEqual({
      status: "error",
      network: true,
    });
  });
});

describe("listsApi.createList", () => {
  it("posts JSON and returns the created state", async () => {
    const fetchMock = stubFetch((_url, init) => {
      expect(init.method).toBe("POST");
      expect(JSON.parse(String(init.body))).toEqual({
        title: "Neu",
        description: "Beschreibung",
        items: [{ id: "x", label: "Punkt" }],
      });
      return jsonResponse(
        { id: 8, title: "Neu", description: "Beschreibung", items: [{ id: "x", label: "Punkt" }], updated_at: 50 },
        201,
      );
    });
    const outcome = await listsApi.createList({
      title: "Neu",
      description: "Beschreibung",
      items: [{ id: "x", label: "Punkt" }],
    });
    expect(outcome).toEqual({
      status: "ok",
      state: {
        id: 8,
        title: "Neu",
        description: "Beschreibung",
        items: [{ id: "x", label: "Punkt" }],
        updated_at: 50,
      },
    });
    expect(fetchMock.mock.calls[0]![0]).toBe("/api/lists");
    const headers = requestInit(fetchMock).headers as Record<string, string>;
    expect(headers["Content-Type"]).toBe("application/json");
  });

  it("returns errors for rejected and network-failed creates", async () => {
    stubFetch(() => jsonResponse({ error: "A title or description is required." }, 400));
    expect(
      await listsApi.createList({ title: "", description: "", items: [] }),
    ).toEqual({ status: "error", network: false });
    stubFetch(() => Promise.reject(new Error("offline")));
    expect(
      await listsApi.createList({ title: "X", description: "", items: [] }),
    ).toEqual({ status: "error", network: true });
  });
});

describe("listsApi.patchList", () => {
  it("sends If-Match and a partial JSON body", async () => {
    const fetchMock = stubFetch(() =>
      jsonResponse({ id: 3, title: "Neu", description: "", items: [], updated_at: 200 }),
    );
    const outcome = await listsApi.patchList(3, { title: "Neu" }, 100);
    expect(outcome).toEqual({
      status: "ok",
      state: { id: 3, title: "Neu", description: "", items: [], updated_at: 200 },
    });
    expect(fetchMock.mock.calls[0]![0]).toBe("/api/lists/3");
    const init = requestInit(fetchMock);
    expect(init.method).toBe("PATCH");
    expect((init.headers as Record<string, string>)["If-Match"]).toBe("100");
    expect(JSON.parse(String(init.body))).toEqual({ title: "Neu" });
  });

  it("omits If-Match when no precondition is supplied", async () => {
    const fetchMock = stubFetch(() =>
      jsonResponse({ id: 3, title: "", description: "", items: [], updated_at: 1 }),
    );
    await listsApi.patchList(3, { items: [] });
    const headers = requestInit(fetchMock).headers as Record<string, string>;
    expect(headers["If-Match"]).toBeUndefined();
  });

  it("maps 409 to conflict with the server state", async () => {
    stubFetch(() =>
      jsonResponse(
        { id: 3, title: "Server", description: "", items: [], updated_at: 300 },
        409,
      ),
    );
    expect(await listsApi.patchList(3, { title: "Local" }, 100)).toEqual({
      status: "conflict",
      state: { id: 3, title: "Server", description: "", items: [], updated_at: 300 },
    });
  });

  it("maps 404, other statuses and network failures", async () => {
    stubFetch(() => jsonResponse({ error: "List not found." }, 404));
    expect(await listsApi.patchList(3, { title: "x" }, 1)).toEqual({ status: "not_found" });
    stubFetch(() => jsonResponse({ error: "bad" }, 400));
    expect(await listsApi.patchList(3, { title: "x" }, 1)).toEqual({
      status: "error",
      network: false,
    });
    stubFetch(() => jsonResponse({}, 409));
    expect(await listsApi.patchList(3, { title: "x" }, 1)).toEqual({
      status: "error",
      network: false,
    });
    stubFetch(() => Promise.reject(new Error("offline")));
    expect(await listsApi.patchList(3, { title: "x" }, 1)).toEqual({
      status: "error",
      network: true,
    });
  });
});

describe("listsApi.deleteList and restoreList", () => {
  it("deletes and returns the deleted summary", async () => {
    const fetchMock = stubFetch(() =>
      jsonResponse({ deleted: { id: 6, title: "Sechs", description: "D" } }),
    );
    expect(await listsApi.deleteList(6)).toEqual({
      status: "ok",
      deleted: { id: 6, title: "Sechs", description: "D" },
    });
    expect(fetchMock.mock.calls[0]![0]).toBe("/api/lists/6");
    expect(requestInit(fetchMock).method).toBe("DELETE");
  });

  it("handles delete errors", async () => {
    stubFetch(() => jsonResponse({ error: "List not found." }, 404));
    expect(await listsApi.deleteList(6)).toEqual({ status: "not_found" });
    stubFetch(() => jsonResponse({ deleted: {} }, 200));
    expect(await listsApi.deleteList(6)).toEqual({ status: "error", network: false });
    stubFetch(() => Promise.reject(new Error("offline")));
    expect(await listsApi.deleteList(6)).toEqual({ status: "error", network: true });
  });

  it("restores without a request body and maps statuses", async () => {
    const fetchMock = stubFetch(() =>
      jsonResponse({ restored: true, status: "already_active" }),
    );
    expect(await listsApi.restoreList(7)).toEqual({
      status: "ok",
      statusText: "already_active",
    });
    expect(fetchMock.mock.calls[0]![0]).toBe("/api/lists/7/restore");
    const init = requestInit(fetchMock);
    expect(init.method).toBe("POST");
    expect(init.body).toBeUndefined();

    stubFetch(() => jsonResponse({ error: "List not found." }, 404));
    expect(await listsApi.restoreList(7)).toEqual({ status: "not_found" });
    stubFetch(() => Promise.reject(new Error("offline")));
    expect(await listsApi.restoreList(7)).toEqual({ status: "error", network: true });
  });
});

describe("listsApi.sendKeepalivePatch", () => {
  it("sends a keepalive PATCH with If-Match and swallows failures", async () => {
    const fetchMock = stubFetch(() => Promise.reject(new Error("unloading")));
    expect(() => listsApi.sendKeepalivePatch(4, { items: [] }, 77)).not.toThrow();
    expect(fetchMock.mock.calls[0]![0]).toBe("/api/lists/4");
    const init = requestInit(fetchMock);
    expect(init.method).toBe("PATCH");
    expect(init.keepalive).toBe(true);
    expect((init.headers as Record<string, string>)["If-Match"]).toBe("77");
    expect((init.headers as Record<string, string>)["Content-Type"]).toBe("application/json");
    expect(JSON.parse(String(init.body))).toEqual({ items: [] });
    await Promise.resolve();
  });
});

describe("listsApi.searchTargets", () => {
  it("searches targets with a trimmed filter and parses rows", async () => {
    const fetchMock = stubFetch(() =>
      jsonResponse({
        data: [
          { id: 8, title: "Einkaufen", description: "", count: 2, doneCount: 1, updated_at: 5 },
          { id: "bad" },
          { id: 9, title: "", description: "Ohne Titel", count: "3", updated_at: 4 },
        ],
        hasMore: true,
      }),
    );
    const outcome = await listsApi.searchTargets("  eink  ");
    expect(outcome).toEqual({
      status: "ok",
      targets: [
        { id: 8, title: "Einkaufen", description: "", count: 2, doneCount: 1, updated_at: 5 },
        { id: 9, title: "", description: "Ohne Titel", count: 3, doneCount: 0, updated_at: 4 },
      ],
      hasMore: true,
    });
    expect(fetchMock.mock.calls[0]![0]).toBe("/api/lists/targets?limit=100&filter=eink");
    const init = requestInit(fetchMock);
    expect(init.method).toBe("GET");
    expect(init.cache).toBe("no-store");
  });

  it("omits a blank filter and maps failures", async () => {
    const fetchMock = stubFetch(() => jsonResponse({ data: [], hasMore: false }));
    expect(await listsApi.searchTargets("   ")).toEqual({
      status: "ok",
      targets: [],
      hasMore: false,
    });
    expect(fetchMock.mock.calls[0]![0]).toBe("/api/lists/targets?limit=100");
    stubFetch(() => jsonResponse({}, 401));
    expect(await listsApi.searchTargets("x")).toEqual({ status: "error", network: false });
    stubFetch(() => Promise.reject(new Error("offline")));
    expect(await listsApi.searchTargets("x")).toEqual({ status: "error", network: true });
  });
});

describe("listsApi.insertList", () => {
  it("posts the source id with If-Match and parses the updated target", async () => {
    const fetchMock = stubFetch(() =>
      jsonResponse({ id: 7, title: "Host", description: "", items: [], updated_at: 99 }),
    );
    expect(await listsApi.insertList(7, 8, 11)).toEqual({
      status: "ok",
      state: { id: 7, title: "Host", description: "", items: [], updated_at: 99 },
    });
    expect(fetchMock.mock.calls[0]![0]).toBe("/api/lists/7/insert-list");
    const init = requestInit(fetchMock);
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>)["If-Match"]).toBe("11");
    expect(JSON.parse(String(init.body))).toEqual({ sourceId: 8 });
  });

  it("maps conflict, not found, bad request and failures", async () => {
    stubFetch(() =>
      jsonResponse({ id: 7, title: "Aktuell", description: "", items: [], updated_at: 12 }, 409),
    );
    expect(await listsApi.insertList(7, 8, 11)).toEqual({
      status: "conflict",
      state: { id: 7, title: "Aktuell", description: "", items: [], updated_at: 12 },
    });
    stubFetch(() => jsonResponse({ error: "nope" }, 404));
    expect(await listsApi.insertList(7, 8, 11)).toEqual({ status: "not_found" });
    stubFetch(() => jsonResponse({ error: "bad" }, 400));
    expect(await listsApi.insertList(7, 8, 11)).toEqual({ status: "bad_request" });
    stubFetch(() => jsonResponse({ error: "boom" }, 500));
    expect(await listsApi.insertList(7, 8, 11)).toEqual({ status: "error", network: false });
    stubFetch(() => Promise.reject(new Error("offline")));
    expect(await listsApi.insertList(7, 8, 11)).toEqual({ status: "error", network: true });
  });
});

describe("listsApi.copyList", () => {
  it("posts to the copy endpoint and maps outcomes", async () => {
    const fetchMock = stubFetch(() =>
      jsonResponse({ id: 9, title: "Kopie", description: "", items: [], updated_at: 5 }),
    );
    expect(await listsApi.copyList(7)).toEqual({
      status: "ok",
      state: { id: 9, title: "Kopie", description: "", items: [], updated_at: 5 },
    });
    expect(fetchMock.mock.calls[0]![0]).toBe("/api/lists/7/copy");
    expect(requestInit(fetchMock).method).toBe("POST");
    stubFetch(() => jsonResponse({ error: "nope" }, 404));
    expect(await listsApi.copyList(7)).toEqual({ status: "not_found" });
    stubFetch(() => jsonResponse({}, 500));
    expect(await listsApi.copyList(7)).toEqual({ status: "error", network: false });
    stubFetch(() => Promise.reject(new Error("offline")));
    expect(await listsApi.copyList(7)).toEqual({ status: "error", network: true });
  });
});

describe("listsApi.copyItems", () => {
  it("posts item ids with If-Match and parses target + copied count", async () => {
    const fetchMock = stubFetch(() =>
      jsonResponse({
        id: 2,
        title: "Ziel",
        description: "",
        items: [{ id: "n", label: "Neu" }],
        updated_at: 44,
        copied: 1,
      }),
    );
    expect(await listsApi.copyItems(1, 2, ["a"], 33)).toEqual({
      status: "ok",
      copied: 1,
      target: {
        id: 2,
        title: "Ziel",
        description: "",
        items: [{ id: "n", label: "Neu" }],
        updated_at: 44,
      },
    });
    expect(fetchMock.mock.calls[0]![0]).toBe("/api/lists/1/copy-items");
    const init = requestInit(fetchMock);
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>)["If-Match"]).toBe("33");
    expect(JSON.parse(String(init.body))).toEqual({ targetId: 2, itemIds: ["a"] });
  });

  it("maps conflict, not found, bad request and failures", async () => {
    stubFetch(() =>
      jsonResponse({ id: 1, title: "Aktuell", description: "", items: [], updated_at: 12 }, 409),
    );
    expect(await listsApi.copyItems(1, 2, ["a"], 11)).toEqual({
      status: "conflict",
      state: { id: 1, title: "Aktuell", description: "", items: [], updated_at: 12 },
    });
    stubFetch(() => jsonResponse({}, 404));
    expect(await listsApi.copyItems(1, 2, ["a"], 11)).toEqual({ status: "not_found" });
    stubFetch(() => jsonResponse({}, 400));
    expect(await listsApi.copyItems(1, 2, ["a"], 11)).toEqual({ status: "bad_request" });
    stubFetch(() => jsonResponse({}, 500));
    expect(await listsApi.copyItems(1, 2, ["a"], 11)).toEqual({
      status: "error",
      network: false,
    });
    stubFetch(() => Promise.reject(new Error("offline")));
    expect(await listsApi.copyItems(1, 2, ["a"], 11)).toEqual({
      status: "error",
      network: true,
    });
  });
});

describe("listsApi.moveItem and moveItems", () => {
  it("posts single and bulk moves with If-Match and parses both states", async () => {
    const source = { id: 1, title: "Quelle", description: "", items: [], updated_at: 7 };
    const target = { id: 2, title: "Ziel", description: "", items: [], updated_at: 7 };
    const fetchMock = stubFetch(() => jsonResponse({ source, target }));
    expect(await listsApi.moveItem(1, 2, "a", 5)).toEqual({
      status: "ok",
      source,
      target,
    });
    expect(fetchMock.mock.calls[0]![0]).toBe("/api/lists/1/move");
    const init = requestInit(fetchMock);
    expect((init.headers as Record<string, string>)["If-Match"]).toBe("5");
    expect(JSON.parse(String(init.body))).toEqual({ targetId: 2, itemId: "a" });

    const fetchBulk = stubFetch(() => jsonResponse({ source, target, moved: 2 }));
    expect(await listsApi.moveItems(1, 2, ["a", "b"], 6)).toEqual({
      status: "ok",
      source,
      target,
      moved: 2,
    });
    expect(fetchBulk.mock.calls[0]![0]).toBe("/api/lists/1/move-items");
    expect(JSON.parse(String(requestInit(fetchBulk).body))).toEqual({
      targetId: 2,
      itemIds: ["a", "b"],
    });
  });

  it("maps conflict, not found, bad request and failures for both", async () => {
    stubFetch(() =>
      jsonResponse({ id: 1, title: "Aktuell", description: "", items: [], updated_at: 12 }, 409),
    );
    expect(await listsApi.moveItem(1, 2, "a", 11)).toEqual({
      status: "conflict",
      state: { id: 1, title: "Aktuell", description: "", items: [], updated_at: 12 },
    });
    stubFetch(() =>
      jsonResponse({ id: 1, title: "Aktuell", description: "", items: [], updated_at: 12 }, 409),
    );
    expect(await listsApi.moveItems(1, 2, ["a"], 11)).toEqual({
      status: "conflict",
      state: { id: 1, title: "Aktuell", description: "", items: [], updated_at: 12 },
    });
    stubFetch(() => jsonResponse({}, 404));
    expect(await listsApi.moveItem(1, 2, "a", 11)).toEqual({ status: "not_found" });
    stubFetch(() => jsonResponse({}, 400));
    expect(await listsApi.moveItems(1, 2, ["a"], 11)).toEqual({ status: "bad_request" });
    stubFetch(() => jsonResponse({ source: {}, target: {} }, 200));
    expect(await listsApi.moveItem(1, 2, "a", 11)).toEqual({
      status: "error",
      network: false,
    });
    stubFetch(() => Promise.reject(new Error("offline")));
    expect(await listsApi.moveItems(1, 2, ["a"], 11)).toEqual({
      status: "error",
      network: true,
    });
  });
});

describe("listsApi.merge", () => {
  it("posts the target id with If-Match and parses the target", async () => {
    const fetchMock = stubFetch(() =>
      jsonResponse({ id: 2, title: "Ziel", description: "", items: [], updated_at: 9 }),
    );
    expect(await listsApi.merge(1, 2, 4)).toEqual({
      status: "ok",
      target: { id: 2, title: "Ziel", description: "", items: [], updated_at: 9 },
    });
    expect(fetchMock.mock.calls[0]![0]).toBe("/api/lists/1/merge");
    const init = requestInit(fetchMock);
    expect((init.headers as Record<string, string>)["If-Match"]).toBe("4");
    expect(JSON.parse(String(init.body))).toEqual({ targetId: 2 });
  });

  it("maps conflict, bad request and failures", async () => {
    stubFetch(() =>
      jsonResponse({ id: 1, title: "Aktuell", description: "", items: [], updated_at: 12 }, 409),
    );
    expect(await listsApi.merge(1, 2, 11)).toEqual({
      status: "conflict",
      state: { id: 1, title: "Aktuell", description: "", items: [], updated_at: 12 },
    });
    stubFetch(() => jsonResponse({}, 404));
    expect(await listsApi.merge(1, 2, 11)).toEqual({ status: "not_found" });
    stubFetch(() => jsonResponse({}, 400));
    expect(await listsApi.merge(1, 2, 11)).toEqual({ status: "bad_request" });
    stubFetch(() => Promise.reject(new Error("offline")));
    expect(await listsApi.merge(1, 2, 11)).toEqual({ status: "error", network: true });
  });
});
