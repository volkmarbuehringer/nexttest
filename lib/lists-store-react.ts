"use client";

import { useSyncExternalStore } from "react";
import type { ListsStore } from "@/lib/lists-store";
import type { ListsEditorSnapshot, ListsSidebarSlice } from "@/lib/lists-store-slices";

/** Sidebar-only subscription: editor edits and picker state do not re-render it. */
export function useListsSidebarSnapshot(store: ListsStore): ListsSidebarSlice {
  return useSyncExternalStore(
    store.subscribeSidebar,
    store.getSidebarSnapshot,
    store.getSidebarSnapshot,
  );
}

/** Editor subscription: document, interaction and transfer slices only. */
export function useListsEditorSnapshot(store: ListsStore): ListsEditorSnapshot {
  return useSyncExternalStore(
    store.subscribeEditor,
    store.getEditorSnapshot,
    store.getEditorSnapshot,
  );
}
