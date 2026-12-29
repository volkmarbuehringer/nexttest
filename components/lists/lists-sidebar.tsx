"use client";

import {
  memo,
  useEffect,
  useRef,
  useState,
  type DragEvent as ReactDragEvent,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { deleteListAction } from "@/app/lists/actions";
import { ListsUndoNotice } from "@/components/lists/lists-undo-notice";
import { formatRelativeTimeDE } from "@/lib/lists-format";
import type { ListsSnapshot, ListsStore } from "@/lib/lists-store";
import {
  buildListsHref,
  LISTS_DEFAULT_PAGE_SIZE,
  normalizeListsFilter,
  type ListsSize,
  type ListsUrlState,
} from "@/lib/lists-url";
import {
  isSidebarSort,
  UNTITLED_LIST_LABEL,
  type ListSummary,
} from "@/lib/list-types";

type FormAction = (formData: FormData) => Promise<void>;

const LINK_BUTTON =
  "inline-flex size-10 items-center justify-center rounded-lg border border-border bg-background text-sm text-muted transition-colors hover:bg-surface-muted hover:text-foreground";

const CONTROL_CLASS =
  "min-h-10 min-w-0 rounded-lg border border-border bg-background px-2 text-xs text-foreground outline-none transition-colors focus:border-accent";

const SEARCH_BUTTON =
  "inline-flex size-10 shrink-0 items-center justify-center rounded-lg border border-border bg-background text-muted transition-colors hover:bg-surface-muted hover:text-foreground";

function isPlainLeftClick(event: {
  defaultPrevented: boolean;
  button: number;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}): boolean {
  return (
    !event.defaultPrevented &&
    event.button === 0 &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey
  );
}

function buildSizeOptions(current: ListsSize): number[] {
  const base = [15, 30, 50];
  if (current === "all" || base.includes(current)) return base;
  return [...base, current].sort((a, b) => a - b);
}

interface ListsSidebarRowProps {
  entry: ListSummary;
  href: string;
  active: boolean;
  renaming: boolean;
  renameValue: string;
  clockMinute: number;
  store: ListsStore;
  deleteAction: FormAction;
  returnTo: string;
  canCopyHere: boolean;
  copyHereTitle: string;
  duplicateDisabled: boolean;
  menuOpen: boolean;
  onToggleMenu: (id: number) => void;
  onMenuAction: (id: number, action: () => void) => void;
}

function SidebarActionIcon({ kind }: { kind: "rename" | "copyHere" | "copy" | "delete" }) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="size-4"
    >
      {kind === "rename" ? (
        <>
          <path d="M12 20h9" />
          <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4Z" />
        </>
      ) : kind === "copyHere" ? (
        <>
          <path d="M5 12h14" />
          <path d="m13 6 6 6-6 6" />
        </>
      ) : kind === "copy" ? (
        <>
          <rect x="9" y="9" width="11" height="11" rx="2" />
          <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
        </>
      ) : (
        <>
          <path d="M3 6h18" />
          <path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2" />
          <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
        </>
      )}
    </svg>
  );
}

const ListsSidebarRow = memo(function ListsSidebarRow({
  entry,
  href,
  active,
  renaming,
  renameValue,
  clockMinute,
  store,
  deleteAction,
  returnTo,
  canCopyHere,
  copyHereTitle,
  duplicateDisabled,
  menuOpen,
  onToggleMenu,
  onMenuAction,
}: ListsSidebarRowProps) {
  const [dragOver, setDragOver] = useState(false);
  const displayName = entry.title.trim() || entry.description.trim();
  const untitled = displayName === "";
  const label = untitled ? UNTITLED_LIST_LABEL : displayName;
  const percent =
    entry.count > 0 ? Math.round((entry.doneCount / entry.count) * 100) : 0;
  const renameLabel = 'Liste "' + label + '" umbenennen';
  const menuLabel = 'Weitere Aktionen für "' + label + '"';
  const actionLabel = 'Aktionen für "' + label + '"';
  const deleteLabel = 'Liste "' + label + '" löschen';

  function handleLinkClick(event: ReactMouseEvent<HTMLAnchorElement>) {
    if (!isPlainLeftClick(event)) return;
    event.preventDefault();
    void store.selectList(entry.id);
  }

  function handleDeleteSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onMenuAction(entry.id, () => {
      void store.deleteList(entry.id);
    });
  }

  function handleRowDragStart(event: ReactDragEvent<HTMLDivElement>) {
    if (renaming) {
      event.preventDefault();
      return;
    }
    const target = event.target as HTMLElement;
    if (
      target.closest(
        "button, input, textarea, summary, form, [data-list-menu], [data-list-menu-button]",
      )
    ) {
      event.preventDefault();
      return;
    }
    store.startListDrag(entry.id);
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = "copy";
      event.dataTransfer.setData("text/x-list-id", String(entry.id));
      event.dataTransfer.setData("text/plain", `list:${entry.id}`);
    }
  }

  function handleRowDragOver(event: ReactDragEvent<HTMLDivElement>) {
    const snap = store.getSnapshot();
    if (snap.draggedItemId !== null) {
      if (active) {
        if (event.dataTransfer) event.dataTransfer.dropEffect = "none";
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
      if (!dragOver) setDragOver(true);
      return;
    }
    if (snap.draggedListId !== null) {
      if (snap.draggedListId === entry.id) {
        if (event.dataTransfer) event.dataTransfer.dropEffect = "none";
        if (dragOver) setDragOver(false);
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
      if (!dragOver) setDragOver(true);
    }
  }

  function handleRowDragLeave(event: ReactDragEvent<HTMLDivElement>) {
    const related = event.relatedTarget as Node | null;
    if (related && event.currentTarget.contains(related)) return;
    setDragOver(false);
  }

  function handleRowDrop(event: ReactDragEvent<HTMLDivElement>) {
    const snap = store.getSnapshot();
    if (snap.draggedItemId !== null) {
      if (active) {
        store.endItemDrag();
        setDragOver(false);
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      const itemId = snap.draggedItemId;
      setDragOver(false);
      store.endItemDrag();
      void store.moveItemToTarget(itemId, {
        id: entry.id,
        title: entry.title,
        description: entry.description,
        count: entry.count,
        doneCount: entry.doneCount,
        updated_at: entry.updated_at,
      });
      return;
    }
    if (snap.draggedListId !== null) {
      if (snap.draggedListId === entry.id) {
        store.endListDrag();
        setDragOver(false);
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      const sourceId = snap.draggedListId;
      setDragOver(false);
      store.endListDrag();
      store.requestMergeLists(sourceId, entry.id);
    }
  }

  return (
    <div
      data-list-id={String(entry.id)}
      data-list-untitled={untitled ? "" : undefined}
      data-updated-at={String(entry.updated_at)}
      data-drag-over={dragOver ? "" : undefined}
      draggable={!renaming}
      onDragStart={handleRowDragStart}
      onDragOver={handleRowDragOver}
      onDragLeave={handleRowDragLeave}
      onDrop={handleRowDrop}
      onDragEnd={() => {
        setDragOver(false);
        store.endListDrag();
      }}
      className={`lists-sidebar-row rounded-lg ${dragOver ? "ring-2 ring-accent" : ""}`}
    >
      {renaming ? (
        <input
          autoFocus
          type="text"
          value={renameValue}
          onChange={(event) => store.setRenameValue(event.target.value)}
          onBlur={() => {
            void store.commitRename();
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              store.cancelRename();
            } else if (event.key === "Enter") {
              event.preventDefault();
              void store.commitRename();
            }
          }}
          maxLength={200}
          aria-label={renameLabel}
          className="min-h-11 min-w-0 flex-1 rounded-lg border border-accent bg-background px-2 py-1.5 text-sm outline-none"
        />
      ) : (
        <a
          href={href}
          onClick={handleLinkClick}
          aria-current={active ? "page" : undefined}
          title={label}
          className={
            "lists-sidebar-link flex min-h-12 min-w-0 flex-1 flex-col justify-center rounded-lg px-2 py-1 text-left text-sm transition-colors " +
            (active
              ? "bg-surface-muted font-semibold text-foreground"
              : "text-foreground hover:bg-surface-muted")
          }
        >
          <span
            data-list-name=""
            className={"truncate " + (untitled ? "italic text-muted" : "")}
          >
            {label}
          </span>
          <span data-list-updated-at="" className="text-xs leading-tight text-muted">
            {formatRelativeTimeDE(entry.updated_at, clockMinute * 60_000)}
          </span>
        </a>
      )}
      {!renaming ? (
        <>
          <span
            data-list-count=""
            title={entry.doneCount + " von " + entry.count + " erledigt"}
            aria-label={entry.doneCount + " von " + entry.count + " erledigt"}
            className="lists-list-count inline-flex h-5 min-w-5 shrink-0 items-center justify-center gap-1 rounded-full bg-surface-muted px-1.5 text-xs font-semibold text-muted tabular-nums"
          >
            <span
              aria-hidden="true"
              className="inline-block size-3.5 shrink-0 rounded-full border border-border"
              style={{
                background:
                  "conic-gradient(var(--success) " + percent + "%, var(--border) 0)",
              }}
            />
            {entry.doneCount + "/" + entry.count}
          </span>
          <button
            type="button"
            draggable={false}
            data-list-menu-button=""
            aria-expanded={menuOpen}
            aria-controls={"list-row-menu-" + entry.id}
            aria-label={menuLabel}
            title="Weitere Aktionen"
            onClick={() => onToggleMenu(entry.id)}
            className="lists-list-menu-button"
          >
            <span aria-hidden="true">⋯</span>
          </button>
          <div
            id={"list-row-menu-" + entry.id}
            data-list-menu=""
            data-list-actions-overlay={entry.id}
            data-list-menu-open={menuOpen ? "" : undefined}
            draggable={false}
            role="group"
            aria-label={actionLabel}
            className="lists-list-menu"
          >
            <button
              type="button"
              draggable={false}
              data-list-rename-btn=""
              onClick={() =>
                onMenuAction(entry.id, () => store.startRename(entry.id))
              }
              aria-label={renameLabel}
              title="Liste umbenennen"
              className="lists-list-action"
            >
              <span aria-hidden="true" className="lists-list-action-icon">
                <SidebarActionIcon kind="rename" />
              </span>
              <span className="lists-list-action-label">Umbenennen</span>
            </button>
            <button
              type="button"
              draggable={false}
              data-list-copy-here-btn=""
              disabled={!canCopyHere}
              onClick={() =>
                onMenuAction(entry.id, () =>
                  store.requestCopyOpenListInto(entry.id, label),
                )
              }
              aria-label={'Elemente der geöffneten Liste in "' + label + '" kopieren'}
              title={copyHereTitle}
              className="lists-list-action disabled:cursor-not-allowed disabled:opacity-50"
            >
              <span aria-hidden="true" className="lists-list-action-icon">
                <SidebarActionIcon kind="copyHere" />
              </span>
              <span className="lists-list-action-label">Elemente hierher kopieren</span>
            </button>
            <button
              type="button"
              draggable={false}
              data-list-copy-btn=""
              disabled={duplicateDisabled}
              onClick={() =>
                onMenuAction(entry.id, () => {
                  void store.duplicateList(entry.id);
                })
              }
              aria-label={'Liste "' + label + '" duplizieren'}
              title="Liste duplizieren"
              className="lists-list-action disabled:cursor-not-allowed disabled:opacity-50"
            >
              <span aria-hidden="true" className="lists-list-action-icon">
                <SidebarActionIcon kind="copy" />
              </span>
              <span className="lists-list-action-label">Duplizieren</span>
            </button>
            <form
              method="POST"
              action={deleteAction}
              onSubmit={handleDeleteSubmit}
              data-undo-delete=""
              draggable={false}
              className="lists-list-action-form"
            >
              <input type="hidden" name="id" value={entry.id} />
              <input type="hidden" name="returnTo" value={returnTo} />
              <button
                type="submit"
                draggable={false}
                data-list-delete-btn=""
                aria-label={deleteLabel}
                title="Liste löschen"
                className="lists-list-action lists-list-action-danger"
              >
                <span aria-hidden="true" className="lists-list-action-icon">
                  <SidebarActionIcon kind="delete" />
                </span>
                <span className="lists-list-action-label">Löschen</span>
              </button>
            </form>
          </div>
        </>
      ) : null}
    </div>
  );
});

export function ListsSidebar({
  store,
  snapshot,
}: {
  store: ListsStore;
  snapshot: ListsSnapshot;
}) {
  const sidebar = snapshot.sidebar;
  const searchInputRef = useRef<HTMLInputElement>(null);
  const debounceRef = useRef<number | null>(null);
  const navRef = useRef<HTMLElement>(null);
  const asideRef = useRef<HTMLElement>(null);
  const [openMenuId, setOpenMenuId] = useState<number | null>(null);
  const clockMinute = Math.floor(snapshot.clock / 60_000);
  const openMenuListId =
    openMenuId !== null && sidebar.entries.some((entry) => entry.id === openMenuId)
      ? openMenuId
      : null;

  // Hydration markers for browser suites that wait for delegated listeners
  // before clicking controls wired after mount.
  useEffect(() => {
    const aside = asideRef.current;
    if (!aside) return;
    aside.setAttribute("data-lists-search-ready", "true");
    aside.setAttribute("data-lists-row-actions-ready", "true");
    return () => {
      aside.removeAttribute("data-lists-search-ready");
      aside.removeAttribute("data-lists-row-actions-ready");
    };
  }, []);

  // Move focus to the first available action when a row menu opens.
  useEffect(() => {
    if (openMenuListId === null) return;
    const menu = navRef.current?.querySelector<HTMLElement>(
      `[data-list-id="${openMenuListId}"] [data-list-menu]`,
    );
    const first = menu?.querySelector<HTMLButtonElement>("button:not(:disabled)");
    first?.focus();
  }, [openMenuListId]);

  // Outside pointerdown and Escape dismiss; Escape returns focus to the kebab.
  useEffect(() => {
    if (openMenuListId === null) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (target.closest("[data-list-menu]") || target.closest("[data-list-menu-button]")) {
        return;
      }
      setOpenMenuId(null);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      const trigger = navRef.current?.querySelector<HTMLButtonElement>(
        `[data-list-id="${openMenuListId}"] [data-list-menu-button]`,
      );
      setOpenMenuId(null);
      if (trigger?.isConnected) trigger.focus();
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [openMenuListId]);

  function toggleListMenu(id: number) {
    setOpenMenuId((current) => (current === id ? null : id));
  }

  function runListMenuAction(id: number, action: () => void) {
    const trigger = navRef.current?.querySelector<HTMLButtonElement>(
      `[data-list-id="${id}"] [data-list-menu-button]`,
    );
    const menu = navRef.current?.querySelector<HTMLElement>(
      `[data-list-id="${id}"] [data-list-menu]`,
    );
    setOpenMenuId(null);
    action();
    window.setTimeout(() => {
      if (!trigger?.isConnected) return;
      const active = document.activeElement;
      if (
        active === null ||
        active === document.body ||
        (menu?.contains(active) ?? false)
      ) {
        trigger.focus();
      }
    }, 0);
  }

  useEffect(() => {
    const input = searchInputRef.current;
    if (input && normalizeListsFilter(input.value) !== sidebar.filter) {
      input.value = sidebar.filter;
    }
  }, [sidebar.filter]);

  useEffect(() => {
    return () => {
      if (debounceRef.current !== null) window.clearTimeout(debounceRef.current);
    };
  }, []);

  useEffect(() => {
    const id = snapshot.focusListId;
    if (id === null) return;
    const selector = '[data-list-id="' + id + '"] a[href]';
    const link = navRef.current?.querySelector<HTMLAnchorElement>(selector);
    if (link) {
      link.focus({ preventScroll: true });
      store.clearFocusRequest();
    } else if (!sidebar.loading) {
      store.clearFocusRequest();
    }
  }, [snapshot.focusListId, sidebar.entries, sidebar.loading, store]);

  function clearDebounce() {
    if (debounceRef.current !== null) {
      window.clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
  }

  function applyQuery(value: string) {
    clearDebounce();
    store.setSidebarFilter(value);
  }

  function scheduleApply(value: string) {
    clearDebounce();
    debounceRef.current = window.setTimeout(() => {
      debounceRef.current = null;
      store.setSidebarFilter(value);
    }, 400);
  }

  function handleSearchSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    applyQuery(searchInputRef.current?.value ?? "");
  }

  function handleSearchKeyDown(event: ReactKeyboardEvent<HTMLInputElement>) {
    if (event.key !== "Escape") return;
    const input = searchInputRef.current;
    if (!input || input.value === "") return;
    event.preventDefault();
    input.value = "";
    applyQuery("");
  }

  function handleClearSearch(event: ReactMouseEvent<HTMLAnchorElement>) {
    if (!isPlainLeftClick(event)) return;
    event.preventDefault();
    if (searchInputRef.current) searchInputRef.current.value = "";
    applyQuery("");
  }

  function handleSortChange(value: string) {
    if (!isSidebarSort(value)) return;
    clearDebounce();
    store.applySidebarQuery({
      filter: searchInputRef.current?.value ?? sidebar.filter,
      sort: value,
    });
  }

  function handleSizeChange(value: string) {
    clearDebounce();
    const size: ListsSize | null =
      value === "all" ? "all" : /^[0-9]+$/.test(value) ? Number(value) : null;
    if (size === null) return;
    store.applySidebarQuery({
      filter: searchInputRef.current?.value ?? sidebar.filter,
      size,
    });
  }

  const activeId = snapshot.activeListId;
  const urlInput: ListsUrlState = {
    load: activeId,
    isNew: activeId === null,
    filter: sidebar.filter,
    sort: sidebar.sort,
    offset: sidebar.offset,
    size: sidebar.size === LISTS_DEFAULT_PAGE_SIZE ? null : sidebar.size,
    ids: sidebar.idsMode ? sidebar.ids : null,
    undo: snapshot.pendingUndo?.id ?? null,
  };

  function buildHref(overrides: Partial<ListsUrlState>): string {
    return buildListsHref({ ...urlInput, ...overrides });
  }

  const currentHref = buildListsHref(urlInput);
  const restoreReturnTo = buildHref({ undo: null });
  const newListHref = buildHref({ load: null, isNew: true, ids: null });
  const clearSearchHref = buildHref({ filter: "", offset: 0, ids: null });
  const sizeValue = sidebar.size === "all" ? "all" : String(sidebar.size);
  const sizeOptions = buildSizeOptions(sidebar.size);
  const resultsLabel = sidebar.filter
    ? sidebar.total + " Treffer"
    : sidebar.total + " " + (sidebar.total === 1 ? "Liste" : "Listen");
  const prevOffset = Math.max(0, sidebar.offset - sidebar.limit);
  const nextOffset = sidebar.offset + sidebar.limit;

  return (
    <aside
      ref={asideRef}
      id="sidebar-shell-nav"
      data-lists-sidebar=""
      className="lists-sidebar-panel flex flex-col rounded-2xl border border-border bg-surface p-3 shadow-sm"
    >
      <nav
        ref={navRef}
        id="lists-sidebar-nav"
        tabIndex={-1}
        aria-label="Listen"
        aria-busy={sidebar.loading}
        className="flex flex-col gap-1 outline-none"
      >
        <form
          method="get"
          action="/lists"
          onSubmit={handleSearchSubmit}
          data-lists-search="true"
          className="m-0 mb-2"
        >
          <div className="flex items-center gap-1">
            <input
              ref={searchInputRef}
              id="lists-sidebar-search"
              type="search"
              name="filter"
              defaultValue={sidebar.filter}
              onChange={(event) => scheduleApply(event.target.value)}
              onKeyDown={handleSearchKeyDown}
              placeholder="Listen oder Einträge suchen…"
              aria-label="Listen und Einträge suchen"
              autoComplete="off"
              maxLength={200}
              className="min-h-10 min-w-0 flex-1 rounded-lg border border-border bg-background px-3 text-sm outline-none transition-colors focus:border-accent"
            />
            {activeId !== null ? (
              <input type="hidden" name="load" value={activeId} />
            ) : (
              <input type="hidden" name="new" value="1" />
            )}
            {sidebar.filter ? (
              <a
                href={clearSearchHref}
                onClick={handleClearSearch}
                aria-label="Suche zurücksetzen"
                title="Suche zurücksetzen"
                data-lists-search-clear=""
                className={SEARCH_BUTTON}
              >
                <span aria-hidden="true">✕</span>
              </a>
            ) : null}
            <button
              type="submit"
              aria-label="Listen und Einträge suchen"
              title="Suchen"
              className={SEARCH_BUTTON}
            >
              <svg
                aria-hidden="true"
                viewBox="0 0 20 20"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                className="size-4"
              >
                <circle cx="9" cy="9" r="5.5" />
                <path d="M13.5 13.5 17 17" strokeLinecap="round" />
              </svg>
            </button>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <select
              name="sort"
              value={sidebar.sort}
              onChange={(event) => handleSortChange(event.target.value)}
              aria-label="Listen sortieren"
              title="Sortierung der Seitenleiste"
              data-lists-sidebar-select=""
              className={CONTROL_CLASS + " flex-[1_1_130px]"}
            >
              <option value="recent">Zuletzt geändert</option>
              <option value="name">Name A–Z</option>
              <option value="count">Meiste Einträge</option>
            </select>
            <select
              name="size"
              value={sizeValue}
              onChange={(event) => handleSizeChange(event.target.value)}
              aria-label="Listen pro Seite"
              title="Anzahl der Listen pro Seite"
              data-lists-sidebar-select=""
              className={CONTROL_CLASS + " flex-[1_1_130px]"}
            >
              {sizeOptions.map((value) => (
                <option key={value} value={String(value)}>
                  {value + " pro Seite"}
                </option>
              ))}
              <option value="all">Alle (max. 100)</option>
            </select>
            <span
              data-sidebar-result-count=""
              title={
                !sidebar.idsMode
                  ? sidebar.entries.length + " von " + sidebar.total + " sichtbar"
                  : undefined
              }
              className="basis-full text-xs text-muted tabular-nums"
            >
              {resultsLabel}
            </span>
          </div>
        </form>

        <a
          href={newListHref}
          onClick={(event) => {
            if (!isPlainLeftClick(event)) return;
            event.preventDefault();
            store.newList();
          }}
          aria-current={activeId === null ? "page" : undefined}
          data-lists-new-link=""
          className={
            "mb-1 flex min-h-11 items-center gap-2 rounded-xl border border-dashed border-border px-2.5 text-sm font-semibold text-accent transition-colors hover:bg-surface-muted " +
            (activeId === null ? "bg-surface-muted" : "")
          }
        >
          <span aria-hidden="true" className="text-base font-bold leading-none">
            +
          </span>
          Neue Liste
        </a>

        {snapshot.pendingUndo !== null ? (
          <ListsUndoNotice
            key={snapshot.pendingUndo.id}
            undo={snapshot.pendingUndo}
            store={store}
            undoKey={snapshot.undoKey}
            returnTo={restoreReturnTo}
            restoring={snapshot.restoringUndo}
          />
        ) : null}

        {sidebar.error !== "" ? (
          <div
            role="alert"
            className="my-1 rounded-lg border border-border bg-danger-surface px-2.5 py-2 text-xs text-danger"
          >
            {sidebar.error}
          </div>
        ) : null}

        <div
          className={
            "flex flex-col gap-0.5 " +
            (sidebar.loading ? "opacity-60 transition-opacity" : "")
          }
        >
          {sidebar.entries.map((entry) => (
            <ListsSidebarRow
              key={entry.id}
              entry={entry}
              href={buildHref({ load: entry.id, isNew: false, ids: null })}
              active={activeId === entry.id}
              renaming={snapshot.renameListId === entry.id}
              renameValue={snapshot.renameListId === entry.id ? snapshot.renameValue : ""}
              clockMinute={clockMinute}
              store={store}
              deleteAction={deleteListAction}
              returnTo={currentHref}
              canCopyHere={
                snapshot.activeListId !== null &&
                snapshot.activeListId !== entry.id &&
                snapshot.items.length > 0 &&
                !snapshot.transferBusy
              }
              copyHereTitle={
                snapshot.activeListId === null
                  ? "Bitte zuerst eine Liste öffnen"
                  : snapshot.activeListId === entry.id
                    ? "Die geöffnete Liste kann nicht in sich selbst kopiert werden"
                    : snapshot.items.length === 0
                      ? "Die geöffnete Liste ist leer"
                      : "Elemente der geöffneten Liste hierher kopieren"
              }
              duplicateDisabled={snapshot.transferBusy}
              menuOpen={openMenuListId === entry.id}
              onToggleMenu={toggleListMenu}
              onMenuAction={runListMenuAction}
            />
          ))}
        </div>

        {sidebar.entries.length === 0 && !sidebar.loading ? (
          <div
            data-lists-empty-state=""
            className="flex flex-col items-start gap-2 px-2 py-3 text-sm text-muted"
          >
            <p>{sidebar.filter ? "Keine Treffer" : "Keine gespeicherten Listen"}</p>
            {sidebar.filter ? (
              <a
                href={clearSearchHref}
                onClick={handleClearSearch}
                data-lists-search-reset=""
                className="inline-flex min-h-11 items-center rounded-xl border border-border bg-background px-3 text-sm font-semibold text-foreground transition-colors hover:bg-surface-muted"
              >
                Suche zurücksetzen
              </a>
            ) : (
              <a
                href={newListHref}
                onClick={(event) => {
                  if (!isPlainLeftClick(event)) return;
                  event.preventDefault();
                  store.newList();
                }}
                className="inline-flex min-h-11 items-center rounded-xl border border-border bg-background px-3 text-sm font-semibold text-foreground transition-colors hover:bg-surface-muted"
              >
                + Erste Liste erstellen
              </a>
            )}
          </div>
        ) : null}
      </nav>

      {!sidebar.idsMode && sidebar.entries.length > 0 ? (
        <div className="mt-auto flex items-center justify-between gap-2 border-t border-border px-1 pt-2">
          {sidebar.offset > 0 ? (
            <a
              href={buildHref({ offset: prevOffset, ids: null })}
              onClick={(event) => {
                if (!isPlainLeftClick(event)) return;
                event.preventDefault();
                store.loadSidebarPage(prevOffset);
              }}
              aria-label="Vorherige Seite"
              title="Vorherige Seite"
              className={LINK_BUTTON}
            >
              ←
            </a>
          ) : (
            <span
              aria-hidden="true"
              className="inline-flex size-10 items-center justify-center rounded-lg text-muted opacity-40"
            >
              ←
            </span>
          )}
          <span className="whitespace-nowrap text-xs text-muted">
            {"Seite " + (Math.floor(sidebar.offset / Math.max(1, sidebar.limit)) + 1)}
          </span>
          {sidebar.hasMore ? (
            <a
              href={buildHref({ offset: nextOffset, ids: null })}
              onClick={(event) => {
                if (!isPlainLeftClick(event)) return;
                event.preventDefault();
                store.loadSidebarPage(nextOffset);
              }}
              aria-label="Nächste Seite"
              title="Nächste Seite"
              className={LINK_BUTTON}
            >
              →
            </a>
          ) : (
            <span
              aria-hidden="true"
              className="inline-flex size-10 items-center justify-center rounded-lg text-muted opacity-40"
            >
              →
            </span>
          )}
        </div>
      ) : null}
    </aside>
  );
}
