import { describe, expect, it } from "vitest";
import { cloneItemWithFreshId, normalizeListItems, toListItems } from "@/lib/list-json";
import {
  buildListSearchPattern,
  parseLimitParam,
  parseListFilter,
  parseOffsetParam,
  parsePositiveListId,
  parseSidebarSort,
} from "@/lib/list-params";
import { escapeLikePattern } from "@/lib/sql";
import {
  LIST_DESCRIPTION_MAX_LENGTH,
  LIST_ITEM_LABEL_MAX_LENGTH,
  LIST_TITLE_MAX_LENGTH,
  MAX_LIST_NESTING_DEPTH,
  type ListItemInput,
} from "@/lib/list-types";
import {
  parseIfMatchValue,
  parseItemIdsField,
  parseListCreateInput,
  parseListItemsInput,
  parseListPatchInput,
  readIfMatchValue,
} from "@/lib/list-validation";

function uuidLike(value: unknown): boolean {
  return typeof value === "string" && /^[0-9a-f-]{36}$/.test(value);
}

describe("parseListCreateInput", () => {
  it("accepts a title-only or description-only payload", () => {
    const byTitle = parseListCreateInput({ title: "  Einkauf  " });
    expect(byTitle).toEqual({
      ok: true,
      value: { title: "Einkauf", description: "", items: [] },
    });
    const byDescription = parseListCreateInput({ description: " Wöchentlich " });
    expect(byDescription).toEqual({
      ok: true,
      value: { title: "", description: "Wöchentlich", items: [] },
    });
  });

  it("requires a non-empty title or description", () => {
    expect(parseListCreateInput({})).toEqual({
      ok: false,
      error: "A title or description is required.",
    });
    expect(parseListCreateInput({ title: "   ", description: "" })).toEqual({
      ok: false,
      error: "A title or description is required.",
    });
  });

  it("rejects wrong types and overlong text", () => {
    expect(parseListCreateInput({ title: 42 })).toEqual({
      ok: false,
      error: "Title must be a string.",
    });
    expect(parseListCreateInput({ description: false })).toEqual({
      ok: false,
      error: "Description must be a string.",
    });
    expect(parseListCreateInput({ title: "x".repeat(LIST_TITLE_MAX_LENGTH + 1) })).toEqual({
      ok: false,
      error: `Title must be ${LIST_TITLE_MAX_LENGTH} characters or fewer.`,
    });
    expect(
      parseListCreateInput({ description: "x".repeat(LIST_DESCRIPTION_MAX_LENGTH + 1) }),
    ).toEqual({
      ok: false,
      error: `Description must be ${LIST_DESCRIPTION_MAX_LENGTH} characters or fewer.`,
    });
  });

  it("validates items recursively and keeps valid metadata", () => {
    const parsed = parseListCreateInput({
      title: "Host",
      items: [
        { label: "Plain", done: true, priority: "high", due: "2026-01-02", tags: ["a"] },
        {
          label: "Nested",
          kind: "list",
          items: [{ label: "Child", updatedAt: 5 }],
        },
      ],
      extra: "ignored",
    });
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.value.items).toEqual([
        { label: "Plain", done: true, priority: "high", due: "2026-01-02", tags: ["a"] },
        {
          label: "Nested",
          kind: "list",
          items: [{ label: "Child", updatedAt: 5 }],
        },
      ]);
    }
  });

  it("rejects invalid item shapes", () => {
    expect(parseListCreateInput({ title: "x", items: "nope" })).toEqual({
      ok: false,
      error: "Items must be an array.",
    });
    expect(parseListCreateInput({ title: "x", items: ["string"] })).toEqual({
      ok: false,
      error: "Each item must be an object.",
    });
    expect(parseListCreateInput({ title: "x", items: [{ label: 3 }] })).toEqual({
      ok: false,
      error: "Item label must be a string.",
    });
    expect(
      parseListCreateInput({
        title: "x",
        items: [{ label: "a".repeat(LIST_ITEM_LABEL_MAX_LENGTH + 1) }],
      }),
    ).toEqual({
      ok: false,
      error: `Item label must be ${LIST_ITEM_LABEL_MAX_LENGTH} characters or fewer.`,
    });
    expect(parseListCreateInput({ title: "x", items: [{ label: "a", priority: "nope" }] })).toEqual(
      { ok: false, error: "Item priority is invalid." },
    );
    expect(parseListCreateInput({ title: "x", items: [{ label: "a", done: "yes" }] })).toEqual({
      ok: false,
      error: "Item done must be true or false.",
    });
    expect(parseListCreateInput({ title: "x", items: [{ label: "a", tags: ["ok", 1] }] })).toEqual(
      { ok: false, error: "Item tags must be an array of strings." },
    );
    expect(parseListCreateInput({ title: "x", items: [{ label: "a", kind: "weird" }] })).toEqual({
      ok: false,
      error: 'Item kind must be "list".',
    });
    expect(parseListCreateInput({ title: "x", items: [{ label: "a", updatedAt: 1 / 0 }] })).toEqual(
      { ok: false, error: "Item updatedAt must be a finite number." },
    );
  });

  it("rejects nesting deeper than the supported depth", () => {
    let payload: unknown = { label: "leaf" };
    for (let i = 0; i <= MAX_LIST_NESTING_DEPTH + 1; i++) {
      payload = { label: `n${i}`, kind: "list", items: [payload] };
    }
    const parsed = parseListItemsInput([payload]);
    expect(parsed).toEqual({ ok: false, error: "List nesting is too deep." });
  });
});

describe("parseListPatchInput", () => {
  it("accepts partial fields and allows clearing title/description", () => {
    expect(parseListPatchInput({ title: "" })).toEqual({ ok: true, value: { title: "" } });
    expect(parseListPatchInput({ description: "  " })).toEqual({
      ok: true,
      value: { description: "" },
    });
    expect(parseListPatchInput({ items: [] })).toEqual({ ok: true, value: { items: [] } });
  });

  it("rejects empty patches and invalid field types", () => {
    expect(parseListPatchInput({})).toEqual({
      ok: false,
      error: "At least title, description or items is required.",
    });
    expect(parseListPatchInput({ _if_match: 123 })).toEqual({
      ok: false,
      error: "At least title, description or items is required.",
    });
    expect(parseListPatchInput({ description: 9 })).toEqual({
      ok: false,
      error: "Description must be a string.",
    });
  });
});

describe("parseListItemsInput", () => {
  it("validates id, due and nested item arrays", () => {
    expect(parseListItemsInput([{ label: "a", id: 3 }])).toEqual({
      ok: false,
      error: "Item id must be a string.",
    });
    expect(parseListItemsInput([{ label: "a", due: 3 }])).toEqual({
      ok: false,
      error: "Item due must be a string.",
    });
    expect(parseListItemsInput([{ label: "a", items: "no" }])).toEqual({
      ok: false,
      error: "Item items must be an array.",
    });
  });
});

describe("If-Match parsing", () => {
  it("reads the header first and falls back to _if_match", () => {
    const headers = new Headers({ "If-Match": " 100 " });
    expect(readIfMatchValue(headers, { _if_match: 200 })).toBe("100");
    expect(readIfMatchValue(new Headers(), { _if_match: 200 })).toBe("200");
    expect(readIfMatchValue(new Headers(), { _if_match: null })).toBeNull();
    expect(readIfMatchValue(new Headers(), {})).toBeNull();
  });

  it("accepts only non-negative safe integers", () => {
    expect(parseIfMatchValue("0")).toBe(0);
    expect(parseIfMatchValue(" 123 ")).toBe(123);
    expect(parseIfMatchValue("")).toBeUndefined();
    expect(parseIfMatchValue("-1")).toBeUndefined();
    expect(parseIfMatchValue("1.5")).toBeUndefined();
    expect(parseIfMatchValue("abc")).toBeUndefined();
    expect(parseIfMatchValue(String(Number.MAX_SAFE_INTEGER + 1))).toBeUndefined();
  });

  it("validates itemIds arrays", () => {
    expect(parseItemIdsField(["a", "b"])).toEqual({ ok: true, value: ["a", "b"] });
    expect(parseItemIdsField([])).toEqual({ ok: false, error: "At least one item is required." });
    expect(parseItemIdsField(["a", 2])).toEqual({
      ok: false,
      error: "itemIds must be an array of strings.",
    });
  });
});

describe("list item helpers", () => {
  it("normalizes items with stable ids and drops empty metadata", () => {
    const items = normalizeListItems([
      { id: "keep", label: "Keep", due: "", tags: [], done: false },
      { label: "Fresh", priority: "low" },
      {
        label: "Nested",
        kind: "list",
        items: [{ label: "Child" }],
      },
    ]);
    expect(items[0]).toEqual({ id: "keep", label: "Keep", done: false });
    expect(uuidLike(items[1]!.id)).toBe(true);
    expect(items[1]).toEqual({ id: items[1]!.id, label: "Fresh", priority: "low" });
    expect(items[2]!.kind).toBe("list");
    expect(items[2]!.items).toHaveLength(1);
    expect(uuidLike(items[2]!.items![0]!.id)).toBe(true);
  });

  it("caps nested children at the max depth", () => {
    let payload: { label: string; kind: "list"; items: unknown[] } = {
      label: "leaf",
      kind: "list",
      items: [],
    };
    for (let i = 0; i < MAX_LIST_NESTING_DEPTH + 2; i++) {
      payload = { label: `n${i}`, kind: "list", items: [payload] };
    }
    const normalized = normalizeListItems([payload as unknown as ListItemInput]);
    let depth = 0;
    let current = normalized;
    while (current[0]?.kind === "list") {
      depth++;
      current = current[0].items ?? [];
    }
    expect(depth).toBe(MAX_LIST_NESTING_DEPTH + 1);
    expect(current).toEqual([]);
  });

  it("cloneItemWithFreshId deep-copies metadata", () => {
    const source = {
      id: "outer",
      label: "Outer",
      kind: "list" as const,
      items: [
        {
          id: "inner",
          label: "Inner",
          done: true,
          priority: "high" as const,
          tags: ["a"],
          updatedAt: 4,
        },
      ],
      updatedAt: 9,
    };
    const clone = cloneItemWithFreshId(source);
    expect(clone.id).not.toBe("outer");
    expect(clone.items![0]!.id).not.toBe("inner");
    expect(clone.items![0]).toMatchObject({
      label: "Inner",
      done: true,
      priority: "high",
      tags: ["a"],
      updatedAt: 4,
    });
    expect(clone.updatedAt).toBe(9);
    expect(clone.items![0]!.tags).not.toBe(source.items[0]!.tags);
  });

  it("toListItems tolerates encoded, non-array, and malformed payloads", () => {
    expect(toListItems(JSON.stringify([{ id: "a", label: "A" }]))).toEqual([
      { id: "a", label: "A" },
    ]);
    expect(toListItems('"just a string"')).toEqual([]);
    expect(toListItems({ nope: true })).toEqual([]);
    expect(toListItems("[not json")).toEqual([]);
    expect(
      toListItems([
        { id: "keep", label: "Survivor", priority: "high", tags: ["work", 1], updatedAt: 12, due: "2025-01-01" },
        "junk",
        { label: 1, priority: "urgent", tags: "nope" },
      ]),
    ).toEqual([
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

  it("toListItems caps nested depth", () => {
    let payload: unknown = [{ id: "leaf", label: "Leaf" }];
    for (let i = 0; i < MAX_LIST_NESTING_DEPTH + 4; i++) {
      payload = [{ id: `n${i}`, kind: "list", label: `L${i}`, items: payload }];
    }
    const items = toListItems(payload);
    let depth = 0;
    let current = items;
    while (current[0]?.kind === "list") {
      depth++;
      current = current[0].items ?? [];
    }
    expect(depth).toBe(MAX_LIST_NESTING_DEPTH + 1);
    expect(current).toEqual([]);
  });
});

describe("list query params", () => {
  it("parses pagination values defensively", () => {
    expect(parseOffsetParam(null)).toBe(0);
    expect(parseOffsetParam("15")).toBe(15);
    expect(parseOffsetParam("-1")).toBe(0);
    expect(parseOffsetParam("1.5")).toBe(0);
    expect(parseOffsetParam("1e30")).toBe(0);
    expect(parseLimitParam("25", 20, 100)).toBe(25);
    expect(parseLimitParam("1000", 20, 100)).toBe(100);
    expect(parseLimitParam("1.5", 20, 100)).toBe(20);
    expect(parseLimitParam(null, 20, 100)).toBe(20);
  });

  it("parses filters, sorts, and like patterns", () => {
    expect(parseListFilter("  needle  ")).toBe("needle");
    expect(parseListFilter("   ")).toBeUndefined();
    expect(parseListFilter("x".repeat(300))).toHaveLength(200);
    expect(parseSidebarSort("name")).toBe("name");
    expect(parseSidebarSort("bogus")).toBe("recent");
    expect(escapeLikePattern("50%_\\")).toBe("50\\%\\_\\\\");
    expect(buildListSearchPattern(" 50% ")).toBe("%50\\%%");
    expect(buildListSearchPattern(" ")).toBeUndefined();
  });

  it("parses positive PostgreSQL integer ids", () => {
    expect(parsePositiveListId("42")).toBe(42);
    expect(parsePositiveListId(42)).toBe(42);
    expect(parsePositiveListId("0")).toBeNull();
    expect(parsePositiveListId("01")).toBeNull();
    expect(parsePositiveListId("1e3")).toBeNull();
    expect(parsePositiveListId(3.5)).toBeNull();
    expect(parsePositiveListId(null)).toBeNull();
  });
});

describe("list payload caps", () => {
  it("bounds item count, tags, due dates, ids, and itemIds arrays", () => {
    expect(
      parseListItemsInput(
        Array.from({ length: 1_001 }, (_, index) => ({ label: `Item ${index}` })),
      ),
    ).toEqual({ ok: false, error: "List cannot have more than 1000 items." });
    expect(parseListItemsInput([{ label: "a", tags: ["x".repeat(101)] }])).toEqual({
      ok: false,
      error: "Item tags must be 100 characters or fewer.",
    });
    expect(
      parseListItemsInput([{ label: "a", tags: Array.from({ length: 51 }, () => "x") }]),
    ).toEqual({ ok: false, error: "Item cannot have more than 50 tags." });
    expect(parseListItemsInput([{ label: "a", due: "x".repeat(65) }])).toEqual({
      ok: false,
      error: "Item due must be 64 characters or fewer.",
    });
    expect(parseListItemsInput([{ label: "a", id: "x".repeat(201) }])).toEqual({
      ok: false,
      error: "Item id must be 200 characters or fewer.",
    });
    expect(
      parseItemIdsField(Array.from({ length: 101 }, (_, index) => `id-${index}`)),
    ).toEqual({ ok: false, error: "At most 100 item IDs are allowed." });
  });
});
