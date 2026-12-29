import { describe, expect, it } from "vitest";
import {
  findTypeaheadTarget,
  moveItemInArray,
  nextFocusIndex,
} from "@/lib/lists-keyboard";
import {
  addItem,
  appendNestedItem,
  buildVisibleItems,
  clearDoneItems,
  cloneItems,
  countItemsByStatus,
  createItem,
  currentTagToken,
  deleteItemAt,
  deleteNestedItem,
  distinctTags,
  dueBadge,
  editItemFields,
  editNestedItemLabel,
  filterItems,
  filterItemsByStatus,
  findNestedItemLabel,
  findNestedItemNeighbors,
  isNestedListItem,
  isOverdueItem,
  itemsFingerprint,
  moveNestedItem,
  orderViewItems,
  parseItemsFingerprint,
  priorityLabel,
  removeItemsByIds,
  replaceCurrentTag,
  reverseItems,
  setDoneByIds,
  shuffleItems,
  sortItems,
  sortModeLabel,
  statusFilterLabel,
  toggleAllVisible,
  toggleDoneAt,
  toggleNestedItemDone,
  toggleSelected,
} from "@/lib/lists-state";
import type { ListItem } from "@/lib/lists-state";

function item(id: string, label: string, rest: Partial<ListItem> = {}): ListItem {
  return { id, label, ...rest };
}

const sample: ListItem[] = [
  item("a", "Banane", { done: true, updatedAt: 3 }),
  item("b", "Apfel", { updatedAt: 1 }),
  item("c", "Clementine", { updatedAt: 2 }),
];

describe("lists-state basics", () => {
  it("cloneItems copies arrays and tags without sharing references", () => {
    const source: ListItem[] = [
      item("n", "Nested", {
        kind: "list",
        items: [item("i", "Inner", { tags: ["x"] })],
        updatedAt: 1,
      }),
    ];
    const copy = cloneItems(source);
    expect(copy).toEqual(source);
    expect(copy).not.toBe(source);
    expect(copy[0]).not.toBe(source[0]);
    expect(copy[0]!.items).not.toBe(source[0]!.items);
    expect(copy[0]!.items![0]!.tags).not.toBe(source[0]!.items![0]!.tags);
  });

  it("createItem trims and stamps", () => {
    expect(createItem("  Milch  ", "x1", 42)).toEqual({
      id: "x1",
      label: "Milch",
      updatedAt: 42,
    });
  });

  it("addItem and deleteItemAt keep stable ids and ignore bad indexes", () => {
    const added = addItem(sample, item("d", "Dattel"));
    expect(added.map((i) => i.id)).toEqual(["a", "b", "c", "d"]);
    expect(deleteItemAt(added, 1).map((i) => i.id)).toEqual(["a", "c", "d"]);
    expect(deleteItemAt(sample, 99)).toBe(sample);
  });

  it("toggleDoneAt flips only the target row and skips nested containers", () => {
    const next = toggleDoneAt(sample, 1, 99);
    expect(next[1]).toMatchObject({ done: true, updatedAt: 99 });
    expect(next[0]!.done).toBe(true);
    expect(toggleDoneAt(next, 1, 100)[1]!.done).toBe(false);

    const nested = [item("n", "Nested", { kind: "list", items: [item("i", "Inner")] })];
    expect(toggleDoneAt(nested, 0, 5)[0]!.done).toBeUndefined();
  });

  it("setDoneByIds updates only matching non-container ids", () => {
    const items = [
      item("n", "Nested", { kind: "list", items: [item("i", "Inner")] }),
      item("b", "B"),
      item("c", "C", { done: true }),
    ];
    const next = setDoneByIds(items, new Set(["n", "b", "c", "missing"]), true, 50);
    expect(next[0]!.done).toBeUndefined();
    expect(next[1]).toMatchObject({ done: true, updatedAt: 50 });
    expect(next[2]).toMatchObject({ done: true, updatedAt: 50 });
  });

  it("filters, orders, shuffles and reverses view-only", () => {
    expect(reverseItems(sample).map((i) => i.id)).toEqual(["c", "b", "a"]);
    expect(sample.map((i) => i.id)).toEqual(["a", "b", "c"]);
    expect(shuffleItems(sample, () => 0).map((i) => i.id)).toEqual(["b", "c", "a"]);
    expect(sortItems(sample, "az").map((i) => i.label)).toEqual([
      "Apfel",
      "Banane",
      "Clementine",
    ]);
    expect(sortItems(sample, "done").map((i) => i.id)).toEqual(["b", "c", "a"]);
    expect(sortItems(sample, "updated").map((i) => i.id)).toEqual(["a", "c", "b"]);
    expect(sortItems(sample, "manual").map((i) => i.id)).toEqual(["a", "b", "c"]);
    expect(orderViewItems(sample, "updated", { reverse: true }).map((i) => i.id)).toEqual([
      "b",
      "c",
      "a",
    ]);

    const shuffleOrder = ["c", "a", "b"];
    expect(orderViewItems(sample, "az", { shuffleOrder }).map((i) => i.id)).toEqual([
      "c",
      "a",
      "b",
    ]);
  });

  it("sorts by due date with undated items last", () => {
    const items = [
      item("u", "Undated"),
      item("late", "Late", { due: "2026-12-31" }),
      item("early", "Early", { due: "2026-01-01" }),
    ];
    expect(sortItems(items, "due").map((i) => i.id)).toEqual(["early", "late", "u"]);
  });
});

describe("nested list snapshots", () => {
  const nested: ListItem[] = [
    item("top", "Top"),
    item("n1", "Group", {
      kind: "list",
      items: [
        item("i1", "One"),
        item("i2", "Two", { done: true }),
        item("sub", "Sub", { kind: "list", items: [item("s1", "Deep")] }),
      ],
      updatedAt: 1,
    }),
  ];

  it("toggleNestedItemDone flips inner text rows and ignores containers/top-level", () => {
    const next = toggleNestedItemDone(nested, "i1", 99);
    expect(next[1]!.items![0]).toMatchObject({ done: true, updatedAt: 99 });
    expect(next[1]!.updatedAt).toBe(99);
    expect(next[1]!.items![2]!.updatedAt).toBeUndefined();

    expect(toggleNestedItemDone(nested, "n1", 99)).toBe(nested);
    expect(toggleNestedItemDone(nested, "top", 99)).toBe(nested);
    expect(toggleNestedItemDone(nested, "missing", 99)).toBe(nested);
  });

  it("deleteNestedItem removes a nested row and stamps owning containers", () => {
    const next = deleteNestedItem(nested, "i2", 55);
    expect(next[1]!.items!.map((i) => i.id)).toEqual(["i1", "sub"]);
    expect(next[1]!.updatedAt).toBe(55);
    expect(deleteNestedItem(nested, "top", 55)).toBe(nested);
  });

  it("moveNestedItem swaps direct siblings and no-ops at bounds", () => {
    const up = moveNestedItem(nested, "i2", -1, 10);
    expect(up[1]!.items!.map((i) => i.id)).toEqual(["i2", "i1", "sub"]);
    expect(moveNestedItem(up, "i2", -1, 10)).toBe(up);
    const movedTop = moveNestedItem(up, "i1", 1, 11);
    expect(movedTop[1]!.items!.map((i) => i.id)).toEqual(["i2", "sub", "i1"]);
  });

  it("appendNestedItem adds to a container and findings locate nested rows", () => {
    const added = appendNestedItem(nested, "sub", item("s2", "New"), 77);
    expect(added[1]!.items![2]!.items!.map((i) => i.id)).toEqual(["s1", "s2"]);
    expect(added[1]!.updatedAt).toBe(77);
    expect(added[1]!.items![2]!.updatedAt).toBe(77);

    expect(findNestedItemLabel(nested, "s1")).toBe("Deep");
    expect(findNestedItemLabel(nested, "n1")).toBeNull();
    expect(findNestedItemNeighbors(nested, "s1")).toEqual({
      parentId: "sub",
      prevId: null,
      nextId: null,
    });
    expect(findNestedItemNeighbors(nested, "i2")).toEqual({
      parentId: "n1",
      prevId: "i1",
      nextId: "sub",
    });
  });

  it("editNestedItemLabel trims, ignores empty and containers", () => {
    const next = editNestedItemLabel(nested, "i1", "  Renamed  ", 12);
    expect(next[1]!.items![0]).toMatchObject({ label: "Renamed", updatedAt: 12 });
    expect(editNestedItemLabel(nested, "i1", "   ", 12)).toBe(nested);
    expect(editNestedItemLabel(nested, "n1", "x", 12)).toBe(nested);
  });

  it("isNestedListItem recognizes only kind=list", () => {
    expect(isNestedListItem({ kind: "list" })).toBe(true);
    expect(isNestedListItem({ kind: undefined })).toBe(false);
    expect(isNestedListItem(null)).toBe(false);
  });
});

describe("status filters, counts and tags", () => {
  const now = Date.UTC(2026, 5, 15, 12);
  const items: ListItem[] = [
    item("open", "Open"),
    item("done", "Done", { done: true }),
    item("overdue", "Overdue", { due: "2026-06-14" }),
    item("today", "Today", { due: "2026-06-15" }),
    item("doneOverdue", "Done overdue", { done: true, due: "2020-01-01" }),
    item("badDue", "Bad due", { due: "not-a-date" }),
  ];

  it("detects overdue only for open items with valid past dates", () => {
    expect(isOverdueItem(items[2]!, "2026-06-15")).toBe(true);
    expect(isOverdueItem(items[3]!, "2026-06-15")).toBe(false);
    expect(isOverdueItem(items[4]!, "2026-06-15")).toBe(false);
    expect(isOverdueItem(items[5]!, "2026-06-15")).toBe(false);
  });

  it("filters by status and hideDone", () => {
    expect(filterItemsByStatus(items, "done", false, now).map((i) => i.id)).toEqual([
      "done",
      "doneOverdue",
    ]);
    expect(filterItemsByStatus(items, "open", false, now).map((i) => i.id)).toEqual([
      "open",
      "overdue",
      "today",
      "badDue",
    ]);
    expect(filterItemsByStatus(items, "overdue", false, now).map((i) => i.id)).toEqual([
      "overdue",
    ]);
    expect(filterItemsByStatus(items, "all", true, now).map((i) => i.id)).toEqual([
      "open",
      "overdue",
      "today",
      "badDue",
    ]);
  });

  it("counts status tabs and builds the visible composition", () => {
    expect(countItemsByStatus(items, now)).toEqual({ all: 6, open: 4, done: 2, overdue: 1 });
    const visible = buildVisibleItems(
      items,
      { status: "open", sort: "az", reverse: true, query: "o" },
      now,
    );
    expect(visible.map((i) => i.label)).toContain("Open");
    expect(filterItems(items, "  ")).toBe(items);
    expect(filterItems(items, "over").map((i) => i.id)).toContain("overdue");
    expect(distinctTags([item("a", "A", { tags: ["x", "y"] }), item("b", "B", { tags: ["y"] })])).toEqual([
      "x",
      "y",
    ]);
  });

  it("dueBadge humanizes dates and respects done", () => {
    expect(dueBadge("2026-06-15", false, now)).toEqual({ text: "heute", overdue: false });
    expect(dueBadge("2026-06-16", false, now)).toEqual({ text: "morgen", overdue: false });
    expect(dueBadge("2026-06-14", false, now)).toEqual({ text: "überfällig", overdue: true });
    expect(dueBadge("2026-06-14", true, now)).toEqual({ text: "14.06.", overdue: false });
    expect(dueBadge("2025-01-02", true, now)).toEqual({
      text: "02.01.2025",
      overdue: false,
    });
    expect(dueBadge("bogus", false, now)).toEqual({ text: "bogus", overdue: false });
  });

  it("returns German labels", () => {
    expect(priorityLabel("high")).toBe("Hoch");
    expect(priorityLabel("medium")).toBe("Mittel");
    expect(priorityLabel("low")).toBe("Niedrig");
    expect(statusFilterLabel("all")).toBe("Alle");
    expect(statusFilterLabel("open")).toBe("Offen");
    expect(statusFilterLabel("done")).toBe("Erledigt");
    expect(statusFilterLabel("overdue")).toBe("Überfällig");
    expect(sortModeLabel("manual")).toBe("Manuell");
    expect(sortModeLabel("az")).toBe("A–Z");
    expect(sortModeLabel("done")).toBe("Nach Erledigt");
    expect(sortModeLabel("due")).toBe("Nach Fälligkeit");
    expect(sortModeLabel("updated")).toBe("Nach Änderung");
  });
});

describe("bulk operations, editing and fingerprints", () => {
  it("clearDoneItems and removeItemsByIds act on top-level rows", () => {
    const items = [
      item("a", "A", { done: true }),
      item("b", "B"),
      item("n", "Nested", { kind: "list", items: [item("i", "I", { done: true })] }),
    ];
    const cleared = clearDoneItems(items);
    expect(cleared.removedIds).toEqual(["a"]);
    expect(cleared.items.map((i) => i.id)).toEqual(["b", "n"]);

    const removed = removeItemsByIds(items, new Set(["b", "n"]));
    expect(removed.removed.map((i) => i.id)).toEqual(["b", "n"]);
    expect(removed.items.map((i) => i.id)).toEqual(["a"]);
  });

  it("selection toggles are pure", () => {
    const selected = toggleSelected(new Set(["a"]), "b");
    expect([...selected]).toEqual(["a", "b"]);
    expect(toggleSelected(selected, "a").has("a")).toBe(false);
    const selectedAll = toggleAllVisible(selected, ["a", "b"]);
    expect(selectedAll.size).toBe(0);
    expect([...toggleAllVisible(selectedAll, ["a", "b"])]).toEqual(["a", "b"]);
  });

  it("editItemFields trims, dedupes tags and clears empty metadata", () => {
    const original = item("a", "Old", {
      done: true,
      priority: "high",
      due: "2026-01-01",
      tags: ["old"],
    });
    const edited = editItemFields(
      original,
      { label: "  New  ", priority: "", due: " ", tags: " x, x , y " },
      77,
    );
    expect(edited).toEqual({
      id: "a",
      label: "New",
      done: true,
      tags: ["x", "y"],
      updatedAt: 77,
    });
    expect(original.priority).toBe("high");
    const cleared = editItemFields(original, { label: "Old", priority: "", due: "", tags: "" }, 78);
    expect(cleared).toEqual({ id: "a", label: "Old", done: true, updatedAt: 78 });
    expect(editItemFields(item("n", "N", { kind: "list" }), { label: "x", priority: "", due: "", tags: "" }, 1)).toEqual({
      id: "n",
      label: "N",
      kind: "list",
    });
    const withUnknown = {
      id: "u",
      label: "U",
      done: false,
      custom: "keep",
    } as unknown as Parameters<typeof editItemFields>[0];
    expect(
      editItemFields(
        withUnknown,
        { label: "U2", priority: "low", due: "2026-03-04", tags: "a, b" },
        5,
      ),
    ).toEqual({
      id: "u",
      label: "U2",
      done: false,
      custom: "keep",
      priority: "low",
      due: "2026-03-04",
      tags: ["a", "b"],
      updatedAt: 5,
    });
  });

  it("fingerprint round-trips and tag tokens replace correctly", () => {
    const items = [item("a", "A")];
    expect(parseItemsFingerprint(itemsFingerprint(items))).toEqual(items);
    expect(currentTagToken("work, home, ")).toBe("");
    expect(currentTagToken("work, ho")).toBe("ho");
    expect(replaceCurrentTag("work, ho", "home")).toBe("work, home, ");
    expect(replaceCurrentTag("", "work")).toBe("work, ");
  });
});

describe("keyboard helpers", () => {
  const items = [
    { id: "a", label: "Alpha" },
    { id: "b", label: "Beta" },
    { id: "c", label: "Gamma" },
  ];

  it("moves array items and treats invalid moves as no-ops", () => {
    expect(moveItemInArray(items, 2, 0).map((i) => i.id)).toEqual(["c", "a", "b"]);
    expect(moveItemInArray(items, 1, 1)).toBe(items);
    expect(moveItemInArray(items, 0, -1)).toBe(items);
    expect(moveItemInArray(items, 0, 3)).toBe(items);
  });

  it("finds typeahead targets with wrap and returns -1 when none match", () => {
    const typeahead = [{ label: "Banana" }, { label: "Apple" }, { label: "Apricot" }];
    expect(findTypeaheadTarget(typeahead, 0, "a")).toBe(1);
    expect(findTypeaheadTarget(typeahead, 1, "b")).toBe(0);
    expect(findTypeaheadTarget(typeahead, 0, "z")).toBe(-1);
  });

  it("resolves roving focus indexes", () => {
    expect(nextFocusIndex(3, 0, "ArrowDown")).toBe(1);
    expect(nextFocusIndex(3, 2, "ArrowDown")).toBe(2);
    expect(nextFocusIndex(3, 2, "ArrowUp")).toBe(1);
    expect(nextFocusIndex(3, 0, "ArrowUp")).toBe(0);
    expect(nextFocusIndex(4, 2, "Home")).toBe(0);
    expect(nextFocusIndex(4, 1, "End")).toBe(3);
    expect(nextFocusIndex(0, 0, "ArrowDown")).toBe(-1);
  });
});
