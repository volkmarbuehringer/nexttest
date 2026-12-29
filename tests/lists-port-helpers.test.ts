import { afterEach, describe, expect, it, vi } from "vitest";
import {
  deriveSidebarSuggestions,
  filterSidebarSuggestions,
  SIDEBAR_SUGGESTION_LIMIT,
} from "@/lib/lists-autocomplete";
import {
  findMenuTypeaheadTarget,
  menuItemSearchText,
  nextMenuFocusIndex,
} from "@/lib/lists-menu";
import {
  playRowEntrance,
  playRowExit,
  prefersReducedMotion,
  ROW_ENTRANCE_DURATION_MS,
  ROW_EXIT_DURATION_MS,
  rowEntranceKeyframes,
  rowExitKeyframes,
} from "@/lib/lists-motion";
import {
  applyListReorder,
  listTransitionName,
} from "@/lib/lists-view-transition";

afterEach(() => {
  vi.unstubAllGlobals();
});

function stubMatchMedia(reduced: boolean): void {
  vi.stubGlobal("window", {
    matchMedia: (query: string) => ({
      matches: reduced && query.includes("prefers-reduced-motion"),
      media: query,
      addEventListener() {},
      removeEventListener() {},
    }),
  });
}

describe("sidebar autocomplete helpers", () => {
  it("derives deduped display labels, falling back to description and capping at 20", () => {
    const entries = [
      { title: "Alpha", description: "desc" },
      { title: "Alpha", description: "duplicate" },
      { title: "  ", description: "Beschreibung" },
      { title: "  ", description: "  " },
      ...Array.from({ length: 25 }, (_, i) => ({
        title: `Liste ${i}`,
        description: "",
      })),
    ];
    const suggestions = deriveSidebarSuggestions(entries);
    expect(suggestions.slice(0, 3)).toEqual(["Alpha", "Beschreibung", "Liste 0"]);
    expect(suggestions).toHaveLength(SIDEBAR_SUGGESTION_LIMIT);
    expect(new Set(suggestions).size).toBe(suggestions.length);
  });

  it("filters case-insensitively with de-DE locale semantics", () => {
    const suggestions = ["Äpfel Liste", "Beta Liste", "Gamma"];
    expect(filterSidebarSuggestions(suggestions, "äPF")).toEqual(["Äpfel Liste"]);
    expect(filterSidebarSuggestions(suggestions, "  list")).toEqual([
      "Äpfel Liste",
      "Beta Liste",
    ]);
    expect(filterSidebarSuggestions(suggestions, "")).toEqual(suggestions);
  });
});

describe("overflow menu helpers", () => {
  it("matches spoken labels without decorative glyph prefixes", () => {
    expect(menuItemSearchText("↺ Ansicht umkehren")).toBe("Ansicht umkehren");
    expect(menuItemSearchText("? Tastatur-Hilfe")).toBe("Tastatur-Hilfe");
    expect(menuItemSearchText("✕ Alle löschen")).toBe("Alle löschen");
  });

  it("navigates arrows/Home/End from the menu list and individual items", () => {
    expect(nextMenuFocusIndex(6, -1, "ArrowDown")).toBe(0);
    expect(nextMenuFocusIndex(6, -1, "ArrowUp")).toBe(5);
    expect(nextMenuFocusIndex(6, -1, "Home")).toBe(0);
    expect(nextMenuFocusIndex(6, -1, "End")).toBe(5);
    expect(nextMenuFocusIndex(6, 2, "ArrowDown")).toBe(3);
    expect(nextMenuFocusIndex(6, 5, "ArrowDown")).toBe(5);
    expect(nextMenuFocusIndex(6, 0, "ArrowUp")).toBe(0);
    expect(nextMenuFocusIndex(0, -1, "ArrowDown")).toBe(-1);
  });

  it("finds typeahead targets forward and wraps", () => {
    const labels: Array<string | string[]> = [
      "↺ Ansicht umkehren",
      ["⇄ Ansicht mischen", "mischen"],
      ["? Tastatur-Hilfe", "hilfe"],
      "✔ Nur Erledigte löschen",
    ];
    expect(findMenuTypeaheadTarget(labels, 1, "h")).toBe(2);
    expect(findMenuTypeaheadTarget(labels, 3, "a")).toBe(0);
    expect(findMenuTypeaheadTarget(labels, 3, "z")).toBe(-1);
  });
});

describe("row motion helpers", () => {
  it("reads the reduced-motion preference at call time", () => {
    stubMatchMedia(false);
    expect(prefersReducedMotion()).toBe(false);
    stubMatchMedia(true);
    expect(prefersReducedMotion()).toBe(true);
  });

  it("animates entrance and exit with the source durations/keyframes", () => {
    stubMatchMedia(false);
    const calls: Array<{
      keyframes: Keyframe[];
      options: KeyframeAnimationOptions;
    }> = [];
    const element = {
      style: { height: "", overflow: "", pointerEvents: "" },
      getBoundingClientRect: () => ({ height: 48 }),
      animate: (keyframes: Keyframe[], options: KeyframeAnimationOptions) => {
        calls.push({ keyframes, options });
        return {} as Animation;
      },
    };
    const entrance = playRowEntrance(element);
    expect(entrance).not.toBeNull();
    expect(calls[0]!.keyframes).toEqual(rowEntranceKeyframes());
    expect(calls[0]!.options.duration).toBe(ROW_ENTRANCE_DURATION_MS);
    expect(calls[0]!.options.fill).toBe("backwards");

    const exit = playRowExit(element as unknown as HTMLElement);
    expect(exit).not.toBeNull();
    expect(element.style.height).toBe("48px");
    expect(element.style.overflow).toBe("hidden");
    expect(element.style.pointerEvents).toBe("none");
    expect(calls[1]!.keyframes).toEqual(rowExitKeyframes());
    expect(calls[1]!.options.duration).toBe(ROW_EXIT_DURATION_MS);
    expect(calls[1]!.options.fill).toBe("forwards");
  });

  it("skips animations under reduced motion", () => {
    stubMatchMedia(true);
    const animate = vi.fn();
    const element = { animate };
    expect(playRowEntrance(element)).toBeNull();
    expect(
      playRowExit({
        style: {},
        getBoundingClientRect: () => ({ height: 20 }),
        animate,
      } as unknown as HTMLElement),
    ).toBeNull();
    expect(animate).not.toHaveBeenCalled();
  });
});

interface FakeRow {
  dataset: { itemId: string };
  style: {
    setProperty(name: string, value: string): void;
    removeProperty(name: string): void;
    getPropertyValue(name: string): string;
  };
  names: Map<string, string>;
}

function fakeRow(id: string): FakeRow {
  const names = new Map<string, string>();
  return {
    dataset: { itemId: id },
    names,
    style: {
      setProperty(name, value) {
        names.set(name, value);
      },
      removeProperty(name) {
        names.delete(name);
      },
      getPropertyValue(name) {
        return names.get(name) ?? "";
      },
    },
  };
}

function fakeContainer(ids: string[]) {
  let rows = ids.map(fakeRow);
  return {
    rows,
    replace(nextIds: string[]) {
      rows = nextIds.map(fakeRow);
    },
    querySelectorAll(selector: string) {
      return selector === "[data-item-id]" ? rows : [];
    },
    names() {
      return rows.map((row) => row.names.get("view-transition-name") ?? "");
    },
  };
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe("reorder view transition helper", () => {
  it("sanitizes ids into valid custom-ident names", () => {
    expect(listTransitionName("it:1 two")).toBe("list-item-it-1-two");
    expect(listTransitionName("a_b-9")).toBe("list-item-a_b-9");
  });

  it("names rows before the old snapshot, re-applies in the update, and clears on finish", async () => {
    stubMatchMedia(false);
    const updates: Array<() => void | Promise<void>> = [];
    const finished = deferred();
    const start = vi.fn((update: () => void | Promise<void>) => {
      updates.push(update);
      return { finished: finished.promise };
    });
    vi.stubGlobal("document", { startViewTransition: start });
    const container = fakeContainer(["a", "b", "c"]);
    let applied = 0;

    applyListReorder(container as unknown as HTMLElement, () => {
      applied++;
    });

    expect(start).toHaveBeenCalledTimes(1);
    expect(applied).toBe(0);
    expect(container.names()).toEqual([
      "list-item-a",
      "list-item-b",
      "list-item-c",
    ]);

    await updates[0]!();
    expect(applied).toBe(1);
    expect(container.names()).toEqual([
      "list-item-a",
      "list-item-b",
      "list-item-c",
    ]);

    finished.resolve();
    await finished.promise;
    await Promise.resolve();
    await Promise.resolve();
    expect(container.names()).toEqual(["", "", ""]);
  });

  it("names recreated rows inside the update callback", async () => {
    stubMatchMedia(false);
    const updates: Array<() => void | Promise<void>> = [];
    const finished = deferred();
    vi.stubGlobal("document", {
      startViewTransition: (update: () => void | Promise<void>) => {
        updates.push(update);
        return { finished: finished.promise };
      },
    });
    const container = fakeContainer(["a", "b"]);

    applyListReorder(container as unknown as HTMLElement, () => {
      container.replace(["b", "a"]);
    });
    await updates[0]!();
    expect(container.names()).toEqual(["list-item-b", "list-item-a"]);
    finished.resolve();
    await finished.promise;
    await Promise.resolve();
  });

  it("falls back synchronously without platform support or under reduced motion", () => {
    stubMatchMedia(false);
    vi.stubGlobal("document", {});
    const container = fakeContainer(["a", "b"]);
    let applied = 0;
    applyListReorder(container as unknown as HTMLElement, () => {
      applied++;
    });
    expect(applied).toBe(1);
    expect(container.names()).toEqual(["", ""]);

    stubMatchMedia(true);
    const start = vi.fn(() => ({ finished: Promise.resolve() }));
    vi.stubGlobal("document", { startViewTransition: start });
    applied = 0;
    applyListReorder(container as unknown as HTMLElement, () => {
      applied++;
    });
    expect(start).not.toHaveBeenCalled();
    expect(applied).toBe(1);
    expect(container.names()).toEqual(["", ""]);
  });

  it("runs the update exactly once when startViewTransition throws", () => {
    stubMatchMedia(false);
    vi.stubGlobal("document", {
      startViewTransition: () => {
        throw new Error("transition unavailable");
      },
    });
    const container = fakeContainer(["a"]);
    let applied = 0;
    applyListReorder(container as unknown as HTMLElement, () => {
      applied++;
    });
    expect(applied).toBe(1);
    expect(container.names()).toEqual([""]);
  });

  it("does not let a superseded transition clear the newer names", async () => {
    stubMatchMedia(false);
    const updates: Array<() => void | Promise<void>> = [];
    const first = deferred();
    const second = deferred();
    let count = 0;
    vi.stubGlobal("document", {
      startViewTransition: (update: () => void | Promise<void>) => {
        updates.push(update);
        count++;
        return { finished: count === 1 ? first.promise : second.promise };
      },
    });
    const container = fakeContainer(["a"]);

    applyListReorder(container as unknown as HTMLElement, () => {});
    applyListReorder(container as unknown as HTMLElement, () => {});
    expect(updates).toHaveLength(2);

    first.resolve();
    await first.promise;
    await Promise.resolve();
    await Promise.resolve();
    expect(container.names()).toEqual(["list-item-a"]);

    second.resolve();
    await second.promise;
    await Promise.resolve();
    await Promise.resolve();
    expect(container.names()).toEqual([""]);
  });

  it("absorbs skipped-transition ready rejections", async () => {
    stubMatchMedia(false);
    const finished = deferred();
    const updates: Array<() => void | Promise<void>> = [];
    vi.stubGlobal("document", {
      startViewTransition: (update: () => void | Promise<void>) => {
        updates.push(update);
        return {
          ready: Promise.reject(new DOMException("skipped", "AbortError")),
          finished: finished.promise,
        };
      },
    });
    const container = fakeContainer(["a"]);
    applyListReorder(container as unknown as HTMLElement, () => {});
    await updates[0]!();
    await Promise.resolve();
    expect(container.names()).toEqual(["list-item-a"]);
    finished.resolve();
    await finished.promise;
    await Promise.resolve();
    await Promise.resolve();
    expect(container.names()).toEqual([""]);
  });
});
