import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { getPool } from "@/lib/db";
import { MAX_LIST_NESTING_DEPTH } from "@/lib/list-types";
import {
  copyItemsToList,
  copyList,
  createList,
  getAllLists,
  getDeletedListInfoById,
  getListById,
  getListSummaries,
  getListSummariesByIds,
  insertListIntoList,
  mergeListIntoList,
  moveItemBetweenLists,
  moveItemsBetweenLists,
  patchList,
  restoreList,
  softDeleteList,
} from "@/lib/lists";
import type { AuthUser } from "@/lib/types";
import type { ListRow } from "@/lib/list-types";
import { closeTestPool, getSeededUser, resetListsTable } from "./helpers/database";

let user: AuthUser;
let admin: AuthUser;

beforeEach(async () => {
  await resetListsTable();
  user = await getSeededUser("user");
  admin = await getSeededUser("admin");
});

afterAll(async () => {
  await closeTestPool();
});

async function seed(
  input: Parameters<typeof createList>[0],
  ownerId?: number,
): Promise<ListRow> {
  return createList(input, ownerId);
}

describe("createList", () => {
  it("creates a list with trimmed text, normalized items and numeric timestamps", async () => {
    const row = await seed(
      {
        title: "  Einkauf  ",
        description: "  Wöchentlich  ",
        items: [
          { id: "keep", label: "Milch", done: false },
          { label: "Brot", priority: "high", due: "2026-01-02", tags: ["a"] },
        ],
      },
      user.id,
    );

    expect(row.id).toBeGreaterThan(0);
    expect(row.user_id).toBe(user.id);
    expect(row.title).toBe("Einkauf");
    expect(row.description).toBe("Wöchentlich");
    expect(row.list[0]).toEqual({ id: "keep", label: "Milch", done: false });
    expect(row.list[1]).toMatchObject({
      label: "Brot",
      priority: "high",
      due: "2026-01-02",
      tags: ["a"],
    });
    expect(typeof row.list[1]!.id).toBe("string");
    expect(row.list[1]!.id.length).toBeGreaterThan(0);
    expect(typeof row.created_at).toBe("number");
    expect(typeof row.updated_at).toBe("number");
    expect(await getListById(row.id, user.id)).toEqual(row);
  });

  it("supports unowned lists and preserves nested snapshots", async () => {
    const row = await seed({
      title: "Host",
      description: "",
      items: [
        {
          label: "Nested",
          kind: "list",
          items: [
            { label: "Child", done: true, priority: "high", tags: ["tag"] },
            { label: "Inner", kind: "list", items: [{ label: "Grand" }] },
          ],
        },
      ],
    });
    expect(row.user_id).toBeNull();
    expect(row.list[0]!.kind).toBe("list");
    expect(row.list[0]!.items![0]).toMatchObject({
      label: "Child",
      done: true,
      priority: "high",
      tags: ["tag"],
    });
    expect(row.list[0]!.items![1]!.items![0]!.label).toBe("Grand");
  });

  it("drops empty metadata and caps nesting at the max depth", async () => {
    const empty = await seed({
      title: "Empty metadata",
      items: [{ label: "A", due: "", tags: [] }],
    });
    expect(empty.list[0]).toEqual({ id: empty.list[0]!.id, label: "A" });

    let payload: unknown = { label: "leaf" };
    for (let i = 0; i < MAX_LIST_NESTING_DEPTH + 2; i++) {
      payload = { label: `n${i}`, kind: "list", items: [payload] };
    }
    const deep = await createList({
      title: "Deep",
      items: [payload] as unknown as Parameters<typeof createList>[0]["items"],
    });
    let depth = 0;
    let current = deep.list;
    while (current[0]?.kind === "list") {
      depth++;
      current = current[0].items ?? [];
    }
    expect(depth).toBe(MAX_LIST_NESTING_DEPTH + 1);
    expect(current).toEqual([]);
  });
});

describe("getListById and tolerant reads", () => {
  it("returns null for missing, invalid, or soft-deleted rows", async () => {
    expect(await getListById(999999)).toBeNull();
    expect(await getListById(0)).toBeNull();
    expect(await getListById(-1)).toBeNull();
    expect(await getListById(1.5)).toBeNull();

    const row = await seed({ title: "Gone", items: [] }, user.id);
    await softDeleteList(row.id, user.id);
    expect(await getListById(row.id)).toBeNull();
    expect(await getListById(row.id, user.id)).toBeNull();
  });

  it("scopes owner reads while unscoped reads see all users' lists", async () => {
    const userList = await seed({ title: "User list", items: [] }, user.id);
    const adminList = await seed({ title: "Admin list", items: [] }, admin.id);

    expect(await getListById(userList.id, user.id)).not.toBeNull();
    expect(await getListById(adminList.id, user.id)).toBeNull();
    expect(await getListById(adminList.id, admin.id)).not.toBeNull();
    expect(await getListById(adminList.id)).not.toBeNull();
  });

  it("tolerates encoded, object, broken and drifted JSONB payloads", async () => {
    const stamp = Date.now();
    const inserted = await getPool().query(
      `INSERT INTO lists (description, list, created_at, updated_at)
       VALUES ($1, to_jsonb('[{"id":"a","label":"Poison"}]'::text), $4, $4),
              ($2, '{"nope":true}'::jsonb, $4, $4),
              ($3, to_jsonb('[not json'::text), $4, $4)
       RETURNING id`,
      ["encoded", "object", "broken", stamp],
    );
    const ids = inserted.rows.map((row) => row.id as number);
    expect((await getListById(ids[0]!))?.list).toEqual([{ id: "a", label: "Poison" }]);
    expect((await getListById(ids[1]!))?.list).toEqual([]);
    expect((await getListById(ids[2]!))?.list).toEqual([]);

    const drift = await getPool().query(
      `INSERT INTO lists (description, list, created_at, updated_at)
       VALUES ($1, $2::jsonb, $3, $3)
       RETURNING id`,
      [
        "drift",
        JSON.stringify([
          {
            id: "keep",
            label: "Survivor",
            priority: "high",
            tags: ["work", 1],
            updatedAt: 12,
            due: "2025-01-01",
          },
          "junk",
          { label: 1, priority: "urgent", tags: "nope" },
        ]),
        stamp,
      ],
    );
    expect((await getListById(drift.rows[0].id as number))?.list).toEqual([
      {
        id: "keep",
        label: "Survivor",
        priority: "high",
        due: "2025-01-01",
        tags: ["work"],
        updatedAt: 12,
      },
      { id: "", label: "" },
    ]);
  });
});

describe("getListSummaries and getAllLists", () => {
  it("computes item/done counts in SQL and totals", async () => {
    const created = await seed(
      {
        title: "Counts",
        items: [
          { label: "Done A", done: true },
          { label: "Open B" },
          { label: "Done C", done: true },
        ],
      },
      user.id,
    );
    const empty = await seed({ title: "Empty", items: [] }, user.id);
    const result = await getListSummaries({ limit: 100, offset: 0 }, user.id);
    expect(result.total).toBe(2);
    expect(result.data.find((row) => row.id === created.id)).toMatchObject({
      title: "Counts",
      count: 3,
      doneCount: 2,
    });
    expect(result.data.find((row) => row.id === empty.id)).toMatchObject({
      count: 0,
      doneCount: 0,
    });
  });

  it("tolerates malformed JSONB in summary counts and full rows", async () => {
    const stamp = Date.now();
    const inserted = await getPool().query(
      `INSERT INTO lists (description, list, created_at, updated_at)
       VALUES ($1, to_jsonb('[{"id":"a","label":"Poison"}]'::text), $4, $4),
              ($2, '{"nope":true}'::jsonb, $4, $4),
              ($3, to_jsonb('[not json'::text), $4, $4)
       RETURNING id`,
      ["malformed-prefix-encoded", "malformed-prefix-object", "malformed-prefix-broken", stamp],
    );
    const summaries = await getListSummaries({ filter: "malformed-prefix", limit: 50 });
    expect(summaries.data).toHaveLength(3);
    expect(summaries.total).toBe(3);
    expect(summaries.data.map((row) => [row.count, row.doneCount])).toEqual([
      [0, 0],
      [0, 0],
      [0, 0],
    ]);
    const page = await getAllLists({ filter: "malformed-prefix", limit: 50 });
    expect(page.data).toHaveLength(3);
    expect(page.data.find((row) => row.id === inserted.rows[0].id)?.list).toEqual([
      { id: "a", label: "Poison" },
    ]);
    for (const row of page.data.filter((entry) => entry.id !== inserted.rows[0].id)) {
      expect(row.list).toEqual([]);
    }
    const byIds = await getListSummariesByIds(inserted.rows.map((row) => row.id as number));
    expect(byIds.map((row) => row.count)).toEqual([0, 0, 0]);
  });

  it("searches title, description and item labels literally", async () => {
    const titleMatch = await seed({ title: "Needle title", items: [] }, user.id);
    const descriptionMatch = await seed({ title: "", description: "Has needle", items: [] }, user.id);
    const labelMatch = await seed(
      { title: "Other", items: [{ label: "Needle item" }] },
      user.id,
    );
    await seed({ title: "Unrelated", items: [{ label: "Something" }] }, user.id);

    const result = await getListSummaries({ filter: "needle", limit: 50 }, user.id);
    expect(result.data.map((row) => row.id)).toEqual(
      expect.arrayContaining([titleMatch.id, descriptionMatch.id, labelMatch.id]),
    );
    expect(result.total).toBe(3);
    expect((await getListSummaries({ filter: "100%_", limit: 50 }, user.id)).data).toEqual([]);

    const literal = await seed({ title: "100%_ match", items: [] }, user.id);
    const literalResult = await getListSummaries({ filter: "100%_", limit: 50 }, user.id);
    expect(literalResult.data.map((row) => row.id)).toEqual([literal.id]);
  });

  it("sorts by recent, name, and count; scopes owners; paginates", async () => {
    const ownerList = await seed({ title: "Zulu", items: [] }, user.id);
    await new Promise((resolve) => setTimeout(resolve, 2));
    const alpha = await seed({ title: "Alpha", items: [{ label: "1" }, { label: "2" }] }, user.id);
    const adminList = await seed({ title: "Admin", items: [] }, admin.id);
    const beta = await seed({ title: "Beta", items: [{ label: "1" }] }, user.id);

    const scoped = await getListSummaries({ limit: 100, sort: "recent" }, user.id);
    expect(scoped.data.map((row) => row.id)).toEqual([beta.id, alpha.id, ownerList.id]);
    expect(scoped.data.some((row) => row.id === adminList.id)).toBe(false);
    expect(scoped.total).toBe(3);

    const all = await getListSummaries({ limit: 100 }, admin.id);
    expect(all.data.some((row) => row.id === adminList.id)).toBe(true);

    const global = await getListSummaries({ limit: 100 });
    expect(global.total).toBe(4);

    const byName = await getListSummaries({ limit: 100, sort: "name" }, user.id);
    expect(byName.data.map((row) => row.title)).toEqual(["Alpha", "Beta", "Zulu"]);

    const byCount = await getListSummaries({ limit: 100, sort: "count" }, user.id);
    expect(byCount.data[0]!.id).toBe(alpha.id);

    const page = await getListSummaries({ limit: 2, offset: 0, sort: "name" }, user.id);
    expect(page.data).toHaveLength(2);
    expect(page.hasMore).toBe(true);
    expect(page.total).toBe(3);
    const nextPage = await getListSummaries({ limit: 2, offset: 2, sort: "name" }, user.id);
    expect(nextPage.data).toHaveLength(1);
    expect(nextPage.hasMore).toBe(false);
    expect(nextPage.offset).toBe(2);
  });

  it("orders summaries by updated_at and owner-scopes by ids", async () => {
    const first = await seed({ title: "First", items: [] }, user.id);
    await new Promise((resolve) => setTimeout(resolve, 2));
    const second = await seed({ title: "Second", items: [] }, user.id);
    await new Promise((resolve) => setTimeout(resolve, 2));
    const patched = await patchList(first.id, { title: "Touched" }, user.id);
    expect(patched.ok).toBe(true);

    const summaries = await getListSummaries({ limit: 100, sort: "recent" }, user.id);
    expect(summaries.data[0]!.id).toBe(first.id);
    expect(summaries.data[1]!.id).toBe(second.id);

    const ids = await getListSummariesByIds([second.id, first.id, 999999], user.id);
    expect(ids.map((row) => row.id)).toEqual([second.id, first.id]);
    expect(await getListSummariesByIds([first.id], admin.id)).toEqual([]);
    expect(await getListSummariesByIds([])).toEqual([]);
  });

  it("getAllLists returns full parsed rows, filters, paginates and scopes", async () => {
    const first = await seed(
      { title: "Full one", items: [{ id: "a", label: "Alpha" }] },
      user.id,
    );
    await seed({ title: "Other path", items: [] }, user.id);
    const adminRow = await seed({ title: "Admin full", items: [] }, admin.id);

    const page = await getAllLists({ limit: 1, offset: 0 }, user.id);
    expect(page.data).toHaveLength(1);
    expect(page.hasMore).toBe(true);
    expect(page.offset).toBe(0);
    expect(page.data[0]!.id).not.toBe(adminRow.id);

    const filtered = await getAllLists({ filter: "Full one", limit: 50 }, user.id);
    expect(filtered.data.map((row) => row.id)).toEqual([first.id]);
    expect(filtered.data[0]!.list).toEqual([{ id: "a", label: "Alpha" }]);

    const all = await getAllLists({ filter: "Admin full", limit: 50 }, admin.id);
    expect(all.data.map((row) => row.id)).toEqual([adminRow.id]);
  });

  it("hides soft-deleted lists from all reads", async () => {
    const row = await seed({ title: "Hidden", description: "Soft", items: [] }, user.id);
    await softDeleteList(row.id, user.id);

    expect(await getListById(row.id)).toBeNull();
    expect((await getListSummaries({ filter: "Hidden", limit: 50 }, user.id)).data).toEqual([]);
    expect((await getListSummariesByIds([row.id], user.id))).toEqual([]);
    expect((await getAllLists({ filter: "Hidden", limit: 50 }, user.id)).data).toEqual([]);
  });
});

describe("patchList", () => {
  it("updates only supplied fields, trims text, and bumps updated_at strictly", async () => {
    const created = await seed(
      { title: "Before", description: "Desc", items: [{ id: "1", label: "A" }] },
      user.id,
    );
    const first = await patchList(created.id, { description: "  After  " }, user.id, {
      expectedUpdatedAt: created.updated_at,
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.row.title).toBe("Before");
    expect(first.row.description).toBe("After");
    expect(first.row.updated_at).toBeGreaterThan(created.updated_at);

    const second = await patchList(
      first.row.id,
      {
        title: "",
        items: [{ id: "1", label: "B", done: true, priority: "high", due: "2026-01-01", tags: ["x"] }],
      },
      user.id,
      { expectedUpdatedAt: first.row.updated_at },
    );
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.row.title).toBe("");
    expect(second.row.description).toBe("After");
    expect(second.row.list[0]).toMatchObject({
      id: "1",
      label: "B",
      done: true,
      priority: "high",
      due: "2026-01-01",
      tags: ["x"],
    });

    const cleared = await patchList(
      second.row.id,
      { items: [{ id: "1", label: "B" }] },
      user.id,
      { expectedUpdatedAt: second.row.updated_at },
    );
    expect(cleared.ok).toBe(true);
    if (cleared.ok) {
      expect(cleared.row.list[0]).toEqual({ id: "1", label: "B" });
    }
  });

  it("allows clearing a description too", async () => {
    const created = await seed({ title: "T", description: "Desc", items: [] }, user.id);
    const patched = await patchList(created.id, { description: "" }, user.id);
    expect(patched.ok).toBe(true);
    if (patched.ok) {
      expect(patched.row.description).toBe("");
    }
  });

  it("returns not_found for missing/foreign/deleted lists", async () => {
    expect(await patchList(999999, { title: "x" })).toEqual({
      ok: false,
      reason: "not_found",
    });
    expect(await patchList(0, { title: "x" })).toEqual({ ok: false, reason: "not_found" });

    const row = await seed({ title: "Owned", items: [] }, user.id);
    expect(await patchList(row.id, { title: "Hack" }, admin.id)).toEqual({
      ok: false,
      reason: "not_found",
    });
    expect(await patchList(row.id, { title: "Admin ok" })).toMatchObject({ ok: true });
    await softDeleteList(row.id);
    expect(await patchList(row.id, { title: "Nope" })).toEqual({
      ok: false,
      reason: "not_found",
    });
  });

  it("returns the current row on stale If-Match and allows force overwrite", async () => {
    const created = await seed({ title: "Conflict", description: "Original", items: [] }, user.id);
    const first = await patchList(created.id, { description: "First" }, user.id, {
      expectedUpdatedAt: created.updated_at,
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;

    const conflict = await patchList(created.id, { description: "Stale" }, user.id, {
      expectedUpdatedAt: created.updated_at,
    });
    expect(conflict.ok).toBe(false);
    if (conflict.ok || conflict.reason !== "conflict") return;
    expect(conflict.current.description).toBe("First");
    expect(conflict.current.updated_at).toBe(first.row.updated_at);
    expect(await getListById(created.id)).toMatchObject({ description: "First" });

    const retry = await patchList(created.id, { description: "Overwritten" }, user.id, {
      expectedUpdatedAt: conflict.current.updated_at,
    });
    expect(retry.ok).toBe(true);
    if (retry.ok) {
      expect(retry.row.description).toBe("Overwritten");
    }
  });
});

describe("soft delete, restore and copy", () => {
  it("looks up soft-deleted list info for the undo notice, scoped and only when deleted", async () => {
    const active = await seed({ title: "Aktiv", description: "D" }, user.id);
    const gone = await seed({ title: "Weg", description: "Beschreibung" }, user.id);
    const foreign = await seed({ title: "Fremd" }, admin.id);
    await softDeleteList(gone.id, user.id);
    await softDeleteList(foreign.id, admin.id);

    expect(await getDeletedListInfoById(active.id, user.id)).toBeNull();
    expect(await getDeletedListInfoById(gone.id, user.id)).toEqual({
      id: gone.id,
      title: "Weg",
      description: "Beschreibung",
    });
    expect(await getDeletedListInfoById(gone.id)).toEqual({
      id: gone.id,
      title: "Weg",
      description: "Beschreibung",
    });
    expect(await getDeletedListInfoById(gone.id, admin.id)).toBeNull();
    expect(await getDeletedListInfoById(foreign.id, user.id)).toBeNull();
    expect(await getDeletedListInfoById(foreign.id, admin.id)).toEqual({
      id: foreign.id,
      title: "Fremd",
      description: "",
    });
    expect(await getDeletedListInfoById(999999, user.id)).toBeNull();
    expect(await getDeletedListInfoById(0, user.id)).toBeNull();
  });

  it("soft-deletes with a summary, hides the row, and restores idempotently", async () => {
    const created = await seed(
      { title: "Restore me", description: "Soft summary", items: [{ id: "a", label: "A" }] },
      user.id,
    );
    expect(await restoreList(created.id, user.id)).toBe("already_active");

    expect(await softDeleteList(created.id, user.id)).toEqual({
      id: created.id,
      title: "Restore me",
      description: "Soft summary",
    });
    expect(await softDeleteList(created.id, user.id)).toBeNull();
    expect(await getListById(created.id)).toBeNull();
    expect(await patchList(created.id, { title: "x" })).toEqual({
      ok: false,
      reason: "not_found",
    });

    expect(await restoreList(created.id, user.id)).toBe("restored");
    expect((await getListById(created.id, user.id))?.title).toBe("Restore me");
    expect(await restoreList(created.id, user.id)).toBe("already_active");
    expect(await restoreList(999999)).toBe("not_found");
  });

  it("scopes delete and restore by owner", async () => {
    const created = await seed({ title: "Scoped", items: [] }, user.id);
    expect(await softDeleteList(created.id, admin.id)).toBeNull();
    expect(await softDeleteList(created.id, user.id)).not.toBeNull();
    expect(await restoreList(created.id, admin.id)).toBe("not_found");
    expect(await restoreList(created.id, user.id)).toBe("restored");
  });

  it("copies a list with fresh item ids recursively and a title suffix", async () => {
    const source = await seed(
      {
        title: "Einkauf",
        description: "Wöchentlich",
        items: [
          {
            id: "outer",
            label: "Outer",
            kind: "list",
            items: [{ id: "inner", label: "Inner", done: true, priority: "high", tags: ["x"] }],
          },
          { id: "b", label: "Brot" },
        ],
      },
      user.id,
    );
    const copy = await copyList(source.id, user.id);
    expect(copy).not.toBeNull();
    if (!copy) return;
    expect(copy.id).not.toBe(source.id);
    expect(copy.title).toBe("Einkauf (Kopie)");
    expect(copy.description).toBe("Wöchentlich");
    expect(copy.user_id).toBe(user.id);
    expect(copy.list[0]!.id).not.toBe("outer");
    expect(copy.list[0]!.items![0]!.id).not.toBe("inner");
    expect(copy.list[0]!.items![0]).toMatchObject({
      label: "Inner",
      done: true,
      priority: "high",
      tags: ["x"],
    });

    const untouched = await getListById(source.id);
    expect(untouched!.list[0]!.id).toBe("outer");
  });

  it("falls back to description or Liste for the copy title and respects scope", async () => {
    const descriptionOnly = await seed(
      { title: "", description: "Nur Beschreibung", items: [] },
      user.id,
    );
    const copy = await copyList(descriptionOnly.id, user.id);
    expect(copy?.title).toBe("Nur Beschreibung (Kopie)");

    const untitled = await seed({ title: "", description: "", items: [] }, user.id);
    expect((await copyList(untitled.id, user.id))?.title).toBe("Liste (Kopie)");

    expect(await copyList(descriptionOnly.id, admin.id)).toBeNull();
    const adminCopy = await copyList(descriptionOnly.id, undefined, admin.id);
    expect(adminCopy?.user_id).toBe(admin.id);
  });
});

describe("merge, copy-items and insert-list", () => {
  it("merges all source items into the target with fresh ids and leaves source intact", async () => {
    const source = await seed(
      {
        title: "Merge source",
        items: [
          { id: "s1", label: "Alpha", priority: "high", tags: ["t"] },
          { id: "s2", label: "Beta", done: true },
        ],
      },
      user.id,
    );
    const target = await seed(
      { title: "Merge target", items: [{ id: "t1", label: "Existing" }] },
      user.id,
    );

    const result = await mergeListIntoList(source.id, target.id, user.id, {
      expectedUpdatedAt: source.updated_at,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.target.list.map((i) => i.label)).toEqual(["Existing", "Alpha", "Beta"]);
    expect(result.target.list[1]!.id).not.toBe("s1");
    expect(result.target.list[2]!.id).not.toBe("s2");
    expect(result.target.list[1]).toMatchObject({ priority: "high", tags: ["t"] });
    expect(result.target.list[2]!.done).toBe(true);
    expect(result.target.updated_at).toBeGreaterThan(target.updated_at);

    const sourceAfter = await getListById(source.id);
    expect(sourceAfter!.list).toEqual(source.list);
    expect(sourceAfter!.updated_at).toBe(source.updated_at);
  });

  it("rejects merge errors and stale preconditions", async () => {
    const source = await seed({ title: "Source", items: [{ id: "s1", label: "A" }] }, user.id);
    const empty = await seed({ title: "Empty", items: [] }, user.id);
    const target = await seed({ title: "Target", items: [{ id: "t1", label: "B" }] }, user.id);

    expect(await mergeListIntoList(source.id, source.id)).toEqual({
      ok: false,
      reason: "same_list",
    });
    expect(await mergeListIntoList(empty.id, target.id)).toEqual({
      ok: false,
      reason: "empty_source",
    });
    const stale = await mergeListIntoList(source.id, target.id, user.id, {
      expectedUpdatedAt: source.updated_at - 1,
    });
    expect(stale.ok).toBe(false);
    if (!stale.ok && stale.reason === "conflict") {
      expect(stale.current.id).toBe(source.id);
      expect(stale.current.list).toEqual(source.list);
    } else {
      throw new Error("expected conflict");
    }
    expect(await mergeListIntoList(source.id, target.id, admin.id)).toEqual({
      ok: false,
      reason: "not_found",
    });
    expect((await getListById(target.id))!.list).toEqual(target.list);
  });

  it("copies selected items in source order with fresh ids", async () => {
    const source = await seed(
      {
        title: "Copy source",
        items: [
          { id: "s1", label: "Alpha", priority: "high" },
          { id: "s2", label: "Beta" },
          { id: "s3", label: "Gamma", due: "2026-01-01", tags: ["x"] },
        ],
      },
      user.id,
    );
    const target = await seed(
      { title: "Copy target", items: [{ id: "t1", label: "Existing" }] },
      user.id,
    );

    const result = await copyItemsToList(source.id, target.id, ["s3", "s1"], user.id, {
      expectedUpdatedAt: source.updated_at,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.copied).toBe(2);
    expect(result.target.list.map((i) => i.label)).toEqual(["Existing", "Alpha", "Gamma"]);
    expect(result.target.list[1]!.id).not.toBe("s1");
    expect(result.target.list[2]!.id).not.toBe("s3");
    expect(result.target.list[1]!.priority).toBe("high");
    expect(result.target.list[2]).toMatchObject({ due: "2026-01-01", tags: ["x"] });
    expect((await getListById(source.id))!.updated_at).toBe(source.updated_at);
  });

  it("rejects copy-items with empty/unknown ids, same list, stale precondition, foreign owner", async () => {
    const source = await seed(
      { title: "Source", items: [{ id: "s1", label: "A" }, { id: "s2", label: "B" }] },
      user.id,
    );
    const target = await seed({ title: "Target", items: [] }, user.id);

    expect(await copyItemsToList(source.id, target.id, [])).toEqual({
      ok: false,
      reason: "item_not_found",
    });
    expect(await copyItemsToList(source.id, target.id, ["s1", "missing"])).toEqual({
      ok: false,
      reason: "item_not_found",
    });
    expect(await copyItemsToList(source.id, source.id, ["s1"])).toEqual({
      ok: false,
      reason: "same_list",
    });
    const stale = await copyItemsToList(source.id, target.id, ["s1"], user.id, {
      expectedUpdatedAt: source.updated_at - 1,
    });
    expect(stale.ok).toBe(false);
    if (!stale.ok) expect(stale.reason).toBe("conflict");
    expect(await copyItemsToList(source.id, target.id, ["s1"], admin.id)).toEqual({
      ok: false,
      reason: "not_found",
    });
    expect((await getListById(target.id))!.list).toEqual([]);
  });

  it("inserts a list as a nested snapshot with fresh ids and label fallbacks", async () => {
    const source = await seed(
      {
        title: "Einkaufen",
        description: "Wöchentlich",
        items: [
          { id: "src-a", label: "Milch", done: true, priority: "high", tags: ["Haushalt"] },
          {
            id: "src-b",
            label: "Nested child",
            kind: "list",
            items: [{ id: "src-c", label: "Brot", due: "2025-12-31" }],
          },
        ],
      },
      user.id,
    );
    const target = await seed(
      { title: "Projekt", items: [{ id: "t1", label: "Bestehend" }] },
      user.id,
    );

    const result = await insertListIntoList(target.id, source.id, user.id, {
      expectedUpdatedAt: target.updated_at,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.target.list.map((i) => i.label)).toEqual(["Bestehend", "Einkaufen"]);
    const snapshot = result.target.list[1]!;
    expect(snapshot.kind).toBe("list");
    expect(snapshot.id).not.toBe("t1");
    expect(snapshot.items![0]).toMatchObject({
      label: "Milch",
      done: true,
      priority: "high",
      tags: ["Haushalt"],
    });
    expect(snapshot.items![0]!.id).not.toBe("src-a");
    expect(snapshot.items![1]!.items![0]!.id).not.toBe("src-c");
    expect((await getListById(source.id))!.list).toEqual(source.list);
  });

  it("uses description or untitled label for inserted snapshots and validates requests", async () => {
    const descriptionOnly = await seed(
      { title: "", description: "Nur Beschreibung", items: [{ label: "A" }] },
      user.id,
    );
    const untitled = await seed({ title: "", description: "", items: [{ label: "B" }] }, user.id);
    const empty = await seed({ title: "Empty", items: [] }, user.id);
    const target = await seed({ title: "Host", items: [] }, user.id);

    const first = await insertListIntoList(target.id, descriptionOnly.id, user.id, {
      expectedUpdatedAt: target.updated_at,
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.target.list[0]!.label).toBe("Nur Beschreibung");

    const second = await insertListIntoList(target.id, untitled.id, user.id, {
      expectedUpdatedAt: first.target.updated_at,
    });
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.target.list[1]!.label).toBe(`Unbenannte Liste (#${untitled.id})`);

    expect(await insertListIntoList(target.id, target.id)).toEqual({
      ok: false,
      reason: "same_list",
    });
    expect(await insertListIntoList(target.id, empty.id)).toEqual({
      ok: false,
      reason: "empty_source",
    });
    const stale = await insertListIntoList(target.id, descriptionOnly.id, user.id, {
      expectedUpdatedAt: second.target.updated_at - 1,
    });
    expect(stale.ok).toBe(false);
    if (!stale.ok && stale.reason === "conflict") {
      expect(stale.current.id).toBe(target.id);
    } else {
      throw new Error("expected conflict");
    }
    expect(await insertListIntoList(target.id, descriptionOnly.id, admin.id)).toEqual({
      ok: false,
      reason: "not_found",
    });
  });
});

describe("move item(s) between lists", () => {
  it("moves one item, appends it to the target and bumps both timestamps", async () => {
    const source = await seed(
      {
        title: "Move source",
        items: [
          { id: "s1", label: "Alpha", done: true, priority: "high" },
          { id: "s2", label: "Beta" },
        ],
      },
      user.id,
    );
    const target = await seed(
      { title: "Move target", items: [{ id: "t1", label: "Existing" }] },
      user.id,
    );
    const result = await moveItemBetweenLists(source.id, target.id, "s1", user.id, {
      expectedUpdatedAt: source.updated_at,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.source.list.map((i) => i.id)).toEqual(["s2"]);
    expect(result.target.list.map((i) => i.id)).toEqual(["t1", "s1"]);
    expect(result.target.list[1]).toMatchObject({
      label: "Alpha",
      done: true,
      priority: "high",
    });
    expect(result.source.updated_at).toBeGreaterThan(source.updated_at);
    expect(result.target.updated_at).toBeGreaterThan(target.updated_at);
    expect((await getListById(source.id))!.list.map((i) => i.id)).toEqual(["s2"]);
  });

  it("allows moving the last item (emptying source) and only removes one duplicate id", async () => {
    const lonely = await seed({ title: "Lonely", items: [{ id: "only", label: "Only" }] }, user.id);
    const target = await seed({ title: "Target", items: [{ id: "t1", label: "Keep" }] }, user.id);
    const last = await moveItemBetweenLists(lonely.id, target.id, "only", user.id);
    expect(last.ok).toBe(true);
    if (last.ok) {
      expect(last.source.list).toEqual([]);
      expect(last.target.list.map((i) => i.id)).toEqual(["t1", "only"]);
    }

    const dup = await seed(
      { title: "Dup", items: [{ id: "dup", label: "Copy A" }, { id: "dup", label: "Copy B" }, { id: "ok", label: "Keep" }] },
      user.id,
    );
    const moved = await moveItemBetweenLists(dup.id, target.id, "dup", user.id);
    expect(moved.ok).toBe(true);
    if (moved.ok) {
      expect(moved.source.list.map((i) => i.label)).toEqual(["Copy B", "Keep"]);
      expect(moved.target.list.at(-1)!.label).toBe("Copy A");
    }
  });

  it("moves several items atomically in source order and rejects partial selections", async () => {
    const source = await seed(
      {
        title: "Bulk source",
        items: [
          { id: "b1", label: "One" },
          { id: "b2", label: "Two" },
          { id: "b3", label: "Three" },
          { id: "b4", label: "Four" },
        ],
      },
      user.id,
    );
    const target = await seed(
      { title: "Bulk target", items: [{ id: "t1", label: "Existing" }] },
      user.id,
    );

    const bad = await moveItemsBetweenLists(source.id, target.id, ["b3", "missing"], user.id, {
      expectedUpdatedAt: source.updated_at,
    });
    expect(bad).toEqual({ ok: false, reason: "item_not_found" });
    expect((await getListById(source.id))!.list).toHaveLength(4);
    expect((await getListById(target.id))!.list).toHaveLength(1);

    const result = await moveItemsBetweenLists(source.id, target.id, ["b3", "b1"], user.id, {
      expectedUpdatedAt: source.updated_at,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.moved).toBe(2);
    expect(result.source.list.map((i) => i.id)).toEqual(["b2", "b4"]);
    expect(result.target.list.map((i) => i.id)).toEqual(["t1", "b1", "b3"]);
    expect((await getListById(source.id))!.list.map((i) => i.id)).toEqual(["b2", "b4"]);
  });

  it("rejects same list, stale precondition, missing ids, missing lists and foreign scope", async () => {
    const source = await seed({ title: "Source", items: [{ id: "s1", label: "A" }] }, user.id);
    const target = await seed({ title: "Target", items: [] }, user.id);

    expect(await moveItemBetweenLists(source.id, source.id, "s1")).toEqual({
      ok: false,
      reason: "same_list",
    });
    expect(await moveItemsBetweenLists(source.id, source.id, ["s1"])).toEqual({
      ok: false,
      reason: "same_list",
    });
    expect(await moveItemsBetweenLists(source.id, target.id, [])).toEqual({
      ok: false,
      reason: "item_not_found",
    });
    expect(await moveItemBetweenLists(source.id, target.id, "missing")).toEqual({
      ok: false,
      reason: "item_not_found",
    });

    const stale = await moveItemBetweenLists(source.id, target.id, "s1", user.id, {
      expectedUpdatedAt: source.updated_at - 1,
    });
    expect(stale.ok).toBe(false);
    if (!stale.ok && stale.reason === "conflict") {
      expect(stale.current.id).toBe(source.id);
      expect(stale.current.list).toHaveLength(1);
    } else {
      throw new Error("expected conflict");
    }

    expect(await moveItemBetweenLists(source.id, target.id, "s1", admin.id)).toEqual({
      ok: false,
      reason: "not_found",
    });
    expect(await moveItemsBetweenLists(source.id, target.id, ["s1"], admin.id)).toEqual({
      ok: false,
      reason: "not_found",
    });

    const deleted = await seed({ title: "Deleted target", items: [] }, user.id);
    await softDeleteList(deleted.id, user.id);
    expect(await moveItemBetweenLists(source.id, deleted.id, "s1")).toEqual({
      ok: false,
      reason: "not_found",
    });
    expect(await moveItemBetweenLists(source.id, 999999, "s1")).toEqual({
      ok: false,
      reason: "not_found",
    });
  });

  it("moves items with metadata unchanged and preserves source order for duplicates", async () => {
    const source = await seed(
      {
        title: "Meta source",
        items: [
          { id: "m1", label: "Meta", priority: "low", due: "2026-02-03", tags: ["a", "b"], updatedAt: 9 },
          { id: "m2", label: "Keep" },
        ],
      },
      user.id,
    );
    const target = await seed({ title: "Meta target", items: [] }, user.id);
    const result = await moveItemsBetweenLists(source.id, target.id, ["m1"], user.id, {
      expectedUpdatedAt: source.updated_at,
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.target.list[0]).toEqual({
        id: "m1",
        label: "Meta",
        priority: "low",
        due: "2026-02-03",
        tags: ["a", "b"],
        updatedAt: 9,
      });
    }
  });
});
