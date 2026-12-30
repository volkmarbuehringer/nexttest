import { listsApi, type ListsApi } from "@/lib/lists-api";
import type { ListsInitialData } from "@/lib/lists-client-types";
import {
  buildEditorSnapshot,
  buildSliceSnapshots,
  LISTS_SLICE_NAMES,
  sliceChanged,
  type ListsEditorSnapshot,
  type ListsSliceName,
  type ListsSliceSnapshots,
} from "@/lib/lists-store-slices";
import {
  createInitialSnapshot,
  type ListsSnapshot,
  type ListsStoreOptions,
} from "@/lib/lists-store-types";
import {
  buildListsHref,
  LISTS_DEFAULT_PAGE_SIZE,
  type ListsUrlState,
} from "@/lib/lists-url";

/**
 * Shared state container for the lists workspace. Keeps the flat snapshot for
 * compatibility while caching per-slice snapshots so sidebar and editor
 * subscribers only wake for their own state.
 */
export class ListsStoreCore {
  readonly api: ListsApi;
  readonly #nowFn: () => number;
  readonly #onUrlChange:
    | ((href: string, mode: "push" | "replace") => void)
    | undefined;
  readonly #listeners = new Set<() => void>();
  readonly #sliceListeners: Record<ListsSliceName, Set<() => void>> = {
    document: new Set(),
    sidebar: new Set(),
    transfer: new Set(),
    interaction: new Set(),
  };
  readonly #editorListeners = new Set<() => void>();
  #state: ListsSnapshot;
  #slices: ListsSliceSnapshots;
  #editorSnapshot: ListsEditorSnapshot;
  #urlActive = true;

  constructor(initial: ListsInitialData, options: ListsStoreOptions = {}) {
    this.api = options.api ?? listsApi;
    this.#nowFn = options.now ?? Date.now;
    this.#onUrlChange = options.onUrlChange;
    this.#state = createInitialSnapshot(initial);
    this.#slices = buildSliceSnapshots(this.#state);
    this.#editorSnapshot = buildEditorSnapshot(this.#slices);
  }

  get state(): ListsSnapshot {
    return this.#state;
  }

  now(): number {
    return this.#nowFn();
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  getSnapshot(): ListsSnapshot {
    return this.#state;
  }

  subscribeSlice(name: ListsSliceName, listener: () => void): () => void {
    const listeners = this.#sliceListeners[name];
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }

  getSliceSnapshot<K extends ListsSliceName>(name: K): ListsSliceSnapshots[K] {
    return this.#slices[name];
  }

  subscribeEditor(listener: () => void): () => void {
    this.#editorListeners.add(listener);
    return () => {
      this.#editorListeners.delete(listener);
    };
  }

  getEditorSnapshot(): ListsEditorSnapshot {
    return this.#editorSnapshot;
  }

  setUrlActive(active: boolean): void {
    this.#urlActive = active;
  }

  urlState(): ListsUrlState {
    const state = this.#state;
    return {
      load: state.activeListId,
      isNew: state.activeListId === null,
      filter: state.sidebar.filter,
      sort: state.sidebar.sort,
      offset: state.sidebar.offset,
      size:
        state.sidebar.size === LISTS_DEFAULT_PAGE_SIZE ? null : state.sidebar.size,
      ids: state.sidebar.idsMode ? state.sidebar.ids : null,
      undo: state.pendingUndo?.id ?? null,
    };
  }

  syncUrl(mode: "push" | "replace", override?: ListsUrlState): void {
    if (!this.#onUrlChange || !this.#urlActive) return;
    this.#onUrlChange(buildListsHref(override ?? this.urlState()), mode);
  }

  /** Mirrors the old `#update`: merges the patch and refreshes the clock. */
  update(patch: Partial<ListsSnapshot>): void {
    this.#applyState({ ...this.#state, ...patch, clock: this.#nowFn() });
  }

  /** Replaces the state without touching its clock (adoption/rollback paths). */
  replaceState(next: ListsSnapshot): void {
    this.#applyState(next);
  }

  announce(message: string): void {
    this.update({
      announcement: message,
      announcementSeq: this.#state.announcementSeq + 1,
    });
  }

  #applyState(next: ListsSnapshot): void {
    const candidate = buildSliceSnapshots(next);
    const changed: ListsSliceName[] = [];
    let nextSlices: ListsSliceSnapshots | null = null;
    for (const name of LISTS_SLICE_NAMES) {
      if (sliceChanged(name, this.#slices[name], candidate[name])) {
        if (!nextSlices) nextSlices = { ...this.#slices };
        nextSlices[name] = candidate[name] as never;
        changed.push(name);
      }
    }
    this.#state = next;
    if (nextSlices) this.#slices = nextSlices;

    const editorChanged =
      changed.includes("document") ||
      changed.includes("interaction") ||
      changed.includes("transfer");
    if (editorChanged) {
      this.#editorSnapshot = buildEditorSnapshot(this.#slices);
    }

    for (const listener of [...this.#listeners]) listener();
    for (const name of changed) {
      for (const listener of [...this.#sliceListeners[name]]) listener();
    }
    if (editorChanged) {
      for (const listener of [...this.#editorListeners]) listener();
    }
  }
}
