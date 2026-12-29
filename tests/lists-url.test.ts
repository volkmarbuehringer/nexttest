import { describe, expect, it } from "vitest";
import {
  applyListDeletionToUrlState,
  applyListRestoreToUrlState,
  buildListsHref,
  buildListsHrefAfterDelete,
  buildListsHrefAfterRestore,
  listsPageLimit,
  parseListsIds,
  parseListsReturnTo,
  parseListsSearchParams,
  parseListsSize,
  parseListsUrlState,
  shouldDefaultOpenList,
  type ListsUrlState,
} from "@/lib/lists-url";

function parseHref(href: string): ListsUrlState {
  const url = new URL(href, "http://localhost");
  expect(url.pathname).toBe("/lists");
  return parseListsSearchParams(url.searchParams);
}

describe("lists URL state parsing", () => {
  it("parses sizes and page limits", () => {
    expect(parseListsSize(null)).toBeNull();
    expect(parseListsSize("")).toBeNull();
    expect(parseListsSize("all")).toBe("all");
    expect(parseListsSize("15")).toBe(15);
    expect(parseListsSize("5")).toBe(5);
    expect(parseListsSize("100")).toBe(100);
    expect(parseListsSize("4")).toBeNull();
    expect(parseListsSize("101")).toBeNull();
    expect(parseListsSize("15.5")).toBeNull();
    expect(parseListsSize("abc")).toBeNull();
    expect(listsPageLimit(null)).toBe(15);
    expect(listsPageLimit(30)).toBe(30);
    expect(listsPageLimit("all")).toBe(100);
  });

  it("parses ids with dedupe, validation and the selection cap", () => {
    expect(parseListsIds(null)).toBeNull();
    expect(parseListsIds("  ")).toBeNull();
    expect(parseListsIds("3, 1,3,bad,0,-2,2")).toEqual([3, 1, 2]);
    expect(parseListsIds("11,,12")).toEqual([11, 12]);
    const many = Array.from({ length: 120 }, (_, index) => String(index + 1)).join(",");
    expect(parseListsIds(many)).toHaveLength(100);
  });

  it("returns defaults for an empty record", () => {
    expect(parseListsUrlState({})).toEqual({
      load: null,
      isNew: false,
      filter: "",
      sort: "recent",
      offset: 0,
      size: null,
      ids: null,
      undo: null,
    });
  });

  it("parses values, arrays and the presence-only new flag", () => {
    const state = parseListsUrlState({
      load: "12",
      new: "",
      filter: "  foo  ",
      sort: "name",
      offset: "30",
      size: "50",
      ids: "4,5",
      undo: "9",
    });
    expect(state).toEqual({
      load: 12,
      isNew: true,
      filter: "foo",
      sort: "name",
      offset: 30,
      size: 50,
      ids: [4, 5],
      undo: 9,
    });
    // New yields to an explicit load in the canonical builder, but parser keeps both flags.
    expect(buildListsHref(state)).toBe(
      "/lists?load=12&filter=foo&sort=name&offset=30&size=50&ids=4%2C5&undo=9",
    );
  });

  it("takes the first value when search params repeat and ignores unknown keys", () => {
    const state = parseListsUrlState({
      load: ["7", "8"],
      filter: ["abc", "def"],
      sort: "bogus",
      offset: "-4",
      size: "999",
      load2: "ignored",
    });
    expect(state.load).toBe(7);
    expect(state.filter).toBe("abc");
    expect(state.sort).toBe("recent");
    expect(state.offset).toBe(0);
    expect(state.size).toBeNull();
  });

  it("normalizes filters and long values through the shared helpers", () => {
    const long = "  " + "a".repeat(250) + "  ";
    expect(parseListsUrlState({ filter: long }).filter).toBe("a".repeat(200));
    expect(parseListsUrlState({ load: "abc", undo: "0" })).toMatchObject({
      load: null,
      undo: null,
    });
  });
});

describe("lists URL building", () => {
  const base: ListsUrlState = {
    load: null,
    isNew: false,
    filter: "",
    sort: "recent",
    offset: 0,
    size: null,
    ids: null,
    undo: null,
  };

  it("canonicalizes defaults to /lists", () => {
    expect(buildListsHref(base)).toBe("/lists");
    expect(buildListsHref({ ...base, size: 15 })).toBe("/lists");
    expect(buildListsHref({ ...base, isNew: true })).toBe("/lists?new=1");
    expect(buildListsHref({ ...base, load: 5, isNew: true })).toBe("/lists?load=5");
  });

  it("serializes every non-default field and round-trips", () => {
    const state: ListsUrlState = {
      load: 42,
      isNew: false,
      filter: "  search me ",
      sort: "count",
      offset: 45,
      size: "all",
      ids: [3, 4],
      undo: 8,
    };
    const href = buildListsHref(state);
    expect(href).toBe("/lists?load=42&filter=search+me&sort=count&offset=45&size=all&ids=3%2C4&undo=8");
    expect(parseHref(href)).toEqual({ ...state, filter: "search me" });
  });

  it("includes numeric non-default sizes but omits the default 15", () => {
    expect(buildListsHref({ ...base, size: 30 })).toBe("/lists?size=30");
    expect(buildListsHref({ ...base, size: 100 })).toBe("/lists?size=100");
    expect(parseHref(buildListsHref({ ...base, size: 100 })).size).toBe(100);
  });

  it("truncates a long filter to the max length", () => {
    const href = buildListsHref({ ...base, filter: "b".repeat(300) });
    expect(parseHref(href).filter).toBe("b".repeat(200));
  });
});

describe("default-open rule", () => {
  const bare: ListsUrlState = {
    load: null,
    isNew: false,
    filter: "",
    sort: "recent",
    offset: 0,
    size: null,
    ids: null,
    undo: null,
  };

  it("opens the first entry only on a bare first page", () => {
    expect(shouldDefaultOpenList(bare, true)).toBe(true);
    expect(shouldDefaultOpenList(bare, false)).toBe(false);
    expect(shouldDefaultOpenList({ ...bare, load: 3 }, true)).toBe(false);
    expect(shouldDefaultOpenList({ ...bare, isNew: true }, true)).toBe(false);
    expect(shouldDefaultOpenList({ ...bare, filter: "x" }, true)).toBe(false);
    expect(shouldDefaultOpenList({ ...bare, offset: 15 }, true)).toBe(false);
    expect(shouldDefaultOpenList({ ...bare, ids: [1] }, true)).toBe(false);
    expect(shouldDefaultOpenList({ ...bare, sort: "name", size: 50 }, true)).toBe(true);
  });
});

describe("returnTo validation and mutation helpers", () => {
  const base: ListsUrlState = {
    load: 9,
    isNew: false,
    filter: "x",
    sort: "name",
    offset: 15,
    size: 30,
    ids: null,
    undo: null,
  };

  it("accepts only same-route /lists targets", () => {
    expect(parseListsReturnTo("/lists?load=9&filter=x")).toMatchObject({ load: 9, filter: "x" });
    expect(parseListsReturnTo("/lists")).toBeTruthy();
    expect(parseListsReturnTo("/lists#top")).toBeTruthy();
    expect(parseListsReturnTo("https://evil.example/lists")).toBeNull();
    expect(parseListsReturnTo("//evil.example/lists?load=1")).toBeNull();
    expect(parseListsReturnTo("/lists/../admin")).toBeNull();
    expect(parseListsReturnTo("/lists-other")).toBeNull();
    expect(parseListsReturnTo("/admin")).toBeNull();
    expect(parseListsReturnTo(null)).toBeNull();
    expect(parseListsReturnTo(42)).toBeNull();
  });

  it("falls back when deleting with an invalid return target", () => {
    expect(buildListsHrefAfterDelete("https://evil.example", 4)).toBe("/lists?undo=4");
    expect(buildListsHrefAfterRestore("nope")).toBe("/lists");
  });

  it("switches to the new-list form when the active list is deleted", () => {
    const next = applyListDeletionToUrlState(base, 9);
    expect(next).toMatchObject({ load: null, isNew: true, undo: 9 });
    expect(buildListsHref(next)).toBe("/lists?new=1&filter=x&sort=name&offset=15&size=30&undo=9");
  });

  it("keeps another active list and removes the id from ids mode", () => {
    const other = applyListDeletionToUrlState({ ...base, load: 3, ids: [2, 9, 7] }, 9);
    expect(other.load).toBe(3);
    expect(other.ids).toEqual([2, 7]);
    expect(other.undo).toBe(9);
    const last = applyListDeletionToUrlState({ ...base, load: 3, ids: [9] }, 9);
    expect(last.ids).toBeNull();
    expect(last.load).toBe(3);
  });

  it("clears the undo parameter on restore", () => {
    expect(applyListRestoreToUrlState({ ...base, undo: 9 }).undo).toBeNull();
    expect(buildListsHrefAfterRestore("/lists?load=9&undo=9")).toBe("/lists?load=9");
  });
});
