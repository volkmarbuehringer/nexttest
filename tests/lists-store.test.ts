import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  CreateOutcome,
  DeleteOutcome,
  GetListOutcome,
  ListsApi,
  ListsStateInput,
  ListsSummariesQuery,
  PatchOutcome,
  RestoreOutcome,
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

  const sendKeepalivePatch = vi.fn();

  const api: ListsApi = {
    getList,
    getSummaries,
    createList,
    patchList,
    deleteList,
    restoreList,
    sendKeepalivePatch,
  };
  const mocks = {
    getList,
    getSummaries,
    createList,
    patchList,
    deleteList,
    restoreList,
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
    expect(store.getSnapshot().editingItemId).toBe("a");
    store.setEditLabel("  A neu  ");
    store.saveEdit();
    snapshot = store.getSnapshot();
    expect(snapshot.editingItemId).toBeNull();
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
  it("flushes the outgoing list with keepalive, loads another list and pushes the URL", async () => {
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
    expect(harness.mocks.sendKeepalivePatch).toHaveBeenCalledTimes(1);
    expect(harness.mocks.sendKeepalivePatch).toHaveBeenCalledWith(
      1,
      { title: "Eins geändert" },
      NOW,
    );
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

  it("newList flushes pending edits, restores a draft and pushes ?new=1", () => {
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
    store.newList();
    expect(harness.mocks.sendKeepalivePatch).toHaveBeenCalledWith(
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
    store.newList();
    expect(urlChanges).toHaveLength(1);
  });
});

describe("ListsStore sidebar controls", () => {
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
    expect(snapshot.sidebar.entries.map((entry) => entry.id).sort()).toEqual([1, 2]);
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

    store.newList();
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

  it("adopts a new server payload only when the reference changes", () => {
    const first = makeState({ id: 1, title: "Eins" });
    const second = makeState({ id: 2, title: "Zwei" });
    const initial = initialFor(first, [first]);
    const harness = createHarness([first, second]);
    const { store } = createStore(initial, { api: harness.api });
    let calls = 0;
    store.subscribe(() => {
      calls++;
    });
    store.adoptServerState(initialFor(first, [first]));
    // A fresh object with the same data still adopts (server sent a new payload).
    expect(calls).toBe(1);
    const next = makeInitial({
      sidebar: makeSidebar({ entries: [makeSummary(second)], total: 1 }),
      activeList: second,
      serverNow: NOW + 500,
    });
    store.adoptServerState(next);
    const snapshot = store.getSnapshot();
    expect(snapshot.activeListId).toBe(2);
    expect(snapshot.title).toBe("Zwei");
    expect(snapshot.clock).toBe(NOW + 500);
    expect(snapshot.sidebar.entries.map((entry) => entry.id)).toEqual([2]);
    expect(calls).toBe(2);
  });
});
