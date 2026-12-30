import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createList, patchList, softDeleteList } from "@/lib/lists";
import { loadListsPageData } from "@/lib/lists-page";
import type { AuthUser } from "@/lib/types";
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

describe("loadListsPageData", () => {
  it("returns empty defaults for a fresh user without lists", async () => {
    const data = await loadListsPageData(user, {});
    expect(data.activeList).toBeNull();
    expect(data.pendingUndo).toBeNull();
    expect(data.sidebar).toEqual({
      entries: [],
      filter: "",
      sort: "recent",
      size: 15,
      offset: 0,
      limit: 15,
      hasMore: false,
      total: 0,
      idsMode: false,
      ids: null,
      loading: false,
      error: "",
    });
    expect(typeof data.serverNow).toBe("number");
  });

  it("default-opens the most recent list only on a bare first page", async () => {
    const alpha = await createList(
      { title: "Alpha", description: "", items: [{ id: "a", label: "A", done: true }] },
      user.id,
    );
    const beta = await createList(
      { title: "Beta", description: "", items: [{ id: "b", label: "B" }] },
      user.id,
    );
    const foreign = await createList({ title: "Fremd", description: "", items: [] }, admin.id);

    const bare = await loadListsPageData(user, {});
    expect(bare.sidebar.entries.map((entry) => entry.id)).toEqual([beta.id, alpha.id]);
    expect(bare.sidebar.total).toBe(2);
    expect(bare.sidebar.entries[0]).toMatchObject({ id: beta.id, title: "Beta", count: 1, doneCount: 0 });
    expect(bare.sidebar.entries[1]).toMatchObject({ id: alpha.id, count: 1, doneCount: 1 });
    expect(bare.activeList).toMatchObject({
      id: beta.id,
      title: "Beta",
      items: [{ id: "b", label: "B" }],
    });
    expect(bare.activeList?.items).toHaveLength(1);

    const explicit = await loadListsPageData(user, { load: String(alpha.id) });
    expect(explicit.activeList?.id).toBe(alpha.id);
    expect(explicit.activeList?.items[0]).toMatchObject({ id: "a", done: true });

    expect((await loadListsPageData(user, { new: "1" })).activeList).toBeNull();
    expect((await loadListsPageData(user, { filter: "Beta" })).activeList).toBeNull();
    expect((await loadListsPageData(user, { offset: "15" })).activeList).toBeNull();
    expect((await loadListsPageData(user, { load: "999999" })).activeList).toBeNull();
    expect((await loadListsPageData(user, { load: String(foreign.id) })).activeList).toBeNull();
    expect((await loadListsPageData(user, { load: String(alpha.id), new: "1" })).activeList?.id).toBe(
      alpha.id,
    );

    const adminBare = await loadListsPageData(admin, {});
    expect(adminBare.sidebar.entries.map((entry) => entry.id)).toEqual([
      foreign.id,
      beta.id,
      alpha.id,
    ]);
    expect(adminBare.activeList?.id).toBe(foreign.id);
    expect((await loadListsPageData(admin, { load: String(alpha.id) })).activeList?.id).toBe(
      alpha.id,
    );
  });

  it("filters, sorts, and paginates summaries while keeping the URL state", async () => {
    for (let index = 1; index <= 18; index++) {
      const number = String(index).padStart(2, "0");
      await createList(
        {
          title: "Liste " + number,
          description: index === 3 ? "Sonderbeschreibung" : "",
          items: index === 2 ? [{ id: "x", label: "Suchwort", done: true }] : [],
        },
        user.id,
      );
    }
    const byNameFirst = await loadListsPageData(user, { sort: "name" });
    const firstId = byNameFirst.sidebar.entries[0]!.id;
    const patched = await patchList(firstId, { title: "Liste 01" }, user.id);
    expect(patched.ok).toBe(true);

    const page = await loadListsPageData(user, { size: "5", offset: "5" });
    expect(page.sidebar.size).toBe(5);
    expect(page.sidebar.limit).toBe(5);
    expect(page.sidebar.offset).toBe(5);
    expect(page.sidebar.total).toBe(18);
    expect(page.sidebar.hasMore).toBe(true);
    expect(page.sidebar.entries).toHaveLength(5);
    expect(page.activeList).toBeNull();

    const lastPage = await loadListsPageData(user, { size: "5", offset: "15" });
    expect(lastPage.sidebar.entries).toHaveLength(3);
    expect(lastPage.sidebar.hasMore).toBe(false);

    const all = await loadListsPageData(user, { size: "all" });
    expect(all.sidebar.size).toBe("all");
    expect(all.sidebar.limit).toBe(100);
    expect(all.sidebar.entries).toHaveLength(18);
    expect(all.sidebar.hasMore).toBe(false);
    expect(all.activeList?.title).toBe("Liste 01");

    const invalidSize = await loadListsPageData(user, { size: "3" });
    expect(invalidSize.sidebar.size).toBe(15);
    expect(invalidSize.sidebar.entries).toHaveLength(15);
    expect(invalidSize.sidebar.hasMore).toBe(true);

    const byName = await loadListsPageData(user, { sort: "name", size: "all" });
    expect(byName.sidebar.sort).toBe("name");
    expect(byName.sidebar.entries[0]!.title).toBe("Liste 01");
    expect(byName.sidebar.entries[17]!.title).toBe("Liste 18");
    expect(byName.activeList?.title).toBe("Liste 01");

    const filteredByDescription = await loadListsPageData(user, { filter: "Sonder" });
    expect(filteredByDescription.sidebar.filter).toBe("Sonder");
    expect(filteredByDescription.sidebar.entries.map((entry) => entry.title)).toEqual(["Liste 03"]);
    expect(filteredByDescription.sidebar.total).toBe(1);

    const filteredByItem = await loadListsPageData(user, { filter: "Suchwort" });
    expect(filteredByItem.sidebar.entries.map((entry) => entry.title)).toEqual(["Liste 02"]);
    expect(filteredByItem.activeList).toBeNull();
  });

  it("supports ids selection and keeps explicit loads outside the selection", async () => {
    const a = await createList({ title: "A", description: "", items: [] }, user.id);
    const b = await createList({ title: "B", description: "", items: [] }, user.id);
    const c = await createList({ title: "C", description: "", items: [] }, user.id);
    const foreign = await createList({ title: "F", description: "", items: [] }, admin.id);

    expect((await loadListsPageData(user, {})).sidebar.entries[0]!.id).toBe(c.id);

    const selected = await loadListsPageData(user, {
      ids: [c.id, a.id, foreign.id, "bad"].join(","),
    });
    expect(selected.sidebar.idsMode).toBe(true);
    expect(selected.sidebar.ids).toEqual([c.id, a.id, foreign.id]);
    expect(selected.sidebar.entries.map((entry) => entry.id)).toEqual([c.id, a.id]);
    expect(selected.sidebar.total).toBe(2);
    expect(selected.sidebar.hasMore).toBe(false);
    expect(selected.activeList).toBeNull();

    const withLoad = await loadListsPageData(user, {
      ids: [a.id, c.id].join(","),
      load: String(b.id),
    });
    expect(withLoad.sidebar.idsMode).toBe(true);
    expect(withLoad.sidebar.entries.map((entry) => entry.id)).toEqual([a.id, c.id]);
    expect(withLoad.activeList?.id).toBe(b.id);
  });

  it("loads undo notice info for deleted lists in the caller's scope", async () => {
    const active = await createList({ title: "Aktiv", description: "", items: [] }, user.id);
    const gone = await createList(
      { title: "Gelöscht", description: "Beschreibung", items: [] },
      user.id,
    );
    const adminGone = await createList({ title: "Admin weg", description: "", items: [] }, admin.id);
    expect(await softDeleteList(gone.id, user.id)).not.toBeNull();
    expect(await softDeleteList(adminGone.id, admin.id)).not.toBeNull();

    const userUndo = await loadListsPageData(user, { undo: String(gone.id) });
    expect(userUndo.pendingUndo).toEqual({
      id: gone.id,
      title: "Gelöscht",
      description: "Beschreibung",
    });
    expect(userUndo.activeList?.id).toBe(active.id);

    const missingActive = await loadListsPageData(user, {
      load: String(gone.id),
      undo: String(gone.id),
    });
    expect(missingActive.activeList).toBeNull();
    expect(missingActive.pendingUndo?.id).toBe(gone.id);

    expect((await loadListsPageData(user, { undo: String(adminGone.id) })).pendingUndo).toBeNull();
    expect((await loadListsPageData(user, { undo: String(active.id) })).pendingUndo).toBeNull();
    expect((await loadListsPageData(user, { undo: "999999" })).pendingUndo).toBeNull();
    const adminUndo = await loadListsPageData(admin, { undo: String(gone.id) });
    expect(adminUndo.pendingUndo?.id).toBe(gone.id);
  });

  it("clamps an out-of-range offset back to the last page", async () => {
    for (let index = 1; index <= 7; index++) {
      await createList(
        { title: "Liste " + index, description: "", items: [] },
        user.id,
      );
    }
    const data = await loadListsPageData(user, { size: "5", offset: "999" });
    expect(data.sidebar.offset).toBe(5);
    expect(data.sidebar.limit).toBe(5);
    expect(data.sidebar.total).toBe(7);
    expect(data.sidebar.entries).toHaveLength(2);
    expect(data.sidebar.hasMore).toBe(false);
  });
});
