"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ListsEditor } from "@/components/lists/lists-editor";
import { ListsSidebar } from "@/components/lists/lists-sidebar";
import { ListsSidebarToggle } from "@/components/lists/lists-sidebar-toggle";
import type { ListsInitialData } from "@/lib/lists-client-types";
import { ListsStore } from "@/lib/lists-store";

function applyBrowserUrl(href: string, mode: "push" | "replace"): void {
  if (typeof window === "undefined") return;
  if (window.location.pathname !== "/lists") return;
  const target = new URL(href, window.location.origin);
  const next = target.pathname + target.search;
  const current = window.location.pathname + window.location.search;
  if (next === current) return;
  if (mode === "push") {
    window.history.pushState(null, "", next);
  } else {
    window.history.replaceState(null, "", next);
  }
}

export function ListsWorkspace({ initial }: { initial: ListsInitialData }) {
  const [store] = useState(
    () => new ListsStore(initial, { onUrlChange: applyBrowserUrl }),
  );
  const snapshot = useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    store.getSnapshot,
  );
  const rootRef = useRef<HTMLDivElement>(null);

  // Browser-only hydration marker (also used by e2e smoke checks).
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return undefined;
    root.setAttribute("data-lists-hydrated", "true");
    return () => {
      root.removeAttribute("data-lists-hydrated");
    };
  }, []);

  // A soft navigation to /lists (for example the navbar link) sends a fresh
  // server payload; adopt it unless it is the initial payload we booted from.
  useEffect(() => {
    void store.adoptServerState(initial);
  }, [initial, store]);

  useEffect(() => {
    store.init();
    store.activate();

    const onOnline = () => store.handleOnline();
    const onOffline = () => store.handleOffline();
    const onPageHide = () => store.flushKeepalive();
    const onVisibility = () => {
      // Visibility-only hides (switching tabs) keep responding to the regular
      // save so the local ETag/clean baseline stays in sync; keepalive remains
      // for actual unload/navigation pagehide events.
      if (document.visibilityState === "hidden") void store.flushNow();
    };

    const clockTimer = window.setInterval(() => store.tickClock(), 60_000);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("beforeunload", onPageHide);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearInterval(clockTimer);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("beforeunload", onPageHide);
      document.removeEventListener("visibilitychange", onVisibility);
      // Next keeps hidden routes mounted via <Activity>; save pending edits
      // through the normal API when /lists is hidden or unmounted, so the
      // local baseline and ETag stay in sync with what the server stored.
      void store.flushNow();
      store.deactivate();
    };
  }, [store]);

  useEffect(() => {
    const onPopState = () => {
      void store.handlePopState();
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [store]);

  // Document-level shortcuts: Ctrl/Cmd+Z reverts the last destructive item
  // action outside form fields, Escape cancels a keyboard grab, and "?" opens
  // the keyboard help dialog.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      const target = event.target as HTMLElement | null;
      const inField =
        target?.closest?.(
          "input, textarea, select, [contenteditable=''], [contenteditable='true']",
        ) ?? null;
      const current = store.getSnapshot();
      if (event.key === "Escape" && !inField && current.grabbedId !== null) {
        event.preventDefault();
        store.cancelGrab();
        return;
      }
      if (event.ctrlKey || event.metaKey) {
        if (event.altKey || event.shiftKey) return;
        if (event.key.toLowerCase() !== "z") return;
        if (inField) return;
        if (
          current.helpOpen ||
          current.picker !== null ||
          current.confirmDialog !== null
        ) {
          return;
        }
        if (current.undoItem === null) return;
        event.preventDefault();
        store.undoItemChange();
        return;
      }
      if (event.key === "?" && !event.altKey && !inField) {
        if (current.picker !== null || current.confirmDialog !== null) return;
        event.preventDefault();
        store.toggleHelp();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [store]);

  return (
    <div ref={rootRef} className="lists-shell">
      <ListsSidebar store={store} snapshot={snapshot} />
      <div className="lists-editor-column">
        <ListsSidebarToggle />
        <ListsEditor store={store} snapshot={snapshot} />
      </div>
    </div>
  );
}
