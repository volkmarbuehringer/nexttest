import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  CreateOutcome,
  CopyItemsOutcome,
  CopyListOutcome,
  DeleteOutcome,
  GetListOutcome,
  InsertListOutcome,
  ListTarget,
  ListsApi,
  ListsStateInput,
  ListsSummariesQuery,
  MergeOutcome,
  MoveItemOutcome,
  MoveItemsOutcome,
  PatchOutcome,
  RestoreOutcome,
  SearchTargetsOutcome,
  SummariesOutcome,
} from "@/lib/lists-api";
import type { ListsInitialData, ListsSidebarState } from "@/lib/lists-client-types";
import { normalizeListItems } from "@/lib/list-json";
import type { ListItem, ListPatchInput, ListState, ListSummary } from "@/lib/list-types";
import {
  LISTS_DRAFT_KEY,
  ListsStore,
  isListsDirty,
  type DraftStorage,
} from "@/lib/lists-store";

const NOW = 1_700_000_000_000;

class FakeStorage implements DraftStorage {
  readonly map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
}

function makeItem(overrides: Partial<ListItem> & { id: string }): ListItem {
  return { label: "Item " + overrides.id, ...overrides };
}

function withFreshIds(items: ListItem[]): ListItem[] {
  return items.map((item) => ({
    ...structuredClone(item),
    id: crypto.randomUUID(),
    ...(item.kind === "list" ? { items: withFreshIds(item.items ?? []) } : {}),
  }));
}

function makeState(overrides: Partial<ListState> & { id: number }): ListState {
  return {
    title: "Liste " + overrides.id,
    description: "",
    items: [],
    updated_at: NOW,
    ...overrides,
  };
}

function makeSummary(state: ListState): ListSummary {
  return {
    id: state.id,
    title: state.title,
    description: state.description,
    updated_at: state.updated_at,
    count: state.items.length,
    doneCount: state.items.filter((item) => item.done === true).length,
  };
}

function makeSidebar(overrides: Partial<ListsSidebarState> = {}): ListsSidebarState {
  return {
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
    ...overrides,
  };
}

function makeInitial(overrides: Partial<ListsInitialData> = {}): ListsInitialData {
  return {
    sidebar: makeSidebar(),
    activeList: null,
    pendingUndo: null,
    serverNow: NOW,
    ...overrides,
  };
}

function initialFor(
  active: ListState | null,
  records: ListState[] = active ? [active] : [],
  sidebarOverrides: Partial<ListsSidebarState> = {},
): ListsInitialData {
  return makeInitial({
    sidebar: makeSidebar({
      entries: records.map(makeSummary),
      total: records.length,
      ...sidebarOverrides,
    }),
    activeList: active,
  });
}

function createHarness(seed: ListState[] = []) {
  const records = new Map<number, ListState>();
  const deleted = new Map<number, ListState>();
  let nextId = 100;
  for (const record of seed) records.set(record.id, structuredClone(record));

  const getList = vi.fn(async (id: number): Promise<GetListOutcome> => {
    const state = records.get(id);
    return state
      ? { status: "ok", state: structuredClone(state) }
      : { status: "not_found" };
  });

  const getSummaries = vi.fn(
    async (query: ListsSummariesQuery): Promise<SummariesOutcome> => {
      let list = [...records.values()];
      const filter = query.filter?.trim().toLowerCase();
      if (filter) {
        list = list.filter(
          (row) =>
            (row.title + " " + row.description).toLowerCase().includes(filter) ||
            row.items.some((item) => item.label.toLowerCase().includes(filter)),
        );
      }
      if (query.sort === "name") {
        list.sort((a, b) => a.title.localeCompare(b.title));
      } else if (query.sort === "count") {
        list.sort((a, b) => b.items.length - a.items.length);
      } else {
        list.sort((a, b) => b.updated_at - a.updated_at || b.id - a.id);
      }
      const total = list.length;
      const data = list.slice(query.offset, query.offset + query.limit).map(makeSummary);
      return {
        status: "ok",
        data,
        hasMore: query.offset + query.limit < total,
        offset: query.offset,
        total,
      };
    },
  );

  const createList = vi.fn(async (input: ListsStateInput): Promise<CreateOutcome> => {
    const id = nextId++;
    const state: ListState = {
      id,
      title: input.title.trim(),
      description: input.description.trim(),
      items: input.items.map((item) => ({ ...item })),
      updated_at: NOW + id,
    };
    records.set(id, state);
    return { status: "ok", state: structuredClone(state) };
  });

  const patchList = vi.fn(
    async (id: number, partial: ListPatchInput, ifMatch?: number): Promise<PatchOutcome> => {
      const current = records.get(id);
      if (!current) return { status: "not_found" };
      if (ifMatch !== undefined && ifMatch !== current.updated_at) {
        return { status: "conflict", state: structuredClone(current) };
      }
      const updated: ListState = {
        ...current,
        ...(partial.title !== undefined ? { title: partial.title.trim() } : {}),
        ...(partial.description !== undefined
          ? { description: partial.description.trim() }
          : {}),
        ...(partial.items !== undefined
          ? { items: normalizeListItems(partial.items) }
          : {}),
        updated_at: current.updated_at + 1,
      };
      records.set(id, updated);
      return { status: "ok", state: structuredClone(updated) };
    },
  );

  const deleteList = vi.fn(async (id: number): Promise<DeleteOutcome> => {
    const current = records.get(id);
    if (!current) return { status: "not_found" };
    records.delete(id);
    deleted.set(id, current);
    return {
      status: "ok",
      deleted: { id, title: current.title, description: current.description },
    };
  });

  const restoreList = vi.fn(async (id: number): Promise<RestoreOutcome> => {
    const current = deleted.get(id);
    if (!current) return { status: "ok", statusText: "already_active" };
    deleted.delete(id);
    records.set(id, current);
    return { status: "ok", statusText: "restored" };
  });

  const searchTargets = vi.fn(
    async (query: string, signal?: AbortSignal): Promise<SearchTargetsOutcome> => {
      void signal;
      const filter = query.trim().toLowerCase();
      const targets: ListTarget[] = [];
      for (const state of records.values()) {
        if (
          filter &&
          !(
            (state.title + " " + state.description).toLowerCase().includes(filter) ||
            state.items.some((item) => item.label.toLowerCase().includes(filter))
          )
        ) {
          continue;
        }
        targets.push({
          id: state.id,
          title: state.title,
          description: state.description,
          count: state.items.length,
          doneCount: state.items.filter((item) => item.done === true).length,
          updated_at: state.updated_at,
        });
      }
      targets.sort((a, b) => b.updated_at - a.updated_at || b.id - a.id);
      return { status: "ok", targets, hasMore: false };
    },
  );

  const insertList = vi.fn(
    async (targetId: number, sourceId: number, ifMatch?: number): Promise<InsertListOutcome> => {
      const target = records.get(targetId);
      const source = records.get(sourceId);
      if (!target || !source) return { status: "not_found" };
      if (targetId === sourceId) return { status: "bad_request" };
      if (ifMatch !== undefined && ifMatch !== target.updated_at) {
        return { status: "conflict", state: structuredClone(target) };
      }
      if (source.items.length === 0) return { status: "bad_request" };
      const snapshotItem: ListItem = {
        id: crypto.randomUUID(),
        label: source.title.trim() || source.description.trim() || "Unbenannte Liste",
        kind: "list",
        items: structuredClone(source.items),
        updatedAt: target.updated_at + 1,
      };
      const updated: ListState = {
        ...target,
        items: [...structuredClone(target.items), snapshotItem],
        updated_at: target.updated_at + 1,
      };
      records.set(targetId, updated);
      return { status: "ok", state: structuredClone(updated) };
    },
  );

  const copyList = vi.fn(async (id: number): Promise<CopyListOutcome> => {
    const source = records.get(id);
    if (!source) return { status: "not_found" };
    const newId = nextId++;
    const baseTitle = source.title.trim() || source.description.trim() || "Liste";
    const state: ListState = {
      id: newId,
      title: `${baseTitle} (Kopie)`,
      description: source.description,
      items: withFreshIds(source.items),
      updated_at: Date.now(),
    };
    records.set(newId, state);
    return { status: "ok", state: structuredClone(state) };
  });

  const copyItems = vi.fn(
    async (
      sourceId: number,
      targetId: number,
      itemIds: string[],
      ifMatch?: number,
    ): Promise<CopyItemsOutcome> => {
      const source = records.get(sourceId);
      const target = records.get(targetId);
      if (!source || !target) return { status: "not_found" };
      if (sourceId === targetId) return { status: "bad_request" };
      if (ifMatch !== undefined && ifMatch !== source.updated_at) {
        return { status: "conflict", state: structuredClone(source) };
      }
      const wanted = new Set(itemIds);
      const selected = source.items.filter((item) => wanted.has(item.id));
      if (wanted.size === 0 || selected.length !== wanted.size) {
        return { status: "bad_request" };
      }
      const copied = withFreshIds(selected);
      const updated: ListState = {
        ...target,
        items: [...structuredClone(target.items), ...copied],
        updated_at: Math.max(Date.now(), source.updated_at + 1, target.updated_at + 1),
      };
      records.set(targetId, updated);
      return { status: "ok", copied: copied.length, target: structuredClone(updated) };
    },
  );

  const moveItem = vi.fn(
    async (
      sourceId: number,
      targetId: number,
      itemId: string,
      ifMatch?: number,
    ): Promise<MoveItemOutcome> => {
      const source = records.get(sourceId);
      const target = records.get(targetId);
      if (!source || !target) return { status: "not_found" };
      if (sourceId === targetId) return { status: "bad_request" };
      if (ifMatch !== undefined && ifMatch !== source.updated_at) {
        return { status: "conflict", state: structuredClone(source) };
      }
      const index = source.items.findIndex((item) => item.id === itemId);
      if (index === -1) return { status: "bad_request" };
      const now = Math.max(Date.now(), source.updated_at + 1, target.updated_at + 1);
      const movedItem = source.items[index]!;
      const nextSource: ListState = {
        ...source,
        items: source.items.filter((item) => item.id !== itemId),
        updated_at: now,
      };
      const nextTarget: ListState = {
        ...target,
        items: [...structuredClone(target.items), structuredClone(movedItem)],
        updated_at: now,
      };
      records.set(sourceId, nextSource);
      records.set(targetId, nextTarget);
      return {
        status: "ok",
        source: structuredClone(nextSource),
        target: structuredClone(nextTarget),
      };
    },
  );

  const moveItems = vi.fn(
    async (
      sourceId: number,
      targetId: number,
      itemIds: string[],
      ifMatch?: number,
    ): Promise<MoveItemsOutcome> => {
      const source = records.get(sourceId);
      const target = records.get(targetId);
      if (!source || !target) return { status: "not_found" };
      if (sourceId === targetId) return { status: "bad_request" };
      if (ifMatch !== undefined && ifMatch !== source.updated_at) {
        return { status: "conflict", state: structuredClone(source) };
      }
      const wanted = new Set(itemIds);
      const selected = source.items.filter((item) => wanted.has(item.id));
      if (wanted.size === 0 || selected.length !== wanted.size) {
        return { status: "bad_request" };
      }
      const now = Math.max(Date.now(), source.updated_at + 1, target.updated_at + 1);
      const nextSource: ListState = {
        ...source,
        items: source.items.filter((item) => !wanted.has(item.id)),
        updated_at: now,
      };
      const nextTarget: ListState = {
        ...target,
        items: [...structuredClone(target.items), ...structuredClone(selected)],
        updated_at: now,
      };
      records.set(sourceId, nextSource);
      records.set(targetId, nextTarget);
      return {
        status: "ok",
        source: structuredClone(nextSource),
        target: structuredClone(nextTarget),
        moved: selected.length,
      };
    },
  );

  const merge = vi.fn(
    async (sourceId: number, targetId: number, ifMatch?: number): Promise<MergeOutcome> => {
      const source = records.get(sourceId);
      const target = records.get(targetId);
      if (!source || !target) return { status: "not_found" };
      if (sourceId === targetId) return { status: "bad_request" };
      if (ifMatch !== undefined && ifMatch !== source.updated_at) {
        return { status: "conflict", state: structuredClone(source) };
      }
      if (source.items.length === 0) return { status: "bad_request" };
      const copied = withFreshIds(source.items);
      const updated: ListState = {
        ...target,
        items: [...structuredClone(target.items), ...copied],
        updated_at: Math.max(Date.now(), source.updated_at + 1, target.updated_at + 1),
      };
      records.set(targetId, updated);
      return { status: "ok", target: structuredClone(updated) };
    },
  );

  const sendKeepalivePatch = vi.fn();

  const api: ListsApi = {
    getList,
    getSummaries,
    createList,
    patchList,
    deleteList,
    restoreList,
    searchTargets,
    insertList,
    copyList,
    copyItems,
    moveItem,
    moveItems,
    merge,
    sendKeepalivePatch,
  };
  const mocks = {
    getList,
    getSummaries,
    createList,
    patchList,
    deleteList,
    restoreList,
    searchTargets,
    insertList,
    copyList,
    copyItems,
    moveItem,
    moveItems,
    merge,
    sendKeepalivePatch,
  };
  return { api, records, deleted, mocks };
}

interface UrlChange {
  href: string;
  mode: "push" | "replace";
}

function createStore(
  initial: ListsInitialData,
  options: {
    api?: ListsApi;
    storage?: DraftStorage | null;
    urlChanges?: UrlChange[];
  } = {},
): { store: ListsStore; urlChanges: UrlChange[] } {
  const urlChanges = options.urlChanges ?? [];
  const store = new ListsStore(initial, {
    api: options.api,
    storage: options.storage === undefined ? null : options.storage,
    onUrlChange: (href, mode) => {
      urlChanges.push({ href, mode });
    },
  });
  return { store, urlChanges };
}

async function flushAsync(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0);
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("ListsStore hydration", () => {
  it("hydrates the active list, sidebar and baseline without dirty state", () => {
    const state = makeState({
      id: 1,
      title: "Eins",
      description: "Beschreibung",
      items: [makeItem({ id: "a", done: true })],
      updated_at: NOW,
    });
    const { store } = createStore(initialFor(state));
    const snapshot = store.getSnapshot();
    expect(snapshot.activeListId).toBe(1);
    expect(snapshot.title).toBe("Eins");
    expect(snapshot.description).toBe("Beschreibung");
    expect(snapshot.items).toEqual([{ id: "a", label: "Item a", done: true }]);
    expect(snapshot.loadedUpdatedAt).toBe(NOW);
    expect(snapshot.cleanTitle).toBe("Eins");
    expect(isListsDirty(snapshot)).toBe(false);
    expect(snapshot.saveStatus).toBe("saved");
    expect(snapshot.clock).toBe(NOW);
    expect(snapshot.sidebar.entries[0]!.title).toBe("Eins");
  });

  it("restores a session draft only after init, once", () => {
    const storage = new FakeStorage();
    storage.setItem(
      LISTS_DRAFT_KEY,
      JSON.stringify({
        title: "Entwurf",
        description: "",
        items: [{ id: "x", label: "Punkt" }],
      }),
    );
    const { store } = createStore(makeInitial(), { storage });
    expect(store.getSnapshot().title).toBe("");
    store.init();
    let snapshot = store.getSnapshot();
    expect(snapshot.title).toBe("Entwurf");
    expect(snapshot.items).toHaveLength(1);
    expect(snapshot.draftRestored).toBe(true);
    expect(snapshot.saveStatus).toBe("dirty");
    expect(isListsDirty(snapshot)).toBe(true);
    store.init();
    snapshot = store.getSnapshot();
    expect(snapshot.items).toHaveLength(1);
  });
});

describe("ListsStore editing and autosave", () => {
  it("saves title edits after 1500ms, syncs the sidebar live and applies the server echo", async () => {
    const state = makeState({ id: 1, title: "Alt" });
    const harness = createHarness([state]);
    const { store } = createStore(initialFor(state), { api: harness.api });
    store.setTitle("Neu");
    let snapshot = store.getSnapshot();
    expect(snapshot.saveStatus).toBe("dirty");
    expect(isListsDirty(snapshot)).toBe(true);
    expect(snapshot.sidebar.entries[0]!.title).toBe("Neu");
    await vi.advanceTimersByTimeAsync(1499);
    expect(harness.mocks.patchList).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(harness.mocks.patchList).toHaveBeenCalledTimes(1);
    const [id, partial, ifMatch] = harness.mocks.patchList.mock.calls[0]!;
    expect(id).toBe(1);
    expect(partial).toEqual({ title: "Neu" });
    expect(ifMatch).toBe(NOW);
    snapshot = store.getSnapshot();
    expect(snapshot.saveStatus).toBe("saved");
    expect(snapshot.title).toBe("Neu");
    expect(snapshot.cleanTitle).toBe("Neu");
    expect(snapshot.loadedUpdatedAt).toBe(NOW + 1);
    expect(snapshot.sidebar.entries[0]!.title).toBe("Neu");
    expect(snapshot.sidebar.entries[0]!.updated_at).toBe(NOW + 1);
  });

  it("blur accelerates the pending debounce to 300ms", async () => {
    const state = makeState({ id: 1, title: "Alt" });
    const harness = createHarness([state]);
    const { store } = createStore(initialFor(state), { api: harness.api });
    store.setTitle("Neu");
    await vi.advanceTimersByTimeAsync(1000);
    store.blurEditorField();
    await vi.advanceTimersByTimeAsync(299);
    expect(harness.mocks.patchList).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(harness.mocks.patchList).toHaveBeenCalledTimes(1);
  });

  it("adds, toggles, edits and deletes items with fast saves and undo", async () => {
    const state = makeState({
      id: 1,
      items: [
        makeItem({
          id: "a",
          label: "A",
          done: false,
          priority: "high",
          due: "2026-02-01",
          tags: ["tag1", "tag2"],
        }),
      ],
    });
    const harness = createHarness([state]);
    const { store } = createStore(initialFor(state), { api: harness.api });

    store.setNewItemLabel("  Eins  ");
    store.addItem();
    let snapshot = store.getSnapshot();
    expect(snapshot.newItemLabel).toBe("");
    expect(snapshot.items).toHaveLength(2);
    expect(snapshot.items[1]!.label).toBe("Eins");
    expect(snapshot.sidebar.entries[0]!.count).toBe(2);
    expect(snapshot.saveStatus).toBe("dirty");
    await vi.advanceTimersByTimeAsync(299);
    expect(harness.mocks.patchList).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(harness.mocks.patchList).toHaveBeenCalledTimes(1);
    expect(harness.mocks.patchList.mock.calls[0]![1].items).toHaveLength(2);
    expect(store.getSnapshot().saveStatus).toBe("saved");

    const addedId = store.getSnapshot().items[1]!.id;
    store.toggleItem(addedId);
    snapshot = store.getSnapshot();
    expect(snapshot.items[1]!.done).toBe(true);
    expect(snapshot.sidebar.entries[0]!.doneCount).toBe(1);
    await vi.advanceTimersByTimeAsync(300);
    expect(harness.mocks.patchList).toHaveBeenCalledTimes(2);
    expect(harness.mocks.patchList.mock.calls[1]![1].items![1]!.done).toBe(true);

    store.startEdit("a");
    expect(store.getSnapshot().editDraft?.id).toBe("a");
    store.setEditLabel("  A neu  ");
    store.saveEdit();
    snapshot = store.getSnapshot();
    expect(snapshot.editDraft).toBeNull();
    const edited = snapshot.items[0]!;
    expect(edited.label).toBe("A neu");
    expect(edited.priority).toBe("high");
    expect(edited.due).toBe("2026-02-01");
    expect(edited.tags).toEqual(["tag1", "tag2"]);
    expect(typeof edited.updatedAt).toBe("number");
    await vi.advanceTimersByTimeAsync(300);
    expect(harness.mocks.patchList).toHaveBeenCalledTimes(3);

    store.deleteItem(addedId);
    snapshot = store.getSnapshot();
    expect(snapshot.items).toHaveLength(1);
    expect(snapshot.undoItem?.kind).toBe("delete");
    expect(snapshot.undoItem?.items).toHaveLength(2);
    expect(snapshot.sidebar.entries[0]!.count).toBe(1);
    await vi.advanceTimersByTimeAsync(300);
    expect(harness.mocks.patchList).toHaveBeenCalledTimes(4);
    expect(harness.mocks.patchList.mock.calls[3]![1].items).toHaveLength(1);

    store.undoItemChange();
    snapshot = store.getSnapshot();
    expect(snapshot.items).toHaveLength(2);
    expect(snapshot.undoItem).toBeNull();
    expect(snapshot.saveStatus).toBe("dirty");
    await vi.advanceTimersByTimeAsync(300);
    expect(harness.mocks.patchList).toHaveBeenCalledTimes(5);
    expect(harness.mocks.patchList.mock.calls[4]![1].items).toHaveLength(2);

    // A non-destructive edit clears a lingering delete undo chip.
    store.deleteItem(addedId);
    expect(store.getSnapshot().undoItem).not.toBeNull();
    store.setTitle("Anders");
    expect(store.getSnapshot().undoItem).toBeNull();
  });

  it("edits a full metadata draft, clears emptied fields and preserves unknown fields", async () => {
    const original = {
      id: "a",
      label: "A",
      done: false,
      priority: "high",
      due: "2026-02-01",
      tags: ["x", "y"],
      custom: "keep",
    } as ListItem;
    const state = makeState({
      id: 1,
      items: [original, makeItem({ id: "n", label: "N", kind: "list" })],
    });
    const harness = createHarness([state]);
    const { store } = createStore(initialFor(state), { api: harness.api });

    store.startEdit("a");
    expect(store.getSnapshot().editDraft).toEqual({
      id: "a",
      label: "A",
      priority: "high",
      due: "2026-02-01",
      tags: "x, y",
    });
    store.setEditLabel("  Neu  ");
    store.setEditPriority("low");
    store.setEditDue("2026-03-04");
    store.setEditTags(" eins, eins ,zwei ");
    store.saveEdit();
    let snapshot = store.getSnapshot();
    expect(snapshot.editDraft).toBeNull();
    expect(snapshot.items[0]).toEqual({
      id: "a",
      label: "Neu",
      done: false,
      priority: "low",
      due: "2026-03-04",
      tags: ["eins", "zwei"],
      custom: "keep",
      updatedAt: NOW,
    });
    await vi.advanceTimersByTimeAsync(299);
    expect(harness.mocks.patchList).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(harness.mocks.patchList).toHaveBeenCalledTimes(1);
    expect(harness.mocks.patchList.mock.calls[0]![1].items![0]).toMatchObject({
      id: "a",
      label: "Neu",
      priority: "low",
      due: "2026-03-04",
      tags: ["eins", "zwei"],
    });

    const clearState = makeState({
      id: 2,
      items: [
        {
          id: "b",
          label: "B",
          done: false,
          priority: "high",
          due: "2026-02-01",
          tags: ["x"],
          custom: "keep",
        } as ListItem,
        makeItem({ id: "n2", label: "N", kind: "list" }),
      ],
    });
    const clearHarness = createHarness([clearState]);
    const { store: clearStore } = createStore(initialFor(clearState), {
      api: clearHarness.api,
    });
    clearStore.startEdit("b");
    clearStore.setEditPriority("");
    clearStore.setEditDue("");
    clearStore.setEditTags("");
    clearStore.saveEdit();
    snapshot = clearStore.getSnapshot();
    expect(snapshot.items[0]).toEqual({
      id: "b",
      label: "B",
      done: false,
      custom: "keep",
      updatedAt: NOW + 300,
    });
    await vi.advanceTimersByTimeAsync(300);
    expect(clearHarness.mocks.patchList).toHaveBeenCalledTimes(1);
    expect(clearHarness.mocks.patchList.mock.calls[0]![1].items![0]).toEqual({
      id: "b",
      label: "B",
      done: false,
      custom: "keep",
      updatedAt: NOW + 300,
    });

    clearStore.startEdit("b");
    clearStore.setEditLabel("changed");
    clearStore.setEditTags("q");
    clearStore.cancelEdit();
    expect(clearStore.getSnapshot().editDraft).toBeNull();
    expect(clearStore.getSnapshot().items[0]!.label).toBe("B");

    clearStore.startEdit("n2");
    expect(clearStore.getSnapshot().editDraft).toBeNull();
  });

  it("keeps a single in-flight save per list and rebases on drift", async () => {
    const state = makeState({ id: 1, title: "Alt", updated_at: NOW });
    const harness = createHarness([state]);
    const { store } = createStore(initialFor(state), { api: harness.api });
    let resolvePatch!: (value: PatchOutcome) => void;
    const pending = new Promise<PatchOutcome>((resolve) => {
      resolvePatch = resolve;
    });
    harness.mocks.patchList.mockImplementationOnce(() => pending);

    store.setTitle("A");
    await vi.advanceTimersByTimeAsync(1500);
    expect(harness.mocks.patchList).toHaveBeenCalledTimes(1);
    expect(store.getSnapshot().saveStatus).toBe("saving");

    store.setTitle("AB");
    const first = store.saveNow();
    const second = store.saveNow();
    expect(first).toBe(second);
    expect(harness.mocks.patchList).toHaveBeenCalledTimes(1);

    harness.records.set(1, { ...state, title: "A", updated_at: NOW + 5 });
    resolvePatch({
      status: "ok",
      state: { ...state, title: "A", updated_at: NOW + 5 },
    });
    expect(await first).toBe(true);
    let snapshot = store.getSnapshot();
    expect(snapshot.title).toBe("AB");
    expect(snapshot.cleanTitle).toBe("A");
    expect(snapshot.saveStatus).toBe("dirty");
    expect(snapshot.loadedUpdatedAt).toBe(NOW + 5);

    await vi.advanceTimersByTimeAsync(1500);
    expect(harness.mocks.patchList).toHaveBeenCalledTimes(2);
    const secondCall = harness.mocks.patchList.mock.calls[1]!;
    expect(secondCall[1]).toEqual({ title: "AB" });
    expect(secondCall[2]).toBe(NOW + 5);
    snapshot = store.getSnapshot();
    expect(snapshot.saveStatus).toBe("saved");
    expect(snapshot.title).toBe("AB");
    expect(snapshot.loadedUpdatedAt).toBe(NOW + 6);
  });

  it("handles conflicts: pauses autosave, reloads server state, overwrites with the new ETag", async () => {
    const state = makeState({ id: 1, title: "Alt", updated_at: NOW });
    const serverState = makeState({ id: 1, title: "Server", updated_at: NOW + 50 });
    const harness = createHarness([state]);
    const { store } = createStore(initialFor(state), { api: harness.api });
    harness.mocks.patchList.mockResolvedValueOnce({ status: "conflict", state: serverState });

    store.setTitle("Lokal");
    await vi.advanceTimersByTimeAsync(1500);
    let snapshot = store.getSnapshot();
    expect(snapshot.conflict).toEqual(serverState);
    expect(snapshot.saveStatus).toBe("error");

    store.setTitle("Lokal2");
    snapshot = store.getSnapshot();
    expect(snapshot.saveStatus).toBe("dirty");
    await vi.advanceTimersByTimeAsync(5000);
    expect(harness.mocks.patchList).toHaveBeenCalledTimes(1);
    expect(await store.flushNow()).toBe(false);

    store.reloadFromServer();
    snapshot = store.getSnapshot();
    expect(snapshot.title).toBe("Server");
    expect(snapshot.conflict).toBeNull();
    expect(snapshot.saveStatus).toBe("saved");
    expect(snapshot.loadedUpdatedAt).toBe(NOW + 50);
    expect(snapshot.sidebar.entries[0]!.title).toBe("Server");
    expect(isListsDirty(snapshot)).toBe(false);

    // Force overwrite: sends local state with the conflict's ETag.
    harness.mocks.patchList.mockResolvedValueOnce({ status: "conflict", state: serverState });
    store.setTitle("Lokal3");
    await vi.advanceTimersByTimeAsync(1500);
    expect(store.getSnapshot().conflict).not.toBeNull();
    harness.mocks.patchList.mockResolvedValueOnce({
      status: "ok",
      state: { ...serverState, title: "Lokal3", updated_at: NOW + 60 },
    });
    store.forceOverwrite();
    expect(store.getSnapshot().conflict).toBeNull();
    await flushAsync();
    snapshot = store.getSnapshot();
    expect(snapshot.saveStatus).toBe("saved");
    expect(snapshot.title).toBe("Lokal3");
    expect(snapshot.loadedUpdatedAt).toBe(NOW + 60);
    const overwriteCall = harness.mocks.patchList.mock.calls[2]!;
    expect(overwriteCall[1]).toEqual({ title: "Lokal3" });
    expect(overwriteCall[2]).toBe(NOW + 50);
  });

  it("discardChanges reverts to the last saved baseline and clears the timer", async () => {
    const state = makeState({ id: 1, title: "Alt", items: [makeItem({ id: "a" })] });
    const harness = createHarness([state]);
    const { store } = createStore(initialFor(state), { api: harness.api });
    store.setTitle("Neu");
    store.setDescription("Beschreibung");
    store.deleteItem("a");
    expect(isListsDirty(store.getSnapshot())).toBe(true);
    store.discardChanges();
    const snapshot = store.getSnapshot();
    expect(snapshot.title).toBe("Alt");
    expect(snapshot.description).toBe("");
    expect(snapshot.items).toHaveLength(1);
    expect(snapshot.saveStatus).toBe("saved");
    expect(snapshot.undoItem).toBeNull();
    expect(snapshot.sidebar.entries[0]!.title).toBe("Alt");
    await vi.advanceTimersByTimeAsync(3000);
    expect(harness.mocks.patchList).not.toHaveBeenCalled();
  });

  it("shows save errors, retries on online, and dismisses them honestly", async () => {
    const state = makeState({ id: 1, title: "Alt" });
    const harness = createHarness([state]);
    const { store } = createStore(initialFor(state), { api: harness.api });
    harness.mocks.patchList.mockResolvedValueOnce({ status: "error", network: true });
    store.setTitle("Neu");
    await vi.advanceTimersByTimeAsync(1500);
    let snapshot = store.getSnapshot();
    expect(snapshot.saveStatus).toBe("error");
    expect(snapshot.saveError).toBe("Speichern fehlgeschlagen (Netzwerkfehler)");

    store.handleOffline();
    expect(store.getSnapshot().offline).toBe(true);
    store.handleOnline();
    expect(store.getSnapshot().offline).toBe(false);
    await flushAsync();
    expect(harness.mocks.patchList).toHaveBeenCalledTimes(2);
    snapshot = store.getSnapshot();
    expect(snapshot.saveStatus).toBe("saved");
    expect(snapshot.saveError).toBe("");
    expect(snapshot.title).toBe("Neu");

    // Dismissing an error keeps the edit honestly marked dirty.
    harness.mocks.patchList.mockRejectedValueOnce(new TypeError("offline"));
    store.setTitle("Noch neu");
    await vi.advanceTimersByTimeAsync(1500);
    expect(store.getSnapshot().saveStatus).toBe("error");
    store.dismissSaveError();
    snapshot = store.getSnapshot();
    expect(snapshot.saveError).toBe("");
    expect(snapshot.saveStatus).toBe("dirty");
  });
});

describe("ListsStore new-list drafts and creation", () => {
  it("persists new-list drafts in sessionStorage and clears them when reverted", () => {
    const storage = new FakeStorage();
    const harness = createHarness();
    const { store } = createStore(makeInitial(), { api: harness.api, storage });
    store.init();
    store.setTitle("Entwurf");
    expect(storage.getItem(LISTS_DRAFT_KEY)).toContain("Entwurf");
    store.setNewItemLabel("Punkt");
    store.addItem();
    const draft = JSON.parse(storage.getItem(LISTS_DRAFT_KEY)!) as {
      title: string;
      items: Array<{ label: string }>;
    };
    expect(draft.title).toBe("Entwurf");
    expect(draft.items[0]!.label).toBe("Punkt");
    expect(store.getSnapshot().saveStatus).toBe("dirty");
    store.setTitle("");
    // Items still present, so the draft remains; clearing everything removes it.
    expect(storage.getItem(LISTS_DRAFT_KEY)).not.toBeNull();
    store.deleteItem(store.getSnapshot().items[0]!.id);
    expect(storage.getItem(LISTS_DRAFT_KEY)).toBeNull();
    expect(store.getSnapshot().draftRestored).toBe(false);
    expect(store.getSnapshot().saveStatus).toBe("saved");
  });

  it("restores a draft on init and discards it explicitly", () => {
    const storage = new FakeStorage();
    const draft = { title: "Alt", description: "D", items: [{ id: "x", label: "X" }] };
    storage.setItem(LISTS_DRAFT_KEY, JSON.stringify(draft));
    const harness = createHarness();
    const { store } = createStore(makeInitial({ serverNow: NOW + 1000 }), {
      api: harness.api,
      storage,
    });
    store.init();
    let snapshot = store.getSnapshot();
    expect(snapshot.title).toBe("Alt");
    expect(snapshot.description).toBe("D");
    expect(snapshot.draftRestored).toBe(true);
    store.discardDraft();
    snapshot = store.getSnapshot();
    expect(snapshot.title).toBe("");
    expect(snapshot.description).toBe("");
    expect(snapshot.items).toEqual([]);
    expect(snapshot.draftRestored).toBe(false);
    expect(snapshot.saveStatus).toBe("saved");
    expect(storage.getItem(LISTS_DRAFT_KEY)).toBeNull();
  });

  it("creates only on explicit create, clears the draft, updates the URL and refreshes the sidebar", async () => {
    const storage = new FakeStorage();
    const harness = createHarness();
    const urlChanges: UrlChange[] = [];
    const { store } = createStore(makeInitial(), {
      api: harness.api,
      storage,
      urlChanges,
    });
    store.init();
    store.setTitle("  Meine Liste  ");
    store.setNewItemLabel("A");
    store.addItem();
    await vi.advanceTimersByTimeAsync(5000);
    expect(harness.mocks.patchList).not.toHaveBeenCalled();
    expect(harness.mocks.createList).not.toHaveBeenCalled();

    const ok = await store.create();
    expect(ok).toBe(true);
    expect(harness.mocks.createList).toHaveBeenCalledTimes(1);
    const input = harness.mocks.createList.mock.calls[0]![0];
    expect(input.title).toBe("  Meine Liste  ");
    expect(input.items[0]!.label).toBe("A");
    let snapshot = store.getSnapshot();
    expect(snapshot.activeListId).toBe(100);
    expect(snapshot.title).toBe("Meine Liste");
    expect(snapshot.cleanTitle).toBe("Meine Liste");
    expect(snapshot.saveStatus).toBe("saved");
    expect(snapshot.draftRestored).toBe(false);
    expect(storage.getItem(LISTS_DRAFT_KEY)).toBeNull();
    expect(urlChanges).toEqual([{ href: "/lists?load=100", mode: "push" }]);
    await flushAsync();
    expect(harness.mocks.getSummaries).toHaveBeenCalledTimes(1);
    snapshot = store.getSnapshot();
    expect(snapshot.sidebar.entries.map((entry) => entry.id)).toEqual([100]);
    expect(snapshot.sidebar.total).toBe(1);
  });

  it("rejects an empty create locally and retries failed creates", async () => {
    const harness = createHarness();
    const { store } = createStore(makeInitial(), { api: harness.api });
    expect(await store.create()).toBe(false);
    expect(harness.mocks.createList).not.toHaveBeenCalled();
    expect(store.getSnapshot().saveError).toContain("Titel");

    store.setTitle("X");
    harness.mocks.createList.mockResolvedValueOnce({ status: "error", network: false });
    expect(await store.create()).toBe(false);
    expect(store.getSnapshot().saveStatus).toBe("error");
    expect(store.getSnapshot().saveError).toBe("Speichern fehlgeschlagen");

    expect(await store.create()).toBe(true);
    expect(store.getSnapshot().activeListId).toBe(100);
    expect(store.getSnapshot().saveStatus).toBe("saved");
  });

  it("keeps edits typed while create is in flight dirty and autosaves them", async () => {
    const harness = createHarness();
    const { store } = createStore(makeInitial(), { api: harness.api });
    let resolveCreate!: (value: CreateOutcome) => void;
    const pending = new Promise<CreateOutcome>((resolve) => {
      resolveCreate = resolve;
    });
    harness.mocks.createList.mockImplementationOnce(() => pending);
    store.setTitle("Erst");
    const createPromise = store.create();
    store.setTitle("Geändert");
    resolveCreate({
      status: "ok",
      state: { id: 100, title: "Erst", description: "", items: [], updated_at: NOW + 100 },
    });
    expect(await createPromise).toBe(true);
    const snapshot = store.getSnapshot();
    expect(snapshot.activeListId).toBe(100);
    expect(snapshot.title).toBe("Geändert");
    expect(snapshot.cleanTitle).toBe("Erst");
    expect(snapshot.saveStatus).toBe("dirty");
    expect(snapshot.loadedUpdatedAt).toBe(NOW + 100);
    harness.records.set(100, {
      id: 100,
      title: "Erst",
      description: "",
      items: [],
      updated_at: NOW + 100,
    });
    await vi.advanceTimersByTimeAsync(1500);
    expect(harness.mocks.patchList).toHaveBeenCalledTimes(1);
    expect(harness.mocks.patchList.mock.calls[0]![1]).toEqual({ title: "Geändert" });
    expect(harness.mocks.patchList.mock.calls[0]![2]).toBe(NOW + 100);
    expect(store.getSnapshot().saveStatus).toBe("saved");
  });
});

describe("ListsStore list navigation", () => {
  it("saves the outgoing list before switching, loads another list and pushes the URL", async () => {
    const first = makeState({ id: 1, title: "Eins", items: [makeItem({ id: "a" })] });
    const second = makeState({
      id: 2,
      title: "Zwei",
      items: [makeItem({ id: "b", label: "B" })],
      updated_at: NOW + 10,
    });
    const harness = createHarness([first, second]);
    const urlChanges: UrlChange[] = [];
    const { store } = createStore(initialFor(first, [first, second]), {
      api: harness.api,
      urlChanges,
    });
    store.setTitle("Eins geändert");
    await store.selectList(2);
    expect(harness.mocks.sendKeepalivePatch).not.toHaveBeenCalled();
    expect(harness.mocks.patchList).toHaveBeenCalledTimes(1);
    expect(harness.mocks.patchList).toHaveBeenCalledWith(
      1,
      { title: "Eins geändert" },
      NOW,
    );
    expect(isListsDirty(store.getSnapshot())).toBe(false);
    const call = harness.mocks.getList.mock.calls[0]!;
    expect(call[0]).toBe(2);
    const snapshot = store.getSnapshot();
    expect(snapshot.activeListId).toBe(2);
    expect(snapshot.title).toBe("Zwei");
    expect(snapshot.items[0]!.label).toBe("B");
    expect(snapshot.loadedUpdatedAt).toBe(NOW + 10);
    expect(isListsDirty(snapshot)).toBe(false);
    expect(snapshot.saveStatus).toBe("saved");
    expect(urlChanges).toEqual([{ href: "/lists?load=2", mode: "push" }]);
    expect(snapshot.sidebar.entries[1]!.updated_at).toBe(NOW + 10);
  });

  it("aborts a list switch when saving the outgoing list fails", async () => {
    const first = makeState({ id: 1, title: "Eins", items: [makeItem({ id: "a" })] });
    const second = makeState({ id: 2, title: "Zwei", items: [makeItem({ id: "b" })] });
    const harness = createHarness([first, second]);
    const { store } = createStore(initialFor(first, [first, second]), { api: harness.api });
    harness.mocks.patchList.mockResolvedValueOnce({ status: "error", network: true });
    store.setTitle("Lokal");
    await store.selectList(2);
    expect(harness.mocks.getList).not.toHaveBeenCalled();
    const snapshot = store.getSnapshot();
    expect(snapshot.activeListId).toBe(1);
    expect(snapshot.title).toBe("Lokal");
    expect(isListsDirty(snapshot)).toBe(true);
    expect(snapshot.loadError).toContain("Wechsel abgebrochen");
  });

  it("does not reset a newly selected list when an earlier active delete resolves", async () => {
    const first = makeState({ id: 1, title: "Eins" });
    const second = makeState({ id: 2, title: "Zwei" });
    const harness = createHarness([first, second]);
    const { store } = createStore(initialFor(first, [first, second]), { api: harness.api });
    let resolveDelete!: (outcome: DeleteOutcome) => void;
    harness.mocks.deleteList.mockImplementationOnce(
      () => new Promise<DeleteOutcome>((resolve) => { resolveDelete = resolve; }),
    );
    const deleting = store.deleteList(1);
    await flushAsync();
    await store.selectList(2);
    resolveDelete({ status: "ok", deleted: { id: 1, title: "Eins", description: "" } });
    expect(await deleting).toBe(true);
    const snapshot = store.getSnapshot();
    expect(snapshot.activeListId).toBe(2);
    expect(snapshot.title).toBe("Zwei");
    expect(snapshot.pendingUndo?.id).toBe(1);
  });

  it("handles a missing list without wiping the sidebar and shows a load error", async () => {
    const first = makeState({ id: 1, title: "Eins" });
    const harness = createHarness([first]);
    const urlChanges: UrlChange[] = [];
    const { store } = createStore(initialFor(first), { api: harness.api, urlChanges });
    await store.selectList(999);
    let snapshot = store.getSnapshot();
    expect(snapshot.activeListId).toBeNull();
    expect(snapshot.title).toBe("");
    expect(snapshot.loadError).toBe("Liste nicht gefunden.");
    expect(urlChanges).toEqual([{ href: "/lists?new=1", mode: "replace" }]);
    await flushAsync();
    snapshot = store.getSnapshot();
    expect(snapshot.sidebar.entries.map((entry) => entry.id)).toEqual([1]);
    expect(snapshot.sidebar.loading).toBe(false);
  });

  it("keeps the editor on transient load errors and retries via retryLoad", async () => {
    const first = makeState({ id: 1, title: "Eins" });
    const second = makeState({ id: 2, title: "Zwei" });
    const harness = createHarness([first, second]);
    const { store } = createStore(initialFor(first, [first, second]), { api: harness.api });
    harness.mocks.getList.mockResolvedValueOnce({ status: "error", network: false });
    await store.selectList(2);
    let snapshot = store.getSnapshot();
    expect(snapshot.loadingList).toBe(false);
    expect(snapshot.loadError).toBe("Liste konnte nicht geladen werden.");
    expect(snapshot.failedLoadId).toBe(2);
    expect(snapshot.activeListId).toBe(1);
    store.retryLoad();
    await flushAsync();
    snapshot = store.getSnapshot();
    expect(snapshot.activeListId).toBe(2);
    expect(snapshot.loadError).toBe("");
  });

  it("newList saves pending edits, restores a draft and pushes ?new=1", async () => {
    const first = makeState({ id: 1, title: "Eins", items: [makeItem({ id: "a" })] });
    const storage = new FakeStorage();
    storage.setItem(
      LISTS_DRAFT_KEY,
      JSON.stringify({ title: "Entwurf", description: "", items: [] }),
    );
    const harness = createHarness([first]);
    const urlChanges: UrlChange[] = [];
    const { store } = createStore(initialFor(first), {
      api: harness.api,
      storage,
      urlChanges,
    });
    store.setTitle("Geändert");
    await store.newList();
    expect(harness.mocks.sendKeepalivePatch).not.toHaveBeenCalled();
    expect(harness.mocks.patchList).toHaveBeenCalledWith(
      1,
      { title: "Geändert" },
      NOW,
    );
    const snapshot = store.getSnapshot();
    expect(snapshot.activeListId).toBeNull();
    expect(snapshot.title).toBe("Entwurf");
    expect(snapshot.draftRestored).toBe(true);
    expect(snapshot.saveStatus).toBe("dirty");
    expect(urlChanges).toEqual([{ href: "/lists?new=1", mode: "push" }]);
    // Calling newList again while already on the form is a no-op.
    await store.newList();
    expect(urlChanges).toHaveLength(1);
  });
});

describe("ListsStore sidebar controls", () => {
  it("keeps live active-list values after refreshing sidebar summaries", async () => {
    const first = makeState({ id: 1, title: "Alpha" });
    const second = makeState({ id: 2, title: "Beta" });
    const harness = createHarness([first, second]);
    const { store } = createStore(initialFor(first, [first, second]), { api: harness.api });
    store.setTitle("Lokal geändert");
    expect(store.getSnapshot().sidebar.entries[0]!.title).toBe("Lokal geändert");
    await store.refreshSidebar({ showLoading: false });
    const entry = store.getSnapshot().sidebar.entries.find((item) => item.id === 1);
    expect(entry?.title).toBe("Lokal geändert");
  });

  it("updates filter, sort, size and pagination through the API and URL", async () => {
    const first = makeState({ id: 1, title: "Alpha" });
    const second = makeState({ id: 2, title: "Beta" });
    const harness = createHarness([first, second]);
    const urlChanges: UrlChange[] = [];
    const { store } = createStore(initialFor(first, [first, second]), {
      api: harness.api,
      urlChanges,
    });
    store.setSidebarFilter("  a  ");
    let snapshot = store.getSnapshot();
    expect(snapshot.sidebar.filter).toBe("a");
    expect(snapshot.sidebar.offset).toBe(0);
    expect(snapshot.sidebar.loading).toBe(true);
    expect(harness.mocks.getSummaries).toHaveBeenCalledTimes(1);
    expect(harness.mocks.getSummaries.mock.calls[0]![0]).toEqual({
      offset: 0,
      limit: 15,
      filter: "a",
      sort: "recent",
    });
    expect(urlChanges.at(-1)).toEqual({
      href: "/lists?load=1&filter=a",
      mode: "replace",
    });
    await flushAsync();
    expect(store.getSnapshot().sidebar.loading).toBe(false);

    store.setSidebarSort("name");
    expect(harness.mocks.getSummaries.mock.calls[1]![0]).toMatchObject({
      filter: "a",
      sort: "name",
    });
    expect(urlChanges.at(-1)).toEqual({
      href: "/lists?load=1&filter=a&sort=name",
      mode: "replace",
    });

    store.setSidebarSize("all");
    expect(harness.mocks.getSummaries.mock.calls[2]![0]).toMatchObject({
      limit: 100,
      sort: "name",
    });
    expect(urlChanges.at(-1)).toEqual({
      href: "/lists?load=1&filter=a&sort=name&size=all",
      mode: "replace",
    });

    store.loadSidebarPage(100);
    expect(harness.mocks.getSummaries.mock.calls[3]![0]).toMatchObject({
      offset: 100,
      limit: 100,
    });
    expect(urlChanges.at(-1)).toEqual({
      href: "/lists?load=1&filter=a&sort=name&offset=100&size=all",
      mode: "push",
    });

    store.clearSidebarFilter();
    expect(urlChanges.at(-1)).toEqual({
      href: "/lists?load=1&sort=name&size=all",
      mode: "replace",
    });
    await flushAsync();
    snapshot = store.getSnapshot();
    expect(snapshot.sidebar.filter).toBe("");
    expect(snapshot.sidebar.loading).toBe(false);
  });

  it("ignores stale sidebar responses and steps back from an empty page", async () => {
    const first = makeState({ id: 1, title: "Alpha" });
    const second = makeState({ id: 2, title: "Beta" });
    const harness = createHarness([first, second]);
    const urlChanges: UrlChange[] = [];
    const { store } = createStore(initialFor(first, [first, second]), {
      api: harness.api,
      urlChanges,
    });
    const resolvers: Array<(value: SummariesOutcome) => void> = [];
    harness.mocks.getSummaries.mockImplementation(
      () =>
        new Promise<SummariesOutcome>((resolve) => {
          resolvers.push(resolve);
        }),
    );
    store.setSidebarFilter("first");
    store.setSidebarFilter("second");
    expect(resolvers).toHaveLength(2);
    resolvers[0]!({
      status: "ok",
      data: [makeSummary(first)],
      hasMore: false,
      offset: 0,
      total: 1,
    });
    resolvers[1]!({
      status: "ok",
      data: [makeSummary(second)],
      hasMore: false,
      offset: 0,
      total: 1,
    });
    await flushAsync();
    let snapshot = store.getSnapshot();
    expect(snapshot.sidebar.filter).toBe("second");
    expect(snapshot.sidebar.entries.map((entry) => entry.id)).toEqual([2]);

    // An empty page beyond the last row steps back to the last valid page.
    const freshUrls: UrlChange[] = [];
    const { store: freshStore } = createStore(initialFor(first, [first, second]), {
      api: harness.api,
      urlChanges: freshUrls,
    });
    harness.mocks.getSummaries.mockResolvedValueOnce({
      status: "ok",
      data: [],
      hasMore: false,
      offset: 30,
      total: 2,
    });
    harness.mocks.getSummaries.mockResolvedValueOnce({
      status: "ok",
      data: [makeSummary(first), makeSummary(second)],
      hasMore: false,
      offset: 0,
      total: 2,
    });
    freshStore.loadSidebarPage(30);
    await vi.advanceTimersByTimeAsync(0);
    snapshot = freshStore.getSnapshot();
    expect(snapshot.sidebar.offset).toBe(0);
    expect(snapshot.sidebar.entries).toHaveLength(2);
    expect(freshUrls).toContainEqual({ href: "/lists?load=1", mode: "replace" });
  });
});

describe("ListsStore delete, undo notice and restore", () => {
  it("deleting the active list resets to a clean new editor and shows an undo notice", async () => {
    const first = makeState({ id: 1, title: "Eins", items: [makeItem({ id: "a" })] });
    const second = makeState({ id: 2, title: "Zwei" });
    const harness = createHarness([first, second]);
    const urlChanges: UrlChange[] = [];
    const { store } = createStore(initialFor(first, [first, second]), {
      api: harness.api,
      urlChanges,
    });
    expect(await store.deleteList(1)).toBe(true);
    let snapshot = store.getSnapshot();
    expect(snapshot.activeListId).toBeNull();
    expect(snapshot.title).toBe("");
    expect(snapshot.items).toEqual([]);
    expect(snapshot.saveStatus).toBe("saved");
    expect(snapshot.pendingUndo).toEqual({ id: 1, title: "Eins", description: "" });
    expect(snapshot.sidebar.entries.map((entry) => entry.id)).toEqual([2]);
    expect(snapshot.sidebar.total).toBe(1);
    expect(urlChanges.at(-1)).toEqual({
      href: "/lists?new=1&undo=1",
      mode: "replace",
    });
    await flushAsync();
    snapshot = store.getSnapshot();
    expect(snapshot.sidebar.loading).toBe(false);
    expect(snapshot.sidebar.entries.map((entry) => entry.id)).toEqual([2]);
    expect(snapshot.sidebar.total).toBe(1);
  });

  it("deleting a non-active list keeps the editor and adds undo to the URL", async () => {
    const first = makeState({ id: 1, title: "Eins" });
    const second = makeState({ id: 2, title: "Zwei" });
    const harness = createHarness([first, second]);
    const urlChanges: UrlChange[] = [];
    const { store } = createStore(initialFor(first, [first, second]), {
      api: harness.api,
      urlChanges,
    });
    expect(await store.deleteList(2)).toBe(true);
    const snapshot = store.getSnapshot();
    expect(snapshot.activeListId).toBe(1);
    expect(snapshot.title).toBe("Eins");
    expect(snapshot.pendingUndo?.id).toBe(2);
    expect(urlChanges.at(-1)).toEqual({
      href: "/lists?load=1&undo=2",
      mode: "replace",
    });
    await flushAsync();
    expect(store.getSnapshot().sidebar.entries.map((entry) => entry.id)).toEqual([1]);
  });

  it("pauses the undo countdown while hovered/focused and expires it afterwards", async () => {
    const first = makeState({ id: 1, title: "Eins" });
    const harness = createHarness([first]);
    const urlChanges: UrlChange[] = [];
    const { store } = createStore(initialFor(first), { api: harness.api, urlChanges });
    await store.deleteList(1);
    await flushAsync();
    store.pauseUndo();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(store.getSnapshot().pendingUndo).not.toBeNull();
    store.resumeUndo();
    expect(store.getSnapshot().undoKey).toBeGreaterThan(0);
    await vi.advanceTimersByTimeAsync(4999);
    expect(store.getSnapshot().pendingUndo).not.toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(store.getSnapshot().pendingUndo).toBeNull();
    expect(urlChanges.at(-1)).toEqual({ href: "/lists?new=1", mode: "replace" });
  });

  it("restores a deleted list, clears the notice, refocuses the row and refreshes", async () => {
    const first = makeState({ id: 1, title: "Eins" });
    const second = makeState({ id: 2, title: "Zwei" });
    const harness = createHarness([first, second]);
    const urlChanges: UrlChange[] = [];
    const { store } = createStore(initialFor(first, [first, second]), {
      api: harness.api,
      urlChanges,
    });
    await store.deleteList(1);
    await flushAsync();
    expect(await store.restoreList(1)).toBe(true);
    let snapshot = store.getSnapshot();
    expect(snapshot.pendingUndo).toBeNull();
    expect(snapshot.restoringUndo).toBe(false);
    expect(snapshot.focusListId).toBe(1);
    expect(snapshot.announcement).toBe("Liste wiederhergestellt");
    expect(urlChanges.at(-1)).toEqual({ href: "/lists?new=1", mode: "replace" });
    await flushAsync();
    snapshot = store.getSnapshot();
    expect(snapshot.sidebar.entries.map((entry) => entry.id).toSorted()).toEqual([1, 2]);
    expect(snapshot.sidebar.total).toBe(2);
    store.clearFocusRequest();
    expect(store.getSnapshot().focusListId).toBeNull();
  });
});

describe("ListsStore inline rename", () => {
  it("renames via PATCH with If-Match and updates sidebar plus active editor", async () => {
    const state = makeState({ id: 1, title: "Eins" });
    const harness = createHarness([state]);
    const { store } = createStore(initialFor(state), { api: harness.api });
    store.startRename(1);
    expect(store.getSnapshot().renameListId).toBe(1);
    expect(store.getSnapshot().renameValue).toBe("Eins");
    store.setRenameValue("  Neuer Name  ");
    await store.commitRename();
    expect(harness.mocks.patchList).toHaveBeenCalledWith(1, { title: "Neuer Name" }, NOW);
    const snapshot = store.getSnapshot();
    expect(snapshot.renameListId).toBeNull();
    expect(snapshot.title).toBe("Neuer Name");
    expect(snapshot.cleanTitle).toBe("Neuer Name");
    expect(snapshot.loadedUpdatedAt).toBe(NOW + 1);
    expect(snapshot.saveStatus).toBe("saved");
    expect(snapshot.sidebar.entries[0]!.title).toBe("Neuer Name");
    expect(isListsDirty(snapshot)).toBe(false);

    store.startRename(1);
    store.setRenameValue("Neuer Name");
    await store.commitRename();
    expect(harness.mocks.patchList).toHaveBeenCalledTimes(1);
    store.startRename(1);
    store.setRenameValue("   ");
    await store.commitRename();
    expect(harness.mocks.patchList).toHaveBeenCalledTimes(1);
    expect(store.getSnapshot().renameListId).toBeNull();
  });

  it("reports rename conflicts and adopts the server row", async () => {
    const state = makeState({ id: 1, title: "Eins" });
    const harness = createHarness([state]);
    const { store } = createStore(initialFor(state), { api: harness.api });
    harness.mocks.patchList.mockResolvedValueOnce({
      status: "conflict",
      state: { ...state, title: "Server", updated_at: NOW + 9 },
    });
    store.startRename(1);
    store.setRenameValue("X");
    await store.commitRename();
    const snapshot = store.getSnapshot();
    expect(snapshot.sidebar.error).toContain("geändert");
    expect(snapshot.sidebar.entries[0]!.title).toBe("Server");
    expect(snapshot.sidebar.entries[0]!.updated_at).toBe(NOW + 9);
  });
});

describe("ListsStore keepalive, history and adoption", () => {
  it("flushKeepalive sends only changed fields, honors If-Match and dedupes", () => {
    const state = makeState({ id: 1, title: "Eins", items: [makeItem({ id: "a" })] });
    const harness = createHarness([state]);
    const { store } = createStore(initialFor(state), { api: harness.api });
    store.setTitle("Neu");
    store.setNewItemLabel("Punkt");
    store.addItem();
    store.flushKeepalive();
    expect(harness.mocks.sendKeepalivePatch).toHaveBeenCalledTimes(1);
    const [id, partial, ifMatch] = harness.mocks.sendKeepalivePatch.mock.calls[0]!;
    expect(id).toBe(1);
    expect(partial.title).toBe("Neu");
    expect(partial.items).toHaveLength(2);
    expect(partial.description).toBeUndefined();
    expect(ifMatch).toBe(NOW);
    store.flushKeepalive();
    expect(harness.mocks.sendKeepalivePatch).toHaveBeenCalledTimes(1);
    store.setTitle("Neu2");
    store.flushKeepalive();
    expect(harness.mocks.sendKeepalivePatch).toHaveBeenCalledTimes(2);
    expect(harness.mocks.sendKeepalivePatch.mock.calls[1]![1].title).toBe("Neu2");
  });

  it("reconciles its own keepalive PATCH without showing a conflict", async () => {
    const state = makeState({ id: 1, title: "Eins", items: [makeItem({ id: "a" })] });
    const harness = createHarness([state]);
    const { store } = createStore(initialFor(state), { api: harness.api });
    harness.mocks.sendKeepalivePatch.mockImplementation(
      (id: number, partial: ListPatchInput) => {
        const current = harness.records.get(id)!;
        const updated: ListState = {
          ...current,
          ...(partial.title !== undefined ? { title: partial.title.trim() } : {}),
          ...(partial.description !== undefined
            ? { description: partial.description.trim() }
            : {}),
          ...(partial.items !== undefined ? { items: normalizeListItems(partial.items) } : {}),
          updated_at: current.updated_at + 1,
        };
        harness.records.set(id, updated);
      },
    );
    store.setTitle("Neu");
    store.flushKeepalive();
    expect(harness.mocks.sendKeepalivePatch).toHaveBeenCalledTimes(1);

    // Local content equals what the keepalive saved: adopt the new baseline.
    expect(await store.saveNow()).toBe(true);
    let snapshot = store.getSnapshot();
    expect(snapshot.conflict).toBeNull();
    expect(snapshot.saveStatus).toBe("saved");
    expect(snapshot.title).toBe("Neu");
    expect(snapshot.loadedUpdatedAt).toBe(NOW + 1);

    // A later edit after a keepalive rebases onto the new ETag and retries.
    store.setTitle("Neu2");
    store.flushKeepalive();
    store.setTitle("Neu3");
    expect(await store.saveNow()).toBe(true);
    snapshot = store.getSnapshot();
    expect(snapshot.conflict).toBeNull();
    expect(snapshot.saveStatus).toBe("saved");
    expect(snapshot.title).toBe("Neu3");
    expect(snapshot.loadedUpdatedAt).toBe(NOW + 3);
  });

  it("skips keepalive while a normal save is in flight", async () => {
    const state = makeState({ id: 1, title: "Eins" });
    const harness = createHarness([state]);
    const { store } = createStore(initialFor(state), { api: harness.api });
    let resolvePatch!: (outcome: PatchOutcome) => void;
    harness.mocks.patchList.mockImplementationOnce(
      () => new Promise<PatchOutcome>((resolve) => { resolvePatch = resolve; }),
    );
    store.setTitle("A");
    const saving = store.saveNow();
    store.setTitle("B");
    store.flushKeepalive();
    expect(harness.mocks.sendKeepalivePatch).not.toHaveBeenCalled();
    resolvePatch({
      status: "ok",
      state: { ...state, title: "A", updated_at: NOW + 1 },
    });
    expect(await saving).toBe(true);
  });

  it("does not adopt a server payload when flushing dirty edits fails", async () => {
    const first = makeState({ id: 1, title: "Eins" });
    const second = makeState({ id: 2, title: "Zwei" });
    const harness = createHarness([first, second]);
    const { store } = createStore(initialFor(first, [first]), { api: harness.api });
    store.setTitle("Lokal");
    harness.mocks.patchList.mockResolvedValueOnce({ status: "error", network: true });
    await store.adoptServerState(initialFor(second, [second]));
    expect(store.getSnapshot().activeListId).toBe(1);
    expect(store.getSnapshot().title).toBe("Lokal");
    expect(isListsDirty(store.getSnapshot())).toBe(true);
  });

  it("does not send keepalive for clean, new, or conflicted editors", async () => {
    const state = makeState({ id: 1, title: "Eins" });
    const harness = createHarness([state]);
    const { store } = createStore(initialFor(state), { api: harness.api });
    store.flushKeepalive();
    expect(harness.mocks.sendKeepalivePatch).not.toHaveBeenCalled();

    harness.mocks.patchList.mockResolvedValueOnce({
      status: "conflict",
      state: { ...state, title: "Server", updated_at: NOW + 5 },
    });
    store.setTitle("Lokal");
    await vi.advanceTimersByTimeAsync(1500);
    expect(store.getSnapshot().conflict).not.toBeNull();
    store.flushKeepalive();
    expect(harness.mocks.sendKeepalivePatch).not.toHaveBeenCalled();

    await store.newList();
    store.setTitle("Entwurf");
    store.flushKeepalive();
    expect(harness.mocks.sendKeepalivePatch).not.toHaveBeenCalled();
  });

  it("syncs the editor from browser history via handlePopState", async () => {
    const first = makeState({ id: 1, title: "Eins", items: [makeItem({ id: "a" })] });
    const second = makeState({ id: 2, title: "Zwei", items: [makeItem({ id: "b" })] });
    const harness = createHarness([first, second]);
    const { store } = createStore(initialFor(first, [first, second]), {
      api: harness.api,
    });
    vi.stubGlobal("window", { location: { search: "?load=2" } });
    await store.handlePopState();
    let snapshot = store.getSnapshot();
    expect(snapshot.activeListId).toBe(2);
    expect(snapshot.title).toBe("Zwei");
    expect(snapshot.items[0]!.id).toBe("b");
    expect(isListsDirty(snapshot)).toBe(false);

    // Returning to the same list keeps unsaved local edits.
    store.setTitle("Lokal");
    vi.stubGlobal("window", { location: { search: "?load=2" } });
    await store.handlePopState();
    snapshot = store.getSnapshot();
    expect(snapshot.title).toBe("Lokal");
    expect(isListsDirty(snapshot)).toBe(true);

    // History back to ?new=1 opens the new-list form and clears the undo notice.
    await store.deleteList(2);
    await flushAsync();
    vi.stubGlobal("window", { location: { search: "?new=1" } });
    await store.handlePopState();
    snapshot = store.getSnapshot();
    expect(snapshot.activeListId).toBeNull();
    expect(snapshot.pendingUndo).toBeNull();
  });

  it("adopts a new server payload only when the reference changes", async () => {
    const first = makeState({ id: 1, title: "Eins" });
    const second = makeState({ id: 2, title: "Zwei" });
    const initial = initialFor(first, [first]);
    const harness = createHarness([first, second]);
    const { store } = createStore(initial, { api: harness.api });
    let calls = 0;
    store.subscribe(() => {
      calls++;
    });
    await store.adoptServerState(initialFor(first, [first]));
    // A fresh object with the same data still adopts (server sent a new payload).
    expect(calls).toBe(1);
    const next = makeInitial({
      sidebar: makeSidebar({ entries: [makeSummary(second)], total: 1 }),
      activeList: second,
      serverNow: NOW + 500,
    });
    await store.adoptServerState(next);
    const snapshot = store.getSnapshot();
    expect(snapshot.activeListId).toBe(2);
    expect(snapshot.title).toBe("Zwei");
    expect(snapshot.clock).toBe(NOW + 500);
    expect(snapshot.sidebar.entries.map((entry) => entry.id)).toEqual([2]);
    expect(calls).toBe(2);
  });
});

describe("ListsStore nested list snapshots", () => {
  function nestedState(): ListState {
    const nested: ListItem = {
      id: "n1",
      label: "Einkaufen",
      kind: "list",
      updatedAt: 1,
      items: [
        {
          id: "c1",
          label: "Milch",
          done: true,
          priority: "high",
          due: "2026-01-01",
          tags: ["Haushalt"],
        },
        {
          id: "n2",
          label: "Tief",
          kind: "list",
          items: [{ id: "d1", label: "Kaffee" }],
        },
        { id: "c2", label: "Brot" },
      ],
    };
    return makeState({ id: 1, items: [makeItem({ id: "a" }), nested] });
  }

  it("toggles, adds, edits, moves and deletes nested items with undo and fast saves", async () => {
    const state = nestedState();
    const harness = createHarness([state]);
    const { store } = createStore(initialFor(state), { api: harness.api });

    store.toggleNestedItem("c1");
    expect(store.getSnapshot().items[1]!.items![0]!.done).toBe(false);
    await vi.advanceTimersByTimeAsync(300);
    expect(harness.mocks.patchList).toHaveBeenCalledTimes(1);
    expect(harness.mocks.patchList.mock.calls[0]![1].items![1]!.items![0]!.done).toBe(false);

    store.toggleNestedItem("missing");
    expect(harness.mocks.patchList).toHaveBeenCalledTimes(1);

    expect(store.addNestedItem("n1", "  Käse ")).toBe(true);
    expect(store.getSnapshot().items[1]!.items!.at(-1)!.label).toBe("Käse");
    expect(store.addNestedItem("n2", "Tee")).toBe(true);
    expect(store.getSnapshot().items[1]!.items![1]!.items!.at(-1)!.label).toBe("Tee");
    expect(store.addNestedItem("n1", "   ")).toBe(false);
    expect(store.addNestedItem("missing", "X")).toBe(false);

    store.startNestedEdit("c1");
    expect(store.getSnapshot().editingNestedId).toBe("c1");
    expect(store.getSnapshot().nestedEditText).toBe("Milch");
    store.setNestedEditText("Hafermilch");
    store.saveNestedEdit();
    expect(store.getSnapshot().editingNestedId).toBeNull();
    expect(store.getSnapshot().items[1]!.items![0]!.label).toBe("Hafermilch");

    store.startNestedEdit("c1");
    store.setNestedEditText("Weg");
    store.cancelNestedEdit();
    expect(store.getSnapshot().items[1]!.items![0]!.label).toBe("Hafermilch");

    store.moveNestedItem("c1", 1);
    const ids = store.getSnapshot().items[1]!.items!.map((item) => item.id);
    expect(ids.slice(0, 2)).toEqual(["n2", "c1"]);
    expect(store.getSnapshot().announcement).toBe("In Unterliste nach unten verschoben");

    store.deleteNestedItem("c1");
    let snapshot = store.getSnapshot();
    expect(snapshot.items[1]!.items!.some((item) => item.id === "c1")).toBe(false);
    expect(snapshot.undoItem?.kind).toBe("delete");
    expect(snapshot.undoItem?.items).toHaveLength(2);
    expect(snapshot.announcement).toBe("Element aus Unterliste gelöscht");
    await vi.advanceTimersByTimeAsync(300);
    const saves = harness.mocks.patchList.mock.calls.length;
    expect(saves).toBeGreaterThanOrEqual(2);

    store.undoItemChange();
    snapshot = store.getSnapshot();
    expect(snapshot.items[1]!.items!.some((item) => item.id === "c1")).toBe(true);
    expect(snapshot.undoItem).toBeNull();
  });

  it("enforces the nesting depth cap and keeps top-level and nested editors exclusive", () => {
    const deep: ListItem = {
      id: "n0",
      label: "0",
      kind: "list",
      items: [
        {
          id: "n1",
          label: "1",
          kind: "list",
          items: [
            {
              id: "n2",
              label: "2",
              kind: "list",
              items: [
                {
                  id: "n3",
                  label: "3",
                  kind: "list",
                  items: [
                    {
                      id: "n4",
                      label: "4",
                      kind: "list",
                      items: [
                        {
                          id: "n5",
                          label: "5",
                          kind: "list",
                          items: [{ id: "leaf", label: "Leaf" }],
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    };
    const state = makeState({
      id: 1,
      items: [makeItem({ id: "a" }), deep],
    });
    const harness = createHarness([state]);
    const { store } = createStore(initialFor(state), { api: harness.api });

    store.startEdit("a");
    store.startNestedEdit("leaf");
    expect(store.getSnapshot().editDraft).toBeNull();
    expect(store.getSnapshot().editingNestedId).toBe("leaf");
    store.startEdit("a");
    expect(store.getSnapshot().editingNestedId).toBeNull();
    expect(store.getSnapshot().editDraft?.id).toBe("a");

    expect(store.addNestedItem("n4", "Erlaubt")).toBe(true);
    expect(store.addNestedItem("n5", "Zu tief")).toBe(false);
    expect(
      store.getSnapshot().items[1]!.items![0]!.items![0]!.items![0]!.items![0]!.items,
    ).toHaveLength(2);

    store.startNestedEdit("leaf");
    store.deleteItem("n0");
    expect(store.getSnapshot().editingNestedId).toBeNull();
    expect(store.getSnapshot().items.map((item) => item.id)).toEqual(["a"]);
  });
});

describe("ListsStore target picker and insert list", () => {
  function pickerFixture() {
    const host = makeState({ id: 1, title: "Host", items: [makeItem({ id: "a" })] });
    const other = makeState({
      id: 2,
      title: "Einkaufen",
      items: [makeItem({ id: "x", done: true }), makeItem({ id: "y" })],
    });
    const harness = createHarness([host, other]);
    const { store } = createStore(initialFor(host, [host, other]), { api: harness.api });
    return { host, other, harness, store };
  }

  it("debounces target search, excludes the active list, aborts stale requests and clears on close", async () => {
    const { harness, store } = pickerFixture();
    store.openInsertPicker();
    let snapshot = store.getSnapshot();
    expect(snapshot.picker).toEqual({ purpose: "insert", itemIds: [] });
    expect(snapshot.pickerLoading).toBe(true);
    expect(harness.mocks.searchTargets).toHaveBeenCalledTimes(1);
    expect(harness.mocks.searchTargets.mock.calls[0]![0]).toBe("");
    await flushAsync();
    snapshot = store.getSnapshot();
    expect(snapshot.pickerLoading).toBe(false);
    expect(snapshot.pickerResults.map((target) => target.id)).toEqual([2]);

    store.setPickerQuery("e");
    expect(harness.mocks.searchTargets).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(249);
    expect(harness.mocks.searchTargets).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(harness.mocks.searchTargets).toHaveBeenCalledTimes(2);
    expect(harness.mocks.searchTargets.mock.calls[1]![0]).toBe("e");
    await flushAsync();

    let resolveFirst!: (value: SearchTargetsOutcome) => void;
    const first = new Promise<SearchTargetsOutcome>((resolve) => {
      resolveFirst = resolve;
    });
    harness.mocks.searchTargets.mockImplementationOnce(() => first);
    store.setPickerQuery("e");
    await vi.advanceTimersByTimeAsync(250);
    const firstSignal = harness.mocks.searchTargets.mock.calls.at(-1)![1];
    expect(firstSignal?.aborted).toBe(false);
    store.setPickerQuery("ei");
    await vi.advanceTimersByTimeAsync(250);
    expect(firstSignal?.aborted).toBe(true);
    await flushAsync();
    expect(store.getSnapshot().pickerResults.map((target) => target.id)).toEqual([2]);
    resolveFirst({
      status: "ok",
      targets: [
        { id: 99, title: "Stale", description: "", count: 1, doneCount: 0, updated_at: 1 },
      ],
      hasMore: false,
    });
    await flushAsync();
    expect(store.getSnapshot().pickerResults.map((target) => target.id)).toEqual([2]);

    const callsBeforeClose = harness.mocks.searchTargets.mock.calls.length;
    store.closeTargetPicker();
    expect(store.getSnapshot().picker).toBeNull();
    expect(store.getSnapshot().pickerResults).toEqual([]);
    await vi.advanceTimersByTimeAsync(500);
    expect(harness.mocks.searchTargets.mock.calls.length).toBe(callsBeforeClose);
  });

  it("surfaces picker errors and retries", async () => {
    const { harness, store } = pickerFixture();
    harness.mocks.searchTargets.mockResolvedValueOnce({ status: "error", network: true });
    store.openInsertPicker();
    await flushAsync();
    expect(store.getSnapshot().pickerError).toBe(
      "Listen konnten nicht geladen werden (Netzwerkfehler).",
    );
    harness.mocks.searchTargets.mockResolvedValueOnce({ status: "ok", targets: [], hasMore: false });
    store.retryTargetSearch();
    await flushAsync();
    expect(store.getSnapshot().pickerError).toBe("");
    expect(store.getSnapshot().pickerResults).toEqual([]);
    store.closeTargetPicker();
  });

  it("flushes pending edits before inserting a list and adopts the server result", async () => {
    const { harness, store } = pickerFixture();
    store.setTitle("Host neu");
    const ok = await store.insertListToTarget({
      id: 2,
      title: "Einkaufen",
      description: "",
      count: 2,
      doneCount: 1,
      updated_at: NOW,
    });
    expect(ok).toBe(true);
    expect(harness.mocks.patchList).toHaveBeenCalledTimes(1);
    expect(harness.mocks.patchList.mock.calls[0]![1]).toEqual({ title: "Host neu" });
    expect(harness.mocks.insertList).toHaveBeenCalledTimes(1);
    expect(harness.mocks.insertList.mock.calls[0]!.slice(0, 3)).toEqual([1, 2, NOW + 1]);
    const snapshot = store.getSnapshot();
    expect(snapshot.title).toBe("Host neu");
    expect(snapshot.saveStatus).toBe("saved");
    expect(snapshot.items).toHaveLength(2);
    expect(snapshot.items[1]!.kind).toBe("list");
    expect(snapshot.items[1]!.label).toBe("Einkaufen");
    expect(snapshot.items[1]!.items).toHaveLength(2);
    expect(snapshot.loadedUpdatedAt).toBe(NOW + 2);
    expect(snapshot.transferNotice).toContain("eingefügt");
    expect(snapshot.announcement).toContain("eingefügt");
    expect(snapshot.sidebar.entries.find((entry) => entry.id === 1)!.count).toBe(2);
    await vi.advanceTimersByTimeAsync(5000);
    expect(store.getSnapshot().transferNotice).toBe("");
  });

  it("keeps title edits typed during an insert dirty and schedules autosave", async () => {
    const { harness, store } = pickerFixture();
    let resolveInsert!: (value: InsertListOutcome) => void;
    const pending = new Promise<InsertListOutcome>((resolve) => {
      resolveInsert = resolve;
    });
    harness.mocks.insertList.mockImplementationOnce(() => pending);
    store.setTitle("Vorher");
    const operation = store.insertListToTarget({
      id: 2,
      title: "Einkaufen",
      description: "",
      count: 2,
      doneCount: 1,
      updated_at: NOW,
    });
    for (let i = 0; i < 5 && harness.mocks.insertList.mock.calls.length === 0; i++) {
      await flushAsync();
    }
    expect(harness.mocks.insertList).toHaveBeenCalledTimes(1);
    store.setTitle("Während");
    resolveInsert({
      status: "ok",
      state: {
        id: 1,
        title: "Vorher",
        description: "",
        items: [
          makeItem({ id: "a" }),
          { id: "n1", label: "Einkaufen", kind: "list", items: [] },
        ],
        updated_at: NOW + 2,
      },
    });
    expect(await operation).toBe(true);
    const snapshot = store.getSnapshot();
    expect(snapshot.title).toBe("Während");
    expect(snapshot.cleanTitle).toBe("Vorher");
    expect(snapshot.items).toHaveLength(2);
    expect(snapshot.saveStatus).toBe("dirty");
    expect(snapshot.loadedUpdatedAt).toBe(NOW + 2);
    await vi.advanceTimersByTimeAsync(1500);
    expect(harness.mocks.patchList.mock.calls.at(-1)![1]).toEqual({ title: "Während" });
  });

  it("blocks item mutations while an insert is in flight but keeps title edits", async () => {
    const { harness, store } = pickerFixture();
    let resolveInsert!: (value: InsertListOutcome) => void;
    harness.mocks.insertList.mockImplementationOnce(
      () => new Promise<InsertListOutcome>((resolve) => { resolveInsert = resolve; }),
    );
    const operation = store.insertListToTarget({
      id: 2,
      title: "Einkaufen",
      description: "",
      count: 2,
      doneCount: 1,
      updated_at: NOW,
    });
    for (let i = 0; i < 5 && harness.mocks.insertList.mock.calls.length === 0; i++) {
      await flushAsync();
    }
    const beforeIds = store.getSnapshot().items.map((item) => item.id);
    store.setNewItemLabel("Blockiert");
    store.addItem();
    store.toggleItem("a");
    store.deleteItem("a");
    expect(store.getSnapshot().items.map((item) => item.id)).toEqual(beforeIds);
    store.setTitle("Während");
    resolveInsert({
      status: "ok",
      state: {
        id: 1,
        title: "Host",
        description: "",
        items: [
          makeItem({ id: "a" }),
          { id: "n1", label: "Einkaufen", kind: "list", items: [] },
        ],
        updated_at: NOW + 1,
      },
    });
    expect(await operation).toBe(true);
    const snapshot = store.getSnapshot();
    expect(snapshot.title).toBe("Während");
    expect(snapshot.items.map((item) => item.id)).toEqual(["a", "n1"]);
  });

  it("rejects empty targets, maps insert failures and clears conflicts", async () => {
    const { host, other, harness, store } = pickerFixture();
    const target = {
      id: 2,
      title: "Einkaufen",
      description: "",
      count: 0,
      doneCount: 0,
      updated_at: NOW,
    };
    expect(await store.insertListToTarget(target)).toBe(false);
    expect(store.getSnapshot().transferError).toBe("Die Quellliste ist leer");
    expect(harness.mocks.insertList).not.toHaveBeenCalled();
    store.dismissTransferError();
    expect(store.getSnapshot().transferError).toBe("");

    const validTarget = { ...target, count: 2, doneCount: 1 };
    harness.mocks.insertList.mockResolvedValueOnce({ status: "error", network: true });
    expect(await store.insertListToTarget(validTarget)).toBe(false);
    expect(store.getSnapshot().transferError).toBe(
      "Einfügen fehlgeschlagen (Netzwerkfehler)",
    );

    harness.mocks.insertList.mockResolvedValueOnce({
      status: "conflict",
      state: { ...host, updated_at: NOW + 7 },
    });
    expect(await store.insertListToTarget(validTarget)).toBe(false);
    expect(store.getSnapshot().conflict?.updated_at).toBe(NOW + 7);
    expect(store.getSnapshot().saveStatus).toBe("error");
    expect(store.getSnapshot().transferBusy).toBe(false);
    expect(other.id).toBe(2);
  });
});

describe("ListsStore bulk selection and actions", () => {
  function bulkFixture() {
    const host = makeState({
      id: 1,
      title: "Host",
      items: [
        makeItem({ id: "a", label: "Alpha" }),
        makeItem({ id: "b", label: "Beta", done: true }),
        makeItem({ id: "c", label: "Gamma" }),
        makeItem({ id: "n1", label: "Liste", kind: "list", items: [{ id: "d1", label: "Kind" }] }),
      ],
    });
    const other = makeState({ id: 2, title: "Ziel", items: [makeItem({ id: "x" })] });
    const harness = createHarness([host, other]);
    const { store } = createStore(initialFor(host, [host, other]), { api: harness.api });
    return { host, other, harness, store };
  }

  it("selects items as view-only state and supports visible select-all", () => {
    const { store } = bulkFixture();
    store.toggleSelectItem("a");
    let snapshot = store.getSnapshot();
    expect(snapshot.selectedItemIds.has("a")).toBe(true);
    expect(snapshot.saveStatus).toBe("saved");
    expect(isListsDirty(snapshot)).toBe(false);
    expect(harnessNoop()).toBeUndefined();
    store.toggleSelectItem("missing");
    expect(store.getSnapshot().selectedItemIds.size).toBe(1);
    store.toggleSelectAllVisible();
    snapshot = store.getSnapshot();
    expect([...snapshot.selectedItemIds].toSorted()).toEqual(["a", "b", "c", "n1"]);
    expect(isListsDirty(snapshot)).toBe(false);
    store.toggleSelectAllVisible();
    expect(store.getSnapshot().selectedItemIds.size).toBe(0);
    store.toggleSelectItem("a");
    store.toggleSelectItem("b");
    store.clearSelection();
    expect(store.getSnapshot().selectedItemIds.size).toBe(0);
  });

  it("marks selected rows done/open with undo snapshots and fast saves", async () => {
    const { harness, store } = bulkFixture();
    store.toggleSelectItem("a");
    store.toggleSelectItem("b");
    store.toggleSelectItem("n1");
    store.setDoneSelected(true);
    let snapshot = store.getSnapshot();
    expect(snapshot.items.find((item) => item.id === "a")!.done).toBe(true);
    expect(snapshot.items.find((item) => item.id === "b")!.done).toBe(true);
    expect(snapshot.items.find((item) => item.id === "n1")!.done).toBeUndefined();
    expect(snapshot.undoItem?.kind).toBe("bulkDone");
    expect(snapshot.announcement).toBe("2 Elemente als erledigt markiert");
    expect(snapshot.sidebar.entries[0]!.doneCount).toBe(2);
    expect(snapshot.selectedItemIds.size).toBe(3);
    await vi.advanceTimersByTimeAsync(299);
    expect(harness.mocks.patchList).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(harness.mocks.patchList).toHaveBeenCalledTimes(1);
    store.setDoneSelected(false);
    snapshot = store.getSnapshot();
    expect(snapshot.items.find((item) => item.id === "a")!.done).toBe(false);
    expect(snapshot.items.find((item) => item.id === "b")!.done).toBe(false);
    expect(snapshot.undoItem?.kind).toBe("bulkOpen");
    expect(snapshot.announcement).toBe("2 Elemente als offen markiert");
    store.undoItemChange();
    expect(store.getSnapshot().items.find((item) => item.id === "a")!.done).toBe(true);
    expect(store.getSnapshot().items.find((item) => item.id === "n1")!.kind).toBe("list");
  });

  it("deletes selected rows and clears only done top-level rows with undo", async () => {
    const { store } = bulkFixture();
    store.toggleSelectItem("b");
    store.clearDone();
    let snapshot = store.getSnapshot();
    expect(snapshot.items.map((item) => item.id)).toEqual(["a", "c", "n1"]);
    expect(snapshot.selectedItemIds.size).toBe(0);
    expect(snapshot.undoItem?.kind).toBe("clearDone");
    expect(snapshot.announcement).toBe("Erledigte Elemente gelöscht");
    store.undoItemChange();
    expect(store.getSnapshot().items).toHaveLength(4);
    store.clearDone();
    expect(store.getSnapshot().items.map((item) => item.id)).toEqual(["a", "c", "n1"]);
    store.undoItemChange();

    store.toggleSelectItem("a");
    store.toggleSelectItem("c");
    store.deleteSelected();
    snapshot = store.getSnapshot();
    expect(snapshot.items.map((item) => item.id)).toEqual(["b", "n1"]);
    expect(snapshot.selectedItemIds.size).toBe(0);
    expect(snapshot.undoItem?.kind).toBe("deleteSelected");
    expect(snapshot.announcement).toBe("2 ausgewählte Elemente gelöscht");
    store.undoItemChange();
    expect(store.getSnapshot().items).toHaveLength(4);

    store.toggleSelectItem("b");
    store.deleteItem("b");
    expect(store.getSnapshot().selectedItemIds.has("b")).toBe(false);
  });

  it("confirms clear-all through the confirm dialog and resets selection on list switch/delete", async () => {
    const { store } = bulkFixture();
    store.toggleSelectItem("a");
    store.requestClearAll();
    let snapshot = store.getSnapshot();
    expect(snapshot.confirmDialog).toEqual({
      title: "Alle löschen bestätigen",
      message: "Alle 4 Einträge dieser Liste wirklich löschen?",
      confirmLabel: "Alle löschen",
      action: { kind: "clearAll" },
    });
    store.resolveConfirm(false);
    expect(store.getSnapshot().confirmDialog).toBeNull();
    expect(store.getSnapshot().items).toHaveLength(4);
    store.requestClearAll();
    store.resolveConfirm(true);
    snapshot = store.getSnapshot();
    expect(snapshot.items).toEqual([]);
    expect(snapshot.selectedItemIds.size).toBe(0);
    expect(snapshot.undoItem?.kind).toBe("clear");
    expect(snapshot.announcement).toBe("Alle 4 Einträge gelöscht");
    store.undoItemChange();
    expect(store.getSnapshot().items).toHaveLength(4);

    store.toggleSelectItem("a");
    await store.selectList(2);
    expect(store.getSnapshot().selectedItemIds.size).toBe(0);
    store.toggleSelectItem("x");
    await store.deleteList(2);
    await flushAsync();
    expect(store.getSnapshot().selectedItemIds.size).toBe(0);
  });
});

describe("ListsStore transfers", () => {
  function transferFixture() {
    const host = makeState({
      id: 1,
      title: "Host",
      items: [
        makeItem({ id: "a", label: "Alpha" }),
        makeItem({ id: "b", label: "Beta" }),
        makeItem({ id: "c", label: "Gamma" }),
      ],
    });
    const other = makeState({
      id: 2,
      title: "Ziel",
      items: [makeItem({ id: "x", label: "X" })],
    });
    const harness = createHarness([host, other]);
    const { store } = createStore(initialFor(host, [host, other]), { api: harness.api });
    return { host, other, harness, store };
  }

  it("copies selected items after flushing, updates the target sidebar and clears selection", async () => {
    const { harness, store } = transferFixture();
    store.setTitle("Host neu");
    store.toggleSelectItem("a");
    store.toggleSelectItem("b");
    const ok = await store.copyItemsToTarget(
      { id: 2, title: "Ziel", description: "", count: 1, doneCount: 0, updated_at: NOW },
      ["a", "b"],
    );
    expect(ok).toBe(true);
    expect(harness.mocks.patchList).toHaveBeenCalledTimes(1);
    expect(harness.mocks.copyItems).toHaveBeenCalledWith(1, 2, ["a", "b"], NOW + 1);
    const snapshot = store.getSnapshot();
    expect(snapshot.items.map((item) => item.id)).toEqual(["a", "b", "c"]);
    expect(snapshot.selectedItemIds.size).toBe(0);
    expect(snapshot.sidebar.entries.find((entry) => entry.id === 2)!.count).toBe(3);
    expect(snapshot.transferNotice).toContain("2 Elemente nach „Ziel“ kopiert");
    expect(snapshot.transferBusy).toBe(false);
    expect(snapshot.saveStatus).toBe("saved");
  });

  it("surfaces copy conflicts and failures without clearing the list", async () => {
    const { host, harness, store } = transferFixture();
    const target = {
      id: 2,
      title: "Ziel",
      description: "",
      count: 1,
      doneCount: 0,
      updated_at: NOW,
    };
    harness.mocks.copyItems.mockResolvedValueOnce({
      status: "conflict",
      state: { ...host, updated_at: NOW + 8 },
    });
    expect(await store.copyItemsToTarget(target, ["a"])).toBe(false);
    let snapshot = store.getSnapshot();
    expect(snapshot.conflict?.updated_at).toBe(NOW + 8);
    expect(snapshot.saveStatus).toBe("error");
    expect(snapshot.transferBusy).toBe(false);
    store.reloadFromServer();
    harness.mocks.copyItems.mockResolvedValueOnce({ status: "error", network: true });
    expect(await store.copyItemsToTarget(target, ["a"])).toBe(false);
    snapshot = store.getSnapshot();
    expect(snapshot.transferError).toBe("Kopieren fehlgeschlagen (Netzwerkfehler)");
    harness.mocks.copyItems.mockResolvedValueOnce({ status: "bad_request" });
    expect(await store.copyItemsToTarget(target, ["a"])).toBe(false);
    expect(store.getSnapshot().transferError).toBe("Kopieren nicht möglich");
  });

  it("moves selected items atomically and keeps both sidebar summaries in sync", async () => {
    const { harness, store } = transferFixture();
    store.setTitle("Host neu");
    store.toggleSelectItem("a");
    store.toggleSelectItem("b");
    const ok = await store.moveItemsToTarget(
      { id: 2, title: "Ziel", description: "", count: 1, doneCount: 0, updated_at: NOW },
      ["a", "b"],
    );
    expect(ok).toBe(true);
    expect(harness.mocks.patchList).toHaveBeenCalledTimes(1);
    expect(harness.mocks.moveItems).toHaveBeenCalledWith(1, 2, ["a", "b"], NOW + 1);
    const snapshot = store.getSnapshot();
    expect(snapshot.title).toBe("Host neu");
    expect(snapshot.items.map((item) => item.id)).toEqual(["c"]);
    expect(snapshot.selectedItemIds.size).toBe(0);
    expect(snapshot.saveStatus).toBe("saved");
    expect(snapshot.sidebar.entries.find((entry) => entry.id === 1)!.count).toBe(1);
    expect(snapshot.sidebar.entries.find((entry) => entry.id === 2)!.count).toBe(3);
    expect(snapshot.transferNotice).toContain("2 Elemente nach „Ziel“ verschoben");
    expect(snapshot.transferBusy).toBe(false);
  });

  it("keeps title edits typed during a move dirty and schedules autosave", async () => {
    const { harness, store } = transferFixture();
    let resolveMove!: (value: MoveItemsOutcome) => void;
    const pending = new Promise<MoveItemsOutcome>((resolve) => {
      resolveMove = resolve;
    });
    harness.mocks.moveItems.mockImplementationOnce(() => pending);
    store.setTitle("Vorher");
    const operation = store.moveItemsToTarget(
      { id: 2, title: "Ziel", description: "", count: 1, doneCount: 0, updated_at: NOW },
      ["a"],
    );
    for (let i = 0; i < 5 && harness.mocks.moveItems.mock.calls.length === 0; i++) {
      await flushAsync();
    }
    expect(harness.mocks.moveItems).toHaveBeenCalledTimes(1);
    store.setTitle("Während");
    resolveMove({
      status: "ok",
      source: {
        id: 1,
        title: "Vorher",
        description: "",
        items: [makeItem({ id: "b" }), makeItem({ id: "c" })],
        updated_at: NOW + 2,
      },
      target: {
        id: 2,
        title: "Ziel",
        description: "",
        items: [makeItem({ id: "x" }), makeItem({ id: "a" })],
        updated_at: NOW + 2,
      },
      moved: 1,
    });
    expect(await operation).toBe(true);
    const snapshot = store.getSnapshot();
    expect(snapshot.title).toBe("Während");
    expect(snapshot.cleanTitle).toBe("Vorher");
    expect(snapshot.items.map((item) => item.id)).toEqual(["b", "c"]);
    expect(snapshot.saveStatus).toBe("dirty");
    expect(snapshot.loadedUpdatedAt).toBe(NOW + 2);
    await vi.advanceTimersByTimeAsync(1500);
    expect(harness.mocks.patchList.mock.calls.at(-1)![1]).toEqual({ title: "Während" });
  });

  it("maps move conflicts, missing lists and network errors", async () => {
    const { host, harness, store } = transferFixture();
    const target = {
      id: 2,
      title: "Ziel",
      description: "",
      count: 1,
      doneCount: 0,
      updated_at: NOW,
    };
    harness.mocks.moveItems.mockResolvedValueOnce({
      status: "conflict",
      state: { ...host, updated_at: NOW + 9 },
    });
    expect(await store.moveItemsToTarget(target, ["a"])).toBe(false);
    expect(store.getSnapshot().conflict?.updated_at).toBe(NOW + 9);
    expect(store.getSnapshot().saveStatus).toBe("error");
    store.reloadFromServer();
    harness.mocks.moveItems.mockResolvedValueOnce({ status: "not_found" });
    expect(await store.moveItemsToTarget(target, ["a"])).toBe(false);
    expect(store.getSnapshot().transferError).toBe("Liste nicht gefunden");
    harness.mocks.moveItems.mockResolvedValueOnce({ status: "bad_request" });
    expect(await store.moveItemsToTarget(target, ["a"])).toBe(false);
    expect(store.getSnapshot().transferError).toBe("Verschieben nicht möglich");
    harness.mocks.moveItems.mockResolvedValueOnce({ status: "error", network: true });
    expect(await store.moveItemsToTarget(target, ["a"])).toBe(false);
    expect(store.getSnapshot().transferError).toBe(
      "Verschieben fehlgeschlagen (Netzwerkfehler)",
    );
  });

  it("moves a single item, keeping other selections and updating both lists", async () => {
    const { harness, store } = transferFixture();
    store.toggleSelectItem("a");
    store.toggleSelectItem("b");
    const ok = await store.moveItemToTarget("b", {
      id: 2,
      title: "Ziel",
      description: "",
      count: 1,
      doneCount: 0,
      updated_at: NOW,
    });
    expect(ok).toBe(true);
    expect(harness.mocks.moveItem).toHaveBeenCalledWith(1, 2, "b", NOW);
    const snapshot = store.getSnapshot();
    expect(snapshot.items.map((item) => item.id)).toEqual(["a", "c"]);
    expect([...snapshot.selectedItemIds]).toEqual(["a"]);
    expect(snapshot.sidebar.entries.find((entry) => entry.id === 2)!.count).toBe(2);
    expect(snapshot.transferNotice).toBe("Element nach „Ziel“ verschoben");
  });

  it("confirms and merges the open list into another list, then refreshes the sidebar", async () => {
    const { harness, store } = transferFixture();
    store.requestCopyOpenListInto(2);
    expect(store.getSnapshot().confirmDialog).toMatchObject({
      title: "Elemente kopieren bestätigen",
      confirmLabel: "Kopieren",
      action: { kind: "copyInto", targetId: 2, targetName: "Ziel" },
    });
    expect(store.getSnapshot().confirmDialog?.message).toBe(
      'Alle 3 Einträge von "Host" in "Ziel" kopieren?',
    );
    store.resolveConfirm(false);
    expect(harness.mocks.merge).not.toHaveBeenCalled();
    store.requestCopyOpenListInto(2);
    store.resolveConfirm(true);
    for (let i = 0; i < 6 && harness.mocks.merge.mock.calls.length === 0; i++) {
      await flushAsync();
    }
    expect(harness.mocks.merge).toHaveBeenCalledWith(1, 2, NOW);
    for (let i = 0; i < 4; i++) await flushAsync();
    const snapshot = store.getSnapshot();
    expect(snapshot.transferNotice).toBe("Alle Einträge in „Ziel“ kopiert");
    expect(snapshot.sidebar.entries.find((entry) => entry.id === 2)!.count).toBe(4);
    expect(snapshot.transferBusy).toBe(false);
    expect(snapshot.items).toHaveLength(3);
  });

  it("rejects empty sources and maps merge conflicts/failures", async () => {
    const { host, harness, store } = transferFixture();
    harness.mocks.merge.mockResolvedValueOnce({
      status: "conflict",
      state: { ...host, updated_at: NOW + 5 },
    });
    expect(await store.copyOpenListInto(2, "Ziel")).toBe(false);
    expect(store.getSnapshot().conflict?.updated_at).toBe(NOW + 5);
    expect(store.getSnapshot().saveStatus).toBe("error");
    store.reloadFromServer();
    harness.mocks.merge.mockResolvedValueOnce({ status: "bad_request" });
    expect(await store.copyOpenListInto(2, "Ziel")).toBe(false);
    expect(store.getSnapshot().transferError).toBe("Kopieren nicht möglich");

    const empty = makeState({ id: 3, title: "Leer", items: [] });
    const harness2 = createHarness([empty, host]);
    const { store: emptyStore } = createStore(initialFor(empty, [empty, host]), {
      api: harness2.api,
    });
    emptyStore.requestCopyOpenListInto(1);
    expect(emptyStore.getSnapshot().confirmDialog).toBeNull();
    expect(emptyStore.getSnapshot().transferError).toBe("Die geöffnete Liste ist leer");
  });

  it("duplicates a list, flushing active edits first, and navigates to the copy", async () => {
    const { harness, store } = transferFixture();
    store.setTitle("Host geändert");
    const ok = await store.duplicateList(1);
    expect(ok).toBe(true);
    expect(harness.mocks.patchList).toHaveBeenCalledTimes(1);
    expect(harness.mocks.copyList).toHaveBeenCalledWith(1);
    const snapshot = store.getSnapshot();
    expect(snapshot.activeListId).toBe(100);
    expect(snapshot.title).toBe("Host geändert (Kopie)");
    expect(snapshot.saveStatus).toBe("saved");
    expect(snapshot.sidebar.entries.some((entry) => entry.id === 100)).toBe(true);
    expect(snapshot.announcement).toBe("Liste dupliziert");
    expect(store.getSnapshot().transferBusy).toBe(false);
    await flushAsync();
  });

  it("does not hijack navigation when a duplicate response resolves late", async () => {
    const { harness, store } = transferFixture();
    let resolveCopy!: (outcome: CopyListOutcome) => void;
    harness.mocks.copyList.mockImplementationOnce(
      () => new Promise<CopyListOutcome>((resolve) => { resolveCopy = resolve; }),
    );
    const duplicating = store.duplicateList(2);
    await vi.waitFor(() => expect(harness.mocks.copyList).toHaveBeenCalledTimes(1));
    await store.selectList(2);
    expect(store.getSnapshot().activeListId).toBe(2);
    resolveCopy({
      status: "ok",
      state: {
        id: 100,
        title: "Ziel (Kopie)",
        description: "",
        items: [],
        updated_at: NOW + 10,
      },
    });
    expect(await duplicating).toBe(true);
    const snapshot = store.getSnapshot();
    expect(snapshot.activeListId).toBe(2);
    expect(snapshot.title).toBe("Ziel");
  });

  it("reports duplicate failures on the sidebar", async () => {
    const { harness, store } = transferFixture();
    harness.mocks.copyList.mockResolvedValueOnce({ status: "not_found" });
    expect(await store.duplicateList(2)).toBe(false);
    expect(store.getSnapshot().sidebar.error).toBe("Liste nicht gefunden.");
    harness.mocks.copyList.mockResolvedValueOnce({ status: "error", network: true });
    expect(await store.duplicateList(2)).toBe(false);
    expect(store.getSnapshot().sidebar.error).toBe(
      "Duplizieren fehlgeschlagen (Netzwerkfehler).",
    );
  });
});

function harnessNoop(): undefined {
  return undefined;
}

describe("ListsStore keyboard, drag state and help", () => {
  function keyboardFixture() {
    const host = makeState({
      id: 1,
      title: "Host",
      items: [
        makeItem({ id: "a", label: "Alpha" }),
        makeItem({ id: "b", label: "Beta" }),
        makeItem({ id: "c", label: "Gamma" }),
      ],
    });
    const other = makeState({ id: 2, title: "Ziel", items: [makeItem({ id: "x" })] });
    const harness = createHarness([host, other]);
    const { store } = createStore(initialFor(host, [host, other]), { api: harness.api });
    return { host, other, harness, store };
  }

  it("reorders items with fast saves and ignores no-op moves", async () => {
    const { harness, store } = keyboardFixture();
    expect(store.moveItem(0, 2)).toBe(true);
    expect(store.getSnapshot().items.map((item) => item.id)).toEqual(["b", "c", "a"]);
    expect(store.getSnapshot().saveStatus).toBe("dirty");
    expect(isListsDirty(store.getSnapshot())).toBe(true);
    await vi.advanceTimersByTimeAsync(299);
    expect(harness.mocks.patchList).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(harness.mocks.patchList).toHaveBeenCalledTimes(1);
    expect(harness.mocks.patchList.mock.calls[0]![1].items!.map((item) => item.id)).toEqual([
      "b",
      "c",
      "a",
    ]);
    expect(store.moveItem(0, 0)).toBe(false);
    expect(store.moveItem(-1, 2)).toBe(false);
    expect(store.moveItem(0, 9)).toBe(false);
    expect(store.getSnapshot().saveStatus).toBe("saved");
  });

  it("tracks keyboard grab, moves and drop/cancel announcements", () => {
    const { store } = keyboardFixture();
    store.setFocusedItemId("a");
    expect(store.getSnapshot().focusedItemId).toBe("a");
    store.grabItem("a");
    expect(store.getSnapshot().grabbedId).toBe("a");
    expect(store.getSnapshot().announcement).toBe("Element aufgenommen, Position 1 von 3");
    expect(store.moveItem(0, 1)).toBe(true);
    store.announce("Position 2 von 3");
    expect(store.getSnapshot().announcement).toBe("Position 2 von 3");
    store.dropGrabbed();
    let snapshot = store.getSnapshot();
    expect(snapshot.grabbedId).toBeNull();
    expect(snapshot.announcement).toBe("Abgelegt an Position 2 von 3");
    store.grabItem("b");
    store.cancelGrab();
    snapshot = store.getSnapshot();
    expect(snapshot.grabbedId).toBeNull();
    expect(snapshot.announcement).toBe("Verschieben abgebrochen");
    store.grabItem("missing");
    expect(store.getSnapshot().grabbedId).toBeNull();
    expect(store.moveItem(0, 1)).toBe(true);
    expect(store.getSnapshot().grabbedId).toBeNull();
  });

  it("tracks item and list drag payloads exclusively and resets them on navigation", async () => {
    const { store } = keyboardFixture();
    store.startItemDrag("a");
    expect(store.getSnapshot().draggedItemId).toBe("a");
    store.startListDrag(2);
    expect(store.getSnapshot().draggedListId).toBe(2);
    expect(store.getSnapshot().draggedItemId).toBeNull();
    store.startItemDrag("b");
    expect(store.getSnapshot().draggedItemId).toBe("b");
    expect(store.getSnapshot().draggedListId).toBeNull();
    store.endItemDrag();
    expect(store.getSnapshot().draggedItemId).toBeNull();
    store.startItemDrag("c");
    store.startItemDrag("missing");
    expect(store.getSnapshot().draggedItemId).toBe("c");
    await store.selectList(2);
    expect(store.getSnapshot().draggedItemId).toBeNull();
  });

  it("opens and closes the keyboard help dialog with announcements", async () => {
    const { store } = keyboardFixture();
    store.openHelp();
    let snapshot = store.getSnapshot();
    expect(snapshot.helpOpen).toBe(true);
    expect(snapshot.announcement).toContain("Tastatur-Hilfe geöffnet");
    store.openHelp();
    expect(store.getSnapshot().announcementSeq).toBe(snapshot.announcementSeq);
    store.closeHelp();
    snapshot = store.getSnapshot();
    expect(snapshot.helpOpen).toBe(false);
    expect(snapshot.announcement).toBe("Tastatur-Hilfe geschlossen");
    store.toggleHelp();
    expect(store.getSnapshot().helpOpen).toBe(true);
    store.toggleHelp();
    expect(store.getSnapshot().helpOpen).toBe(false);
    store.openHelp();
    await store.selectList(2);
    expect(store.getSnapshot().helpOpen).toBe(false);
  });
});

describe("ListsStore list-to-list merge", () => {
  function mergeFixture() {
    const host = makeState({
      id: 1,
      title: "Host",
      items: [makeItem({ id: "a", label: "Alpha" }), makeItem({ id: "b", label: "Beta" })],
    });
    const other = makeState({ id: 2, title: "Ziel", items: [makeItem({ id: "x", label: "X" })] });
    const harness = createHarness([host, other]);
    const { store } = createStore(initialFor(host, [host, other]), { api: harness.api });
    return { host, other, harness, store };
  }

  it("confirms a sidebar list drag and merges into the active target", async () => {
    const { harness, store } = mergeFixture();
    store.requestMergeLists(2, 1);
    const confirm = store.getSnapshot().confirmDialog;
    expect(confirm).toMatchObject({
      title: "Zusammenführen bestätigen",
      confirmLabel: "Kopieren",
      action: {
        kind: "mergeLists",
        sourceId: 2,
        targetId: 1,
        sourceName: "Ziel",
        targetName: "Host",
        count: 1,
      },
    });
    expect(confirm?.message).toBe('Alle 1 Einträge von "Ziel" in "Host" kopieren?');
    store.resolveConfirm(true);
    for (let i = 0; i < 6 && harness.mocks.merge.mock.calls.length === 0; i++) {
      await flushAsync();
    }
    expect(harness.mocks.merge).toHaveBeenCalledWith(2, 1, NOW);
    for (let i = 0; i < 4; i++) await flushAsync();
    const snapshot = store.getSnapshot();
    expect(snapshot.items).toHaveLength(3);
    expect(snapshot.items.map((item) => item.label)).toEqual(["Alpha", "Beta", "X"]);
    expect(snapshot.sidebar.entries.find((entry) => entry.id === 1)!.count).toBe(3);
    expect(snapshot.transferNotice).toBe("Alle Einträge in „Host“ kopiert");
    expect(snapshot.transferBusy).toBe(false);
  });

  it("flushes the active source before merging into another sidebar list", async () => {
    const { harness, store } = mergeFixture();
    store.setTitle("Host neu");
    store.requestMergeLists(1, 2);
    expect(store.getSnapshot().confirmDialog?.action).toMatchObject({
      kind: "mergeLists",
      sourceId: 1,
      targetId: 2,
      count: 2,
    });
    store.resolveConfirm(true);
    for (let i = 0; i < 6 && harness.mocks.merge.mock.calls.length === 0; i++) {
      await flushAsync();
    }
    expect(harness.mocks.patchList).toHaveBeenCalledTimes(1);
    expect(harness.mocks.merge).toHaveBeenCalledWith(1, 2, NOW + 1);
    for (let i = 0; i < 4; i++) await flushAsync();
    const snapshot = store.getSnapshot();
    expect(snapshot.title).toBe("Host neu");
    expect(snapshot.items).toHaveLength(2);
    expect(snapshot.sidebar.entries.find((entry) => entry.id === 2)!.count).toBe(3);
    expect(snapshot.transferNotice).toBe("Alle Einträge in „Ziel“ kopiert");
  });

  it("surfaces merge conflicts on the active source or as a stale sidebar error", async () => {
    const { host, other, harness, store } = mergeFixture();
    harness.mocks.merge.mockResolvedValueOnce({
      status: "conflict",
      state: { ...host, updated_at: NOW + 7 },
    });
    expect(await store.mergeLists(1, 2)).toBe(false);
    let snapshot = store.getSnapshot();
    expect(snapshot.conflict?.updated_at).toBe(NOW + 7);
    expect(snapshot.saveStatus).toBe("error");
    expect(snapshot.transferBusy).toBe(false);
    store.reloadFromServer();

    harness.mocks.merge.mockResolvedValueOnce({
      status: "conflict",
      state: { ...other, updated_at: NOW + 9 },
    });
    expect(await store.mergeLists(2, 1)).toBe(false);
    snapshot = store.getSnapshot();
    expect(snapshot.conflict).toBeNull();
    expect(snapshot.sidebar.error).toContain("zwischenzeitlich geändert");
    expect(snapshot.sidebar.entries.find((entry) => entry.id === 2)!.updated_at).toBe(
      NOW + 9,
    );
    expect(snapshot.transferBusy).toBe(false);
  });

  it("maps merge errors and empty sources", async () => {
    const { harness, store } = mergeFixture();
    harness.mocks.merge.mockResolvedValueOnce({ status: "not_found" });
    expect(await store.mergeLists(1, 2)).toBe(false);
    expect(store.getSnapshot().transferError).toBe("Liste nicht gefunden");
    harness.mocks.merge.mockResolvedValueOnce({ status: "bad_request" });
    expect(await store.mergeLists(1, 2)).toBe(false);
    expect(store.getSnapshot().transferError).toBe("Zusammenführen nicht möglich");
    harness.mocks.merge.mockResolvedValueOnce({ status: "error", network: true });
    expect(await store.mergeLists(1, 2)).toBe(false);
    expect(store.getSnapshot().transferError).toBe(
      "Zusammenführen fehlgeschlagen (Netzwerkfehler)",
    );

    const empty = makeState({ id: 3, title: "Leer", items: [] });
    const host = makeState({ id: 1, title: "Host", items: [makeItem({ id: "a" })] });
    const harness2 = createHarness([empty, host]);
    const { store: emptyStore } = createStore(initialFor(empty, [empty, host]), {
      api: harness2.api,
    });
    harness2.mocks.merge.mockResolvedValueOnce({ status: "bad_request" });
    expect(await emptyStore.mergeLists(3, 1)).toBe(false);
    expect(emptyStore.getSnapshot().transferError).toBe("Die Quellliste ist leer");
  });
});

describe("ListsStore view-only controls", () => {
  function viewFixture() {
    const host = makeState({
      id: 1,
      title: "Host",
      items: [
        makeItem({ id: "a", label: "Alpha" }),
        makeItem({ id: "b", label: "Beta", done: true }),
        makeItem({ id: "c", label: "Gamma", due: "2020-01-01", tags: ["work"] }),
      ],
    });
    const other = makeState({ id: 2, title: "Ziel", items: [makeItem({ id: "x" })] });
    const harness = createHarness([host, other]);
    const { store } = createStore(initialFor(host, [host, other]), { api: harness.api });
    return { harness, store };
  }

  it("updates view state without dirtying or persisting the list", async () => {
    const { harness, store } = viewFixture();
    store.setViewQuery("alp");
    expect(store.getSnapshot().view.query).toBe("alp");
    expect(store.getSnapshot().saveStatus).toBe("saved");
    expect(isListsDirty(store.getSnapshot())).toBe(false);
    store.applyTagFilter("work");
    expect(store.getSnapshot().view.query).toBe("work");
    expect(store.getSnapshot().announcement).toBe("Nach Tag „work“ gefiltert");
    store.setStatusFilter("done");
    expect(store.getSnapshot().view.status).toBe("done");
    expect(store.getSnapshot().announcement).toBe("Status: Erledigt");
    store.setHideDone(true);
    store.setHideDone(false);
    expect(store.getSnapshot().announcement).toBe("Erledigte eingeblendet");
    store.setHideDone(true);
    store.setStatusFilter("done");
    expect(store.getSnapshot().view.hideDone).toBe(false);
    store.setSortMode("az");
    expect(store.getSnapshot().view.sort).toBe("az");
    expect(store.getSnapshot().announcement).toBe(
      "Ansicht: A–Z (nicht gespeichert)",
    );
    store.toggleReverse();
    expect(store.getSnapshot().view.reverse).toBe(true);
    store.setSortMode("manual");
    expect(store.getSnapshot().view.reverse).toBe(false);
    expect(store.getSnapshot().announcement).toBe("Manuelle Reihenfolge");
    store.toggleReverse();
    store.reshuffle();
    const view = store.getSnapshot().view;
    expect(view.sort).toBe("manual");
    expect(view.reverse).toBe(false);
    expect(view.shuffleOrder?.toSorted()).toEqual(["a", "b", "c"]);
    expect(store.getSnapshot().announcement).toBe(
      "Ansicht gemischt (nicht gespeichert)",
    );
    store.setStatusFilter("open");
    store.setHideDone(true);
    store.clearViewFilters();
    expect(store.getSnapshot().view).toMatchObject({
      query: "",
      status: "all",
      hideDone: false,
    });
    expect(store.getSnapshot().announcement).toBe("Filter zurückgesetzt");
    expect(isListsDirty(store.getSnapshot())).toBe(false);
    expect(harness.mocks.patchList).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(3000);
    expect(harness.mocks.patchList).not.toHaveBeenCalled();
  });

  it("selects and mutates all selected rows even when the view hides some", async () => {
    const { harness, store } = viewFixture();
    store.toggleSelectItem("a");
    store.setViewQuery("beta");
    store.toggleSelectAllVisible();
    expect([...store.getSnapshot().selectedItemIds].toSorted()).toEqual(["a", "b"]);
    store.toggleSelectAllVisible();
    expect([...store.getSnapshot().selectedItemIds]).toEqual(["a"]);
    store.toggleSelectAllVisible();
    store.setDoneSelected(true);
    const snapshot = store.getSnapshot();
    expect(snapshot.items.find((item) => item.id === "a")!.done).toBe(true);
    expect(snapshot.items.find((item) => item.id === "b")!.done).toBe(true);
    expect(snapshot.items.find((item) => item.id === "c")!.done).toBeUndefined();
    expect(snapshot.undoItem?.kind).toBe("bulkDone");
    await vi.advanceTimersByTimeAsync(300);
    expect(harness.mocks.patchList).toHaveBeenCalledTimes(1);
    store.clearViewFilters();
    store.deleteSelected();
    expect(store.getSnapshot().items.map((item) => item.id)).toEqual(["c"]);
  });

  it("locks position-based reordering while any filter or view order is active", () => {
    const { store } = viewFixture();
    expect(store.moveItem(0, 1)).toBe(true);
    store.discardChanges();
    store.setViewQuery("beta");
    expect(store.moveItem(0, 1)).toBe(false);
    store.clearViewFilters();
    store.setStatusFilter("open");
    expect(store.moveItem(0, 1)).toBe(false);
    store.setStatusFilter("all");
    store.setHideDone(true);
    expect(store.moveItem(0, 1)).toBe(false);
    store.setHideDone(false);
    store.setSortMode("az");
    expect(store.moveItem(0, 1)).toBe(false);
    store.setSortMode("manual");
    store.toggleReverse();
    expect(store.moveItem(0, 1)).toBe(false);
    store.toggleReverse();
    store.reshuffle();
    expect(store.moveItem(0, 1)).toBe(false);
    store.setSortMode("manual");
    expect(isListsDirty(store.getSnapshot())).toBe(false);
    expect(store.moveItem(0, 1)).toBe(true);
  });

  it("resets view state on list load and new list", async () => {
    const { store } = viewFixture();
    store.setViewQuery("alp");
    store.setStatusFilter("open");
    store.setHideDone(true);
    store.setSortMode("due");
    store.toggleReverse();
    await store.selectList(2);
    expect(store.getSnapshot().view).toEqual({
      query: "",
      status: "all",
      hideDone: false,
      sort: "manual",
      reverse: false,
      shuffleOrder: null,
    });
    store.setViewQuery("x");
    await store.newList();
    expect(store.getSnapshot().view.query).toBe("");
  });
});

describe("ListsStore row menu state and visible stepping", () => {
  it("tracks one open item menu and clears it on edit, view changes and list load", async () => {
    const first = makeState({
      id: 1,
      items: [makeItem({ id: "a" }), makeItem({ id: "b" })],
    });
    const second = makeState({ id: 2, items: [makeItem({ id: "x" })] });
    const harness = createHarness([first, second]);
    const { store } = createStore(initialFor(first, [first, second]), {
      api: harness.api,
    });
    expect(store.getSnapshot().openItemMenuId).toBeNull();

    store.toggleItemMenu("a");
    expect(store.getSnapshot().openItemMenuId).toBe("a");
    store.toggleItemMenu("b");
    expect(store.getSnapshot().openItemMenuId).toBe("b");
    store.toggleItemMenu("b");
    expect(store.getSnapshot().openItemMenuId).toBeNull();

    store.toggleItemMenu("a");
    store.closeItemMenu();
    expect(store.getSnapshot().openItemMenuId).toBeNull();

    store.toggleItemMenu("a");
    store.startEdit("a");
    expect(store.getSnapshot().openItemMenuId).toBeNull();
    store.cancelEdit();

    store.toggleItemMenu("a");
    store.setViewQuery("alp");
    expect(store.getSnapshot().openItemMenuId).toBeNull();
    store.clearViewFilters();

    store.toggleItemMenu("a");
    await store.selectList(2);
    expect(store.getSnapshot().openItemMenuId).toBeNull();
  });

  it("steps through the visible rows while hide-done is active and keeps hidden slots", () => {
    const host = makeState({
      id: 1,
      items: [
        makeItem({ id: "x", done: true }),
        makeItem({ id: "a" }),
        makeItem({ id: "b" }),
        makeItem({ id: "y", done: true }),
      ],
    });
    const harness = createHarness([host]);
    const { store } = createStore(initialFor(host), { api: harness.api });
    store.setHideDone(true);
    expect(store.moveItemVisible("b", 1)).toBe(false);
    expect(store.moveItemVisible("a", -1)).toBe(false);
    expect(store.moveItemVisible("b", -1)).toBe(true);
    expect(store.getSnapshot().items.map((item) => item.id)).toEqual([
      "x",
      "b",
      "a",
      "y",
    ]);
    expect(store.getSnapshot().items.find((item) => item.id === "x")!.done).toBe(true);
    expect(store.moveItemVisible("b", -1)).toBe(false);
    expect(store.moveItemVisible("b", 1)).toBe(true);
    expect(store.getSnapshot().items.map((item) => item.id)).toEqual([
      "x",
      "a",
      "b",
      "y",
    ]);
  });

  it("locks visible stepping for text/status filters and view-only orders", () => {
    const host = makeState({
      id: 1,
      items: [makeItem({ id: "a" }), makeItem({ id: "b" }), makeItem({ id: "c" })],
    });
    const harness = createHarness([host]);
    const { store } = createStore(initialFor(host), { api: harness.api });
    store.setViewQuery("a");
    expect(store.moveItemVisible("b", -1)).toBe(false);
    store.clearViewFilters();
    store.setStatusFilter("open");
    expect(store.moveItemVisible("b", -1)).toBe(false);
    store.setStatusFilter("all");
    store.setSortMode("az");
    expect(store.moveItemVisible("b", -1)).toBe(false);
    store.setSortMode("manual");
    store.toggleReverse();
    expect(store.moveItemVisible("b", -1)).toBe(false);
    store.toggleReverse();
    store.reshuffle();
    expect(store.moveItemVisible("b", -1)).toBe(false);
  });

  it("routes a single-item move picker selection through the per-item endpoint", async () => {
    const host = makeState({
      id: 1,
      title: "Host",
      items: [makeItem({ id: "a", label: "Alpha" }), makeItem({ id: "b", label: "Beta" })],
    });
    const other = makeState({ id: 2, title: "Ziel", items: [makeItem({ id: "x" })] });
    const harness = createHarness([host, other]);
    const { store } = createStore(initialFor(host, [host, other]), {
      api: harness.api,
    });
    store.openTargetPicker("move", ["a"]);
    for (let i = 0; i < 5 && store.getSnapshot().pickerLoading; i++) {
      await flushAsync();
    }
    expect(store.getSnapshot().picker?.purpose).toBe("move");
    expect(store.getSnapshot().pickerResults.map((target) => target.id)).toEqual([2]);
    store.selectTarget(store.getSnapshot().pickerResults[0]!);
    for (let i = 0; i < 6 && harness.mocks.moveItem.mock.calls.length === 0; i++) {
      await flushAsync();
    }
    for (let i = 0; i < 4; i++) await flushAsync();
    expect(harness.mocks.moveItem).toHaveBeenCalledWith(1, 2, "a", NOW);
    expect(harness.mocks.moveItems).not.toHaveBeenCalled();
    const snapshot = store.getSnapshot();
    expect(snapshot.items.map((item) => item.id)).toEqual(["b"]);
    expect(snapshot.transferNotice).toContain("Element nach „Ziel“ verschoben");
    expect(snapshot.picker).toBeNull();
  });
});

describe("ListsStore slice subscriptions", () => {
  it("notifies only the affected slice and keeps unrelated snapshots stable", () => {
    const state = makeState({
      id: 1,
      title: "Eins",
      items: [makeItem({ id: "a", label: "Alpha" })],
    });
    const { store } = createStore(initialFor(state));
    const sidebarListener = vi.fn();
    const editorListener = vi.fn();
    const documentListener = vi.fn();
    const interactionListener = vi.fn();
    store.subscribeSidebar(sidebarListener);
    store.subscribeEditor(editorListener);
    store.subscribeSlice("document", documentListener);
    store.subscribeSlice("interaction", interactionListener);

    const sidebarBefore = store.getSidebarSnapshot();
    const editorBefore = store.getEditorSnapshot();
    expect(sidebarBefore.activeItemCount).toBe(1);
    expect(sidebarBefore.clockMinute).toBe(Math.floor(NOW / 60_000));

    // Typing in the new-item field changes document state, not sidebar state.
    store.setNewItemLabel("Beta");
    expect(documentListener).toHaveBeenCalledTimes(1);
    expect(editorListener).toHaveBeenCalledTimes(1);
    expect(sidebarListener).not.toHaveBeenCalled();
    expect(interactionListener).not.toHaveBeenCalled();
    expect(store.getSidebarSnapshot()).toBe(sidebarBefore);
    expect(store.getEditorSnapshot().newItemLabel).toBe("Beta");
    expect(store.getEditorSnapshot()).not.toBe(editorBefore);

    // Sidebar query changes never wake the editor subscription.
    const editorAfterTyping = store.getEditorSnapshot();
    const sidebarAfterTyping = store.getSidebarSnapshot();
    store.applySidebarQuery({ sort: "name" });
    expect(sidebarListener).toHaveBeenCalledTimes(1);
    expect(editorListener).toHaveBeenCalledTimes(1);
    expect(store.getSidebarSnapshot()).not.toBe(sidebarAfterTyping);
    expect(store.getSidebarSnapshot().sidebar.sort).toBe("name");
    expect(store.getEditorSnapshot()).toBe(editorAfterTyping);
  });

  it("updates clock-dependent slices only when the clock minute changes", () => {
    const state = makeState({ id: 1, title: "Eins" });
    const { store } = createStore(initialFor(state));
    const sidebarListener = vi.fn();
    const editorListener = vi.fn();
    store.subscribeSidebar(sidebarListener);
    store.subscribeEditor(editorListener);

    vi.setSystemTime(NOW + 30_000);
    store.tickClock();
    expect(sidebarListener).not.toHaveBeenCalled();
    expect(editorListener).not.toHaveBeenCalled();
    expect(store.getEditorSnapshot().clock).toBe(NOW);

    vi.setSystemTime(NOW + 61_000);
    store.tickClock();
    expect(sidebarListener).toHaveBeenCalledTimes(1);
    expect(editorListener).toHaveBeenCalledTimes(1);
    expect(store.getSidebarSnapshot().clockMinute).toBe(Math.floor((NOW + 61_000) / 60_000));
    expect(store.getEditorSnapshot().clock).toBe(NOW + 61_000);
  });
});
