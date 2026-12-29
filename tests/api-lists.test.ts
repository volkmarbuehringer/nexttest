import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { DELETE as deleteListRoute, GET as getListRoute, PATCH as patchListRoute } from "@/app/api/lists/[id]/route";
import { POST as copyItemsRoute } from "@/app/api/lists/[id]/copy-items/route";
import { POST as copyListRoute } from "@/app/api/lists/[id]/copy/route";
import { POST as insertListRoute } from "@/app/api/lists/[id]/insert-list/route";
import { POST as mergeListRoute } from "@/app/api/lists/[id]/merge/route";
import { POST as moveRoute } from "@/app/api/lists/[id]/move/route";
import { POST as moveItemsRoute } from "@/app/api/lists/[id]/move-items/route";
import { POST as restoreListRoute } from "@/app/api/lists/[id]/restore/route";
import { GET as getListsRoute, POST as createListRoute } from "@/app/api/lists/route";
import { GET as getTargetsRoute } from "@/app/api/lists/targets/route";
import { SESSION_COOKIE_NAME } from "@/lib/auth-constants";
import type { ListItem, ListState } from "@/lib/list-types";
import type { AuthUser, UserRole } from "@/lib/types";
import {
  closeTestPool,
  createSessionCookie,
  getSeededUser,
  resetListsTable,
} from "./helpers/database";

const BASE_URL = "http://localhost/api/lists";
const AUTH_REQUIRED = "Authentication required.";

interface Actor {
  user: AuthUser;
  cookie: string;
}

interface SummaryEnvelope {
  data: Array<{
    id: number;
    title: string;
    description: string;
    updated_at: number;
    count: number;
    doneCount: number;
  }>;
  hasMore: boolean;
  offset: number;
  total: number;
}

interface ErrorEnvelope {
  error: string;
}

let userActor: Actor;
let adminActor: Actor;

async function createActor(role: UserRole): Promise<Actor> {
  const user = await getSeededUser(role);
  return { user, cookie: await createSessionCookie(user.id) };
}

function headersFor(
  cookie: string | undefined,
  extra: Record<string, string> = {},
): Record<string, string> {
  return cookie ? { ...extra, Cookie: cookie } : extra;
}

function jsonRequest(
  url: string,
  method: string,
  body: unknown,
  cookie?: string,
  extraHeaders: Record<string, string> = {},
): Request {
  return new Request(url, {
    method,
    headers: headersFor(cookie, { "Content-Type": "application/json", ...extraHeaders }),
    body: JSON.stringify(body),
  });
}

function getRequest(url: string, cookie?: string, extraHeaders: Record<string, string> = {}): Request {
  return new Request(url, { headers: headersFor(cookie, extraHeaders) });
}

function postRequest(url: string, cookie?: string, extraHeaders: Record<string, string> = {}): Request {
  return new Request(url, { method: "POST", headers: headersFor(cookie, extraHeaders) });
}

function idContext(id: string | number): { params: Promise<{ id: string }> } {
  return { params: Promise.resolve({ id: String(id) }) };
}

async function expectError(response: Response, status: number): Promise<string> {
  expect(response.status).toBe(status);
  const data = (await response.json()) as ErrorEnvelope;
  expect(typeof data.error).toBe("string");
  expect(data.error.length).toBeGreaterThan(0);
  return data.error;
}

async function createViaApi(
  payload: Record<string, unknown>,
  actor: Actor = userActor,
): Promise<ListState> {
  const response = await createListRoute(
    jsonRequest(BASE_URL, "POST", payload, actor.cookie),
  );
  expect(response.status).toBe(201);
  return (await response.json()) as ListState;
}

async function patchViaApi(
  id: number,
  payload: Record<string, unknown>,
  actor: Actor = userActor,
  headers: Record<string, string> = {},
): Promise<Response> {
  return patchListRoute(
    jsonRequest(`${BASE_URL}/${id}`, "PATCH", payload, actor.cookie, headers),
    idContext(id),
  );
}

async function createTwoLists(actor: Actor = userActor): Promise<{ source: ListState; target: ListState }> {
  const source = await createViaApi(
    {
      title: "Source",
      items: [
        { id: "s1", label: "Alpha", priority: "high", done: false },
        { id: "s2", label: "Beta" },
        { id: "s3", label: "Gamma", due: "2026-01-02", tags: ["x"] },
      ],
    },
    actor,
  );
  const target = await createViaApi(
    { title: "Target", items: [{ id: "t1", label: "Existing" }] },
    actor,
  );
  return { source, target };
}

beforeEach(async () => {
  await resetListsTable();
  userActor = await createActor("user");
  adminActor = await createActor("admin");
});

afterAll(async () => {
  await closeTestPool();
});

describe("authentication and origin checks", () => {
  it("rejects unauthenticated requests to every endpoint with 401", async () => {
    const { source, target } = await createTwoLists();
    const url = `${BASE_URL}/${source.id}`;
    const context = idContext(source.id);
    const responses = [
      await getListsRoute(getRequest(BASE_URL)),
      await getTargetsRoute(getRequest(`${BASE_URL}/targets`)),
      await createListRoute(jsonRequest(BASE_URL, "POST", { title: "x" })),
      await getListRoute(getRequest(url), context),
      await patchListRoute(jsonRequest(url, "PATCH", { title: "x" }), context),
      await deleteListRoute(new Request(url, { method: "DELETE" }), context),
      await restoreListRoute(postRequest(`${url}/restore`), context),
      await copyListRoute(postRequest(`${url}/copy`), context),
      await moveRoute(
        jsonRequest(`${url}/move`, "POST", { targetId: target.id, itemId: "s1" }),
        context,
      ),
      await moveItemsRoute(
        jsonRequest(`${url}/move-items`, "POST", { targetId: target.id, itemIds: ["s1"] }),
        context,
      ),
      await mergeListRoute(
        jsonRequest(`${url}/merge`, "POST", { targetId: target.id }),
        context,
      ),
      await copyItemsRoute(
        jsonRequest(`${url}/copy-items`, "POST", { targetId: target.id, itemIds: ["s1"] }),
        context,
      ),
      await insertListRoute(
        jsonRequest(`${url}/insert-list`, "POST", { sourceId: target.id }),
        context,
      ),
    ];
    for (const response of responses) {
      expect(await expectError(response, 401)).toBe(AUTH_REQUIRED);
    }
  });

  it("rejects malformed session cookies with 401", async () => {
    const response = await getListsRoute(
      getRequest(BASE_URL, `${SESSION_COOKIE_NAME}=%E0%A4%A`),
    );
    expect(await expectError(response, 401)).toBe(AUTH_REQUIRED);
  });

  it("rejects cross-origin mutations and allows same-origin mutations", async () => {
    const crossOrigin = await createListRoute(
      jsonRequest(BASE_URL, "POST", { title: "Nope" }, userActor.cookie, {
        Origin: "https://evil.example",
      }),
    );
    expect(await expectError(crossOrigin, 403)).toBe("Cross-origin request rejected.");

    const crossSite = await createListRoute(
      jsonRequest(BASE_URL, "POST", { title: "Nope" }, userActor.cookie, {
        "Sec-Fetch-Site": "cross-site",
      }),
    );
    expect(await expectError(crossSite, 403)).toBe("Cross-origin request rejected.");

    const sameOrigin = await createListRoute(
      jsonRequest(BASE_URL, "POST", { title: "Allowed" }, userActor.cookie, {
        Origin: "http://localhost",
        "Sec-Fetch-Site": "same-origin",
      }),
    );
    expect(sameOrigin.status).toBe(201);

    // Next may normalize request.url (for example localhost while the app was
    // opened via 127.0.0.1); a forwarded Host matching Origin stays same-origin.
    const hostMatched = await createListRoute(
      jsonRequest(BASE_URL, "POST", { title: "Host matched" }, userActor.cookie, {
        Origin: "http://127.0.0.1:4322",
        "x-forwarded-host": "127.0.0.1:4322",
        "Sec-Fetch-Site": "same-origin",
      }),
    );
    expect(hostMatched.status).toBe(201);

    const hostMismatched = await createListRoute(
      jsonRequest(BASE_URL, "POST", { title: "Nope" }, userActor.cookie, {
        Origin: "http://127.0.0.1:4322",
        "x-forwarded-host": "evil.example",
        "Sec-Fetch-Site": "same-origin",
      }),
    );
    expect(await expectError(hostMismatched, 403)).toBe("Cross-origin request rejected.");
  });
});

describe("POST /api/lists and GET /api/lists", () => {
  it("creates a list with a state envelope, Location and ETag", async () => {
    const response = await createListRoute(
      jsonRequest(
        BASE_URL,
        "POST",
        { title: "  Einkauf  ", description: "Wöchentlich", items: [{ label: "Milch" }] },
        userActor.cookie,
      ),
    );
    expect(response.status).toBe(201);
    const state = (await response.json()) as ListState;
    expect(state.title).toBe("Einkauf");
    expect(state.description).toBe("Wöchentlich");
    expect(state.items.length).toBe(1);
    expect(typeof state.items[0]!.id).toBe("string");
    expect(typeof state.updated_at).toBe("number");
    expect(response.headers.get("Location")).toBe(`/api/lists/${state.id}`);
    expect(response.headers.get("ETag")).toBe(String(state.updated_at));
  });

  it("validates create payloads with 400", async () => {
    const cases: Array<[Request, number]> = [
      [
        new Request(BASE_URL, {
          method: "POST",
          headers: headersFor(userActor.cookie, { "Content-Type": "application/json" }),
          body: "{bad json",
        }),
        400,
      ],
      [jsonRequest(BASE_URL, "POST", [], userActor.cookie), 400],
      [jsonRequest(BASE_URL, "POST", {}, userActor.cookie), 400],
      [jsonRequest(BASE_URL, "POST", { title: "   " }, userActor.cookie), 400],
      [jsonRequest(BASE_URL, "POST", { title: 42 }, userActor.cookie), 400],
      [
        jsonRequest(BASE_URL, "POST", { title: "x", items: [{ label: "A", priority: "nope" }] }, userActor.cookie),
        400,
      ],
      [
        jsonRequest(
          BASE_URL,
          "POST",
          { title: "x", items: [{ label: "a".repeat(2001) }] },
          userActor.cookie,
        ),
        400,
      ],
    ];
    for (const [request, status] of cases) {
      const response = await createListRoute(request);
      expect(response.status).toBe(status);
      const body = (await response.json()) as ErrorEnvelope;
      expect(body.error.length).toBeGreaterThan(0);
    }
  });

  it("lists scoped summaries with filters, sorts and pagination", async () => {
    const alpha = await createViaApi(
      { title: "Alpha", items: [{ label: "Needle" }, { label: "Done", done: true }] },
    );
    const zulu = await createViaApi({ title: "Zulu", items: [] });
    await createViaApi({ title: "Admin list", items: [] }, adminActor);

    const empty = (await (await getListsRoute(getRequest(BASE_URL, userActor.cookie))).json()) as SummaryEnvelope;
    expect(empty.total).toBe(2);
    expect(empty.data.map((row) => row.id)).toEqual([zulu.id, alpha.id]);
    expect(empty.data.find((row) => row.id === alpha.id)).toMatchObject({
      count: 2,
      doneCount: 1,
    });

    const byName = (await (
      await getListsRoute(getRequest(`${BASE_URL}?sort=name&limit=1`, userActor.cookie))
    ).json()) as SummaryEnvelope;
    expect(byName.data.map((row) => row.id)).toEqual([alpha.id]);
    expect(byName.hasMore).toBe(true);
    expect(byName.offset).toBe(0);

    const nextPage = (await (
      await getListsRoute(getRequest(`${BASE_URL}?sort=name&limit=1&offset=1`, userActor.cookie))
    ).json()) as SummaryEnvelope;
    expect(nextPage.data.map((row) => row.id)).toEqual([zulu.id]);
    expect(nextPage.hasMore).toBe(false);

    const filtered = (await (
      await getListsRoute(getRequest(`${BASE_URL}?filter=needle`, userActor.cookie))
    ).json()) as SummaryEnvelope;
    expect(filtered.data.map((row) => row.id)).toEqual([alpha.id]);

    const adminView = (await (
      await getListsRoute(getRequest(`${BASE_URL}`, adminActor.cookie))
    ).json()) as SummaryEnvelope;
    expect(adminView.total).toBe(3);

    for (const limit of ["1.5", "1e30", "-1"]) {
      const response = await getListsRoute(
        getRequest(`${BASE_URL}?limit=${limit}`, userActor.cookie),
      );
      expect(response.status).toBe(200);
    }
  });

  it("serves target search with item-label matching and owner scoping", async () => {
    const match = await createViaApi({
      title: "Picker match",
      items: [{ label: "unique-target-label" }],
    });
    await createViaApi({ title: "Other" }, adminActor);

    const response = await getTargetsRoute(
      getRequest(`${BASE_URL}/targets?filter=unique-target-label`, userActor.cookie),
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as SummaryEnvelope;
    expect(body.data.map((row) => row.id)).toEqual([match.id]);
    expect(body.data[0]).toMatchObject({ count: 1, doneCount: 0 });
  });
});

describe("GET/PATCH/DELETE /api/lists/:id", () => {
  it("returns a list with ETag and 400/404 for invalid/missing ids", async () => {
    const created = await createViaApi({ title: "Read me", items: [{ label: "A" }] });
    const response = await getListRoute(
      getRequest(`${BASE_URL}/${created.id}`, userActor.cookie),
      idContext(created.id),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("ETag")).toBe(String(created.updated_at));
    expect(await response.json()).toEqual(created);

    expect(
      await expectError(
        await getListRoute(getRequest(`${BASE_URL}/abc`, userActor.cookie), idContext("abc")),
        400,
      ),
    ).toBe("Invalid list ID.");
    expect(
      await expectError(
        await getListRoute(getRequest(`${BASE_URL}/999999`, userActor.cookie), idContext(999999)),
        404,
      ),
    ).toBe("List not found.");

    const adminOwned = await createViaApi({ title: "Admin only" }, adminActor);
    expect(
      await expectError(
        await getListRoute(
          getRequest(`${BASE_URL}/${adminOwned.id}`, userActor.cookie),
          idContext(adminOwned.id),
        ),
        404,
      ),
    ).toBe("List not found.");
  });

  it("patches partially, preserves omitted fields and supports If-Match header and body fallback", async () => {
    const created = await createViaApi({
      title: "Before",
      description: "Desc",
      items: [{ id: "1", label: "Item" }],
    });

    const first = await patchViaApi(
      created.id,
      { description: "After" },
      userActor,
      { "If-Match": String(created.updated_at) },
    );
    expect(first.status).toBe(200);
    const firstState = (await first.json()) as ListState;
    expect(firstState.title).toBe("Before");
    expect(firstState.description).toBe("After");
    expect(firstState.items).toEqual(created.items);
    expect(firstState.updated_at).toBeGreaterThan(created.updated_at);
    expect(first.headers.get("ETag")).toBe(String(firstState.updated_at));

    const itemsOnly = await patchViaApi(
      created.id,
      { items: [{ label: "Replacement" }] },
      userActor,
      { "If-Match": String(firstState.updated_at) },
    );
    expect(itemsOnly.status).toBe(200);
    const itemsState = (await itemsOnly.json()) as ListState;
    expect(itemsState.description).toBe("After");
    expect(itemsState.items).toHaveLength(1);
    expect(itemsState.items[0]!.label).toBe("Replacement");

    const bodyFallback = await patchViaApi(created.id, {
      items: [],
      _if_match: String(itemsState.updated_at),
    });
    expect(bodyFallback.status).toBe(200);
    const cleared = (await bodyFallback.json()) as ListState;
    expect(cleared.items).toEqual([]);
    expect(cleared.description).toBe("After");

    const clearTitle = await patchViaApi(created.id, { title: "" }, userActor, {
      "If-Match": String(cleared.updated_at),
    });
    expect(clearTitle.status).toBe(200);
    expect(((await clearTitle.json()) as ListState).title).toBe("");
  });

  it("returns 409 with the current row and ETag on stale If-Match", async () => {
    const created = await createViaApi({ title: "Conflict", description: "Original" });
    const first = await patchViaApi(created.id, { description: "First" }, userActor, {
      "If-Match": String(created.updated_at),
    });
    const firstState = (await first.json()) as ListState;

    const conflict = await patchViaApi(created.id, { description: "Stale" }, userActor, {
      "If-Match": String(created.updated_at),
    });
    expect(conflict.status).toBe(409);
    expect(conflict.headers.get("ETag")).toBe(String(firstState.updated_at));
    expect((await conflict.json()) as ListState).toEqual(firstState);

    const unchanged = await getListRoute(
      getRequest(`${BASE_URL}/${created.id}`, userActor.cookie),
      idContext(created.id),
    );
    expect(((await unchanged.json()) as ListState).description).toBe("First");
  });

  it("rejects malformed preconditions, empty bodies and invalid items with 400", async () => {
    const created = await createViaApi({ title: "Valid", items: [{ label: "A" }] });
    for (const bad of ["abc", "-1", "1.5"]) {
      const response = await patchViaApi(
        created.id,
        { title: "Nope" },
        userActor,
        { "If-Match": bad },
      );
      expect(await expectError(response, 400)).toBe("Invalid If-Match precondition.");
    }
    expect(
      await expectError(await patchViaApi(created.id, {}), 400),
    ).toBe("At least title, description or items is required.");
    expect(
      await expectError(
        await patchViaApi(created.id, { items: [{ label: "A", priority: "urgent" }] }),
        400,
      ),
    ).toBe("Item priority is invalid.");
    expect(
      await expectError(
        await patchViaApi(created.id, { items: [{ label: "x".repeat(2001) }] }),
        400,
      ),
    ).toContain("fewer");
    expect(
      await patchListRoute(
        new Request(`${BASE_URL}/${created.id}`, {
          method: "PATCH",
          headers: headersFor(userActor.cookie, { "Content-Type": "application/json" }),
          body: JSON.stringify(["not", "an", "object"]),
        }),
        idContext(created.id),
      ).then((response) => response.status),
    ).toBe(400);
  });

  it("enforces owner scope and admin access on patch, delete and restore", async () => {
    const created = await createViaApi({ title: "Owned", items: [{ label: "A" }] });
    const adminPatch = await patchViaApi(created.id, { title: "Admin patched" }, adminActor);
    expect(adminPatch.status).toBe(200);
    expect(((await adminPatch.json()) as ListState).title).toBe("Admin patched");

    const adminOwned = await createViaApi({ title: "Admin only", items: [{ label: "B" }] }, adminActor);
    expect(
      await expectError(await patchViaApi(adminOwned.id, { title: "Hack" }, userActor), 404),
    ).toBe("List not found.");
    expect(
      await expectError(
        await deleteListRoute(
          new Request(`${BASE_URL}/${adminOwned.id}`, {
            method: "DELETE",
            headers: headersFor(userActor.cookie),
          }),
          idContext(adminOwned.id),
        ),
        404,
      ),
    ).toBe("List not found.");
    expect(
      await expectError(
        await restoreListRoute(
          postRequest(`${BASE_URL}/${adminOwned.id}/restore`, userActor.cookie),
          idContext(adminOwned.id),
        ),
        404,
      ),
    ).toBe("List not found.");

    const deleted = await deleteListRoute(
      new Request(`${BASE_URL}/${created.id}`, {
        method: "DELETE",
        headers: headersFor(userActor.cookie),
      }),
      idContext(created.id),
    );
    expect(deleted.status).toBe(200);
    expect(await deleted.json()).toEqual({
      deleted: { id: created.id, title: "Admin patched", description: "" },
    });

    expect(
      await expectError(
        await getListRoute(
          getRequest(`${BASE_URL}/${created.id}`, userActor.cookie),
          idContext(created.id),
        ),
        404,
      ),
    ).toBe("List not found.");
    expect(
      await expectError(
        await patchViaApi(created.id, { title: "Gone" }, userActor, {
          "If-Match": String(created.updated_at),
        }),
        404,
      ),
    ).toBe("List not found.");
    expect(
      await expectError(
        await deleteListRoute(
          new Request(`${BASE_URL}/${created.id}`, {
            method: "DELETE",
            headers: headersFor(userActor.cookie),
          }),
          idContext(created.id),
        ),
        404,
      ),
    ).toBe("List not found.");

    const restore = await restoreListRoute(
      postRequest(`${BASE_URL}/${created.id}/restore`, userActor.cookie),
      idContext(created.id),
    );
    expect(restore.status).toBe(200);
    expect(await restore.json()).toEqual({ restored: true, status: "restored" });
    const restoredList = await getListRoute(
      getRequest(`${BASE_URL}/${created.id}`, userActor.cookie),
      idContext(created.id),
    );
    expect(restoredList.status).toBe(200);

    const restoreAgain = await restoreListRoute(
      postRequest(`${BASE_URL}/${created.id}/restore`, userActor.cookie),
      idContext(created.id),
    );
    expect(await restoreAgain.json()).toEqual({ restored: true, status: "already_active" });
    expect(
      await expectError(
        await restoreListRoute(
          postRequest(`${BASE_URL}/999999/restore`, userActor.cookie),
          idContext(999999),
        ),
        404,
      ),
    ).toBe("List not found.");
    expect(
      await expectError(
        await deleteListRoute(
          new Request(`${BASE_URL}/abc`, {
            method: "DELETE",
            headers: headersFor(userActor.cookie),
          }),
          idContext("abc"),
        ),
        400,
      ),
    ).toBe("Invalid list ID.");
  });
});

describe("copy", () => {
  it("copies with fresh ids and redirects metadata; enforces scope", async () => {
    const source = await createViaApi({
      title: "Einkauf",
      description: "Wöchentlich",
      items: [{ id: "a", label: "Milch", priority: "high" }],
    });
    const response = await copyListRoute(
      postRequest(`${BASE_URL}/${source.id}/copy`, userActor.cookie),
      idContext(source.id),
    );
    expect(response.status).toBe(201);
    const copy = (await response.json()) as ListState;
    expect(copy.id).not.toBe(source.id);
    expect(copy.title).toBe("Einkauf (Kopie)");
    expect(copy.items[0]!.label).toBe("Milch");
    expect(copy.items[0]!.priority).toBe("high");
    expect(copy.items[0]!.id).not.toBe("a");
    expect(response.headers.get("Location")).toBe(`/api/lists/${copy.id}`);
    expect(response.headers.get("ETag")).toBe(String(copy.updated_at));

    expect(
      await expectError(
        await copyListRoute(
          postRequest(`${BASE_URL}/${source.id}/copy`, userActor.cookie),
          idContext("abc"),
        ),
        400,
      ),
    ).toBe("Invalid list ID.");

    const adminCopy = await copyListRoute(
      postRequest(`${BASE_URL}/${source.id}/copy`, adminActor.cookie),
      idContext(source.id),
    );
    expect(adminCopy.status).toBe(201);
    const adminCopied = (await adminCopy.json()) as ListState;
    expect(adminCopied.id).not.toBe(source.id);
    expect(
      await expectError(
        await getListRoute(
          getRequest(`${BASE_URL}/${adminCopied.id}`, userActor.cookie),
          idContext(adminCopied.id),
        ),
        404,
      ),
    ).toBe("List not found.");

    const adminSource = await createViaApi({ title: "Admin source" }, adminActor);
    expect(
      await expectError(
        await copyListRoute(
          postRequest(`${BASE_URL}/${adminSource.id}/copy`, userActor.cookie),
          idContext(adminSource.id),
        ),
        404,
      ),
    ).toBe("List not found.");
  });
});

describe("move and move-items", () => {
  it("moves one item and supports _if_match fallback", async () => {
    const { source, target } = await createTwoLists();
    const response = await moveRoute(
      jsonRequest(
        `${BASE_URL}/${source.id}/move`,
        "POST",
        { targetId: target.id, itemId: "s1" },
        userActor.cookie,
        { "If-Match": String(source.updated_at) },
      ),
      idContext(source.id),
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as { source: ListState; target: ListState };
    expect(body.source.items.map((item) => item.id)).toEqual(["s2", "s3"]);
    expect(body.target.items.map((item) => item.id)).toEqual(["t1", "s1"]);
    expect(body.source.updated_at).toBeGreaterThan(source.updated_at);
    expect(body.target.updated_at).toBeGreaterThan(target.updated_at);

    const fallbackSource = await createViaApi({ title: "Fallback", items: [{ id: "f1", label: "F" }] });
    const fallback = await moveRoute(
      jsonRequest(`${BASE_URL}/${fallbackSource.id}/move`, "POST", {
        targetId: target.id,
        itemId: "f1",
        _if_match: String(fallbackSource.updated_at),
      }, userActor.cookie),
      idContext(fallbackSource.id),
    );
    expect(fallback.status).toBe(200);
  });

  it("rejects move errors with 400/404/409", async () => {
    const { source, target } = await createTwoLists();
    expect(
      await expectError(
        await moveRoute(
          jsonRequest(`${BASE_URL}/${source.id}/move`, "POST", {
            targetId: target.id,
            itemId: "s1",
          }, userActor.cookie),
          idContext(source.id),
        ),
        400,
      ),
    ).toBe("If-Match precondition is required.");
    expect(
      await expectError(
        await moveRoute(
          jsonRequest(`${BASE_URL}/${source.id}/move`, "POST", {
            targetId: target.id,
            itemId: "s1",
          }, userActor.cookie, { "If-Match": "nope" }),
          idContext(source.id),
        ),
        400,
      ),
    ).toBe("Invalid If-Match precondition.");
    expect(
      await expectError(
        await moveRoute(
          jsonRequest(`${BASE_URL}/${source.id}/move`, "POST", {
            targetId: source.id,
            itemId: "s1",
          }, userActor.cookie, { "If-Match": String(source.updated_at) }),
          idContext(source.id),
        ),
        400,
      ),
    ).toBe("Cannot move an item into its own list.");
    expect(
      await expectError(
        await moveRoute(
          jsonRequest(`${BASE_URL}/${source.id}/move`, "POST", {
            targetId: target.id,
            itemId: "missing",
          }, userActor.cookie, { "If-Match": String(source.updated_at) }),
          idContext(source.id),
        ),
        400,
      ),
    ).toBe("Item not found in source list.");
    const stale = await moveRoute(
      jsonRequest(`${BASE_URL}/${source.id}/move`, "POST", {
        targetId: target.id,
        itemId: "s1",
      }, userActor.cookie, { "If-Match": String(source.updated_at - 1) }),
      idContext(source.id),
    );
    expect(stale.status).toBe(409);
    expect(stale.headers.get("ETag")).toBe(String(source.updated_at));
    expect(((await stale.json()) as ListState).id).toBe(source.id);
    expect(
      await expectError(
        await moveRoute(
          jsonRequest(`${BASE_URL}/${source.id}/move`, "POST", {
            targetId: "nope",
            itemId: "s1",
          }, userActor.cookie, { "If-Match": String(source.updated_at) }),
          idContext(source.id),
        ),
        400,
      ),
    ).toBe("Invalid target ID.");
    expect(
      await expectError(
        await moveRoute(
          jsonRequest(`${BASE_URL}/${source.id}/move`, "POST", {
            targetId: target.id,
            itemId: 3,
          }, userActor.cookie, { "If-Match": String(source.updated_at) }),
          idContext(source.id),
        ),
        400,
      ),
    ).toBe("Item id must be a string.");
    const adminSource = await createViaApi({ title: "Admin source", items: [{ id: "a1", label: "A" }] }, adminActor);
    const adminTarget = await createViaApi({ title: "Admin target", items: [] }, adminActor);
    expect(
      await expectError(
        await moveRoute(
          jsonRequest(`${BASE_URL}/${adminSource.id}/move`, "POST", {
            targetId: adminTarget.id,
            itemId: "a1",
          }, userActor.cookie, { "If-Match": String(adminSource.updated_at) }),
          idContext(adminSource.id),
        ),
        404,
      ),
    ).toBe("List not found.");
  });

  it("moves selected items atomically and reports count", async () => {
    const { source, target } = await createTwoLists();
    const response = await moveItemsRoute(
      jsonRequest(
        `${BASE_URL}/${source.id}/move-items`,
        "POST",
        { targetId: target.id, itemIds: ["s3", "s1"] },
        userActor.cookie,
        { "If-Match": String(source.updated_at) },
      ),
      idContext(source.id),
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      source: ListState;
      target: ListState;
      moved: number;
    };
    expect(body.moved).toBe(2);
    expect(body.source.items.map((item) => item.id)).toEqual(["s2"]);
    expect(body.target.items.map((item) => item.id)).toEqual(["t1", "s1", "s3"]);
  });

  it("rejects invalid bulk move requests and rolls back partial selections", async () => {
    const { source, target } = await createTwoLists();
    expect(
      await expectError(
        await moveItemsRoute(
          jsonRequest(`${BASE_URL}/${source.id}/move-items`, "POST", {
            targetId: target.id,
            itemIds: [],
          }, userActor.cookie, { "If-Match": String(source.updated_at) }),
          idContext(source.id),
        ),
        400,
      ),
    ).toBe("At least one item is required.");
    expect(
      await expectError(
        await moveItemsRoute(
          jsonRequest(`${BASE_URL}/${source.id}/move-items`, "POST", {
            targetId: target.id,
            itemIds: ["s1", 4],
          }, userActor.cookie, { "If-Match": String(source.updated_at) }),
          idContext(source.id),
        ),
        400,
      ),
    ).toBe("itemIds must be an array of strings.");
    expect(
      await expectError(
        await moveItemsRoute(
          jsonRequest(`${BASE_URL}/${source.id}/move-items`, "POST", {
            targetId: target.id,
            itemIds: ["s1", "missing"],
          }, userActor.cookie, { "If-Match": String(source.updated_at) }),
          idContext(source.id),
        ),
        400,
      ),
    ).toBe("Selected items not found in source list.");

    const sourceAfter = await getListRoute(
      getRequest(`${BASE_URL}/${source.id}`, userActor.cookie),
      idContext(source.id),
    );
    expect(((await sourceAfter.json()) as ListState).items).toHaveLength(3);

    expect(
      await expectError(
        await moveItemsRoute(
          jsonRequest(`${BASE_URL}/${source.id}/move-items`, "POST", {
            targetId: target.id,
            itemIds: ["s1"],
          }, userActor.cookie),
          idContext(source.id),
        ),
        400,
      ),
    ).toBe("If-Match precondition is required.");
    expect(
      await expectError(
        await moveItemsRoute(
          jsonRequest(`${BASE_URL}/${source.id}/move-items`, "POST", {
            targetId: source.id,
            itemIds: ["s1"],
          }, userActor.cookie, { "If-Match": String(source.updated_at) }),
          idContext(source.id),
        ),
        400,
      ),
    ).toBe("Cannot move items into their own list.");
  });
});

describe("merge, copy-items and insert-list", () => {
  it("merges source items into the target with fresh ids and returns the target state", async () => {
    const { source, target } = await createTwoLists();
    const response = await mergeListRoute(
      jsonRequest(
        `${BASE_URL}/${source.id}/merge`,
        "POST",
        { targetId: target.id },
        userActor.cookie,
        { "If-Match": String(source.updated_at) },
      ),
      idContext(source.id),
    );
    expect(response.status).toBe(200);
    const merged = (await response.json()) as ListState;
    expect(merged.id).toBe(target.id);
    expect(merged.items.map((item) => item.label)).toEqual(["Existing", "Alpha", "Beta", "Gamma"]);
    expect(merged.items.slice(1).map((item) => item.id)).not.toContain("s1");
    const sourceAfter = await getListRoute(
      getRequest(`${BASE_URL}/${source.id}`, userActor.cookie),
      idContext(source.id),
    );
    expect(((await sourceAfter.json()) as ListState).items).toHaveLength(3);
  });

  it("rejects merge errors and returns 409 with the current source and ETag", async () => {
    const { source, target } = await createTwoLists();
    const empty = await createViaApi({ title: "Empty" });
    const stale = await mergeListRoute(
      jsonRequest(
        `${BASE_URL}/${source.id}/merge`,
        "POST",
        { targetId: target.id },
        userActor.cookie,
        { "If-Match": String(source.updated_at - 1) },
      ),
      idContext(source.id),
    );
    expect(stale.status).toBe(409);
    expect(stale.headers.get("ETag")).toBe(String(source.updated_at));
    expect(((await stale.json()) as ListState).id).toBe(source.id);

    expect(
      await expectError(
        await mergeListRoute(
          jsonRequest(`${BASE_URL}/${source.id}/merge`, "POST", { targetId: source.id }, userActor.cookie, {
            "If-Match": String(source.updated_at),
          }),
          idContext(source.id),
        ),
        400,
      ),
    ).toBe("Cannot merge a list into itself.");
    expect(
      await expectError(
        await mergeListRoute(
          jsonRequest(`${BASE_URL}/${empty.id}/merge`, "POST", { targetId: target.id }, userActor.cookie, {
            "If-Match": String(empty.updated_at),
          }),
          idContext(empty.id),
        ),
        400,
      ),
    ).toBe("Source list is empty.");
    expect(
      await expectError(
        await mergeListRoute(
          jsonRequest(`${BASE_URL}/${source.id}/merge`, "POST", { targetId: target.id }, userActor.cookie),
          idContext(source.id),
        ),
        400,
      ),
    ).toBe("If-Match precondition is required.");
    const adminTarget = await createViaApi({ title: "Admin target", items: [] }, adminActor);
    expect(
      await expectError(
        await mergeListRoute(
          jsonRequest(`${BASE_URL}/${source.id}/merge`, "POST", { targetId: adminTarget.id }, userActor.cookie, {
            "If-Match": String(source.updated_at),
          }),
          idContext(source.id),
        ),
        404,
      ),
    ).toBe("List not found.");
  });

  it("copies selected items and returns target state with copied count", async () => {
    const { source, target } = await createTwoLists();
    const response = await copyItemsRoute(
      jsonRequest(
        `${BASE_URL}/${source.id}/copy-items`,
        "POST",
        { targetId: target.id, itemIds: ["s3", "s1"] },
        userActor.cookie,
        { "If-Match": String(source.updated_at) },
      ),
      idContext(source.id),
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as ListState & { copied: number };
    expect(body.id).toBe(target.id);
    expect(body.copied).toBe(2);
    expect(body.items.map((item) => item.label)).toEqual(["Existing", "Alpha", "Gamma"]);
    expect(body.items[1]!.id).not.toBe("s1");
  });

  it("rejects copy-items errors and stale preconditions", async () => {
    const { source, target } = await createTwoLists();
    expect(
      await expectError(
        await copyItemsRoute(
          jsonRequest(`${BASE_URL}/${source.id}/copy-items`, "POST", {
            targetId: target.id,
            itemIds: [],
          }, userActor.cookie, { "If-Match": String(source.updated_at) }),
          idContext(source.id),
        ),
        400,
      ),
    ).toBe("At least one item is required.");
    expect(
      await expectError(
        await copyItemsRoute(
          jsonRequest(`${BASE_URL}/${source.id}/copy-items`, "POST", {
            targetId: source.id,
            itemIds: ["s1"],
          }, userActor.cookie, { "If-Match": String(source.updated_at) }),
          idContext(source.id),
        ),
        400,
      ),
    ).toBe("Cannot copy items into the same list.");
    expect(
      await expectError(
        await copyItemsRoute(
          jsonRequest(`${BASE_URL}/${source.id}/copy-items`, "POST", {
            targetId: target.id,
            itemIds: ["s1", "missing"],
          }, userActor.cookie, { "If-Match": String(source.updated_at) }),
          idContext(source.id),
        ),
        400,
      ),
    ).toBe("Selected items not found in source list.");
    expect(
      await expectError(
        await copyItemsRoute(
          jsonRequest(`${BASE_URL}/${source.id}/copy-items`, "POST", { targetId: target.id }, userActor.cookie),
          idContext(source.id),
        ),
        400,
      ),
    ).toContain("itemIds");

    const stale = await copyItemsRoute(
      jsonRequest(`${BASE_URL}/${source.id}/copy-items`, "POST", {
        targetId: target.id,
        itemIds: ["s1"],
      }, userActor.cookie, { "If-Match": String(source.updated_at - 1) }),
      idContext(source.id),
    );
    expect(stale.status).toBe(409);
    expect(((await stale.json()) as ListState).id).toBe(source.id);
  });

  it("inserts a list snapshot, validates input and returns target conflicts", async () => {
    const { source, target } = await createTwoLists();
    const response = await insertListRoute(
      jsonRequest(
        `${BASE_URL}/${target.id}/insert-list`,
        "POST",
        { sourceId: source.id },
        userActor.cookie,
        { "If-Match": String(target.updated_at) },
      ),
      idContext(target.id),
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as ListState;
    expect(body.id).toBe(target.id);
    expect(body.items).toHaveLength(2);
    const snapshot = body.items[1]!;
    expect(snapshot.kind).toBe("list");
    expect(snapshot.label).toBe("Source");
    expect(snapshot.items).toHaveLength(3);
    expect((snapshot.items as ListItem[])[0]!.id).not.toBe("s1");

    const empty = await createViaApi({ title: "Empty" });
    expect(
      await expectError(
        await insertListRoute(
          jsonRequest(`${BASE_URL}/${target.id}/insert-list`, "POST", { sourceId: target.id }, userActor.cookie, {
            "If-Match": String(body.updated_at),
          }),
          idContext(target.id),
        ),
        400,
      ),
    ).toBe("Cannot insert a list into itself.");
    expect(
      await expectError(
        await insertListRoute(
          jsonRequest(`${BASE_URL}/${target.id}/insert-list`, "POST", { sourceId: empty.id }, userActor.cookie, {
            "If-Match": String(body.updated_at),
          }),
          idContext(target.id),
        ),
        400,
      ),
    ).toBe("Source list is empty.");
    expect(
      await expectError(
        await insertListRoute(
          jsonRequest(`${BASE_URL}/${target.id}/insert-list`, "POST", { sourceId: "x" }, userActor.cookie),
          idContext(target.id),
        ),
        400,
      ),
    ).toBe("Invalid source list ID.");
    expect(
      await expectError(
        await insertListRoute(
          jsonRequest(`${BASE_URL}/${target.id}/insert-list`, "POST", { sourceId: source.id }, userActor.cookie),
          idContext(target.id),
        ),
        400,
      ),
    ).toBe("If-Match precondition is required.");

    const stale = await insertListRoute(
      jsonRequest(`${BASE_URL}/${target.id}/insert-list`, "POST", { sourceId: source.id }, userActor.cookie, {
        "If-Match": String(target.updated_at),
      }),
      idContext(target.id),
    );
    expect(stale.status).toBe(409);
    expect(stale.headers.get("ETag")).toBe(String(body.updated_at));
    expect(((await stale.json()) as ListState).id).toBe(target.id);
  });
});
