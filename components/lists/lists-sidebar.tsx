"use client";

import {
  memo,
  useEffect,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent as ReactDragEvent,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { deleteListAction } from "@/app/lists/actions";
import { HiddenFields } from "@/components/form/hidden-fields";
import { SubmitButton } from "@/components/form/submit-button";
import { ListsUndoNotice } from "@/components/lists/lists-undo-notice";
import { Tooltip } from "@/components/lists/lists-tooltip";
import {
  deriveSidebarSuggestions,
  filterSidebarSuggestions,
} from "@/lib/lists-autocomplete";
import { findTypeaheadTarget, nextFocusIndex } from "@/lib/lists-keyboard";
import { formatRelativeTimeDE } from "@/lib/lists-format";
import type { ListsStore } from "@/lib/lists-store";
import { useListsSidebarSnapshot } from "@/lib/lists-store-react";
import {
  buildListsHref,
  LISTS_DEFAULT_PAGE_SIZE,
  normalizeListsFilter,
  type ListsSize,
  type ListsUrlState,
} from "@/lib/lists-url";
import {
  isSidebarSort,
  listLabel,
  UNTITLED_LIST_LABEL,
  type ListSummary,
} from "@/lib/list-types";

type FormAction = (formData: FormData) => Promise<void>;

const LINK_BUTTON =
  "inline-flex size-10 items-center justify-center rounded-lg border border-control bg-background text-sm text-muted transition-colors hover:bg-surface-muted hover:text-foreground";

const CONTROL_CLASS =
  "min-h-10 min-w-0 rounded-lg border border-control bg-background px-2 text-xs text-foreground transition-colors focus:border-accent";

const SEARCH_BUTTON =
  "inline-flex size-10 shrink-0 items-center justify-center rounded-lg border border-control bg-background text-muted transition-colors hover:bg-surface-muted hover:text-foreground";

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
  return [...base, current].toSorted((a, b) => a - b);
}

function sidebarLinksInNav(nav: HTMLElement | null): HTMLAnchorElement[] {
  if (!nav) return [];
  const rows = Array.from(
    nav.querySelectorAll<HTMLElement>("[data-list-id]"),
  ).filter((row) => Number.isFinite(Number(row.dataset.listId)));
  const links: HTMLAnchorElement[] = [];
  for (const row of rows) {
    const link = row.querySelector<HTMLAnchorElement>("a[href]");
    if (link) links.push(link);
  }
  return links;
}

function applyRovingTabIndex(
  nav: HTMLElement | null,
  active: HTMLAnchorElement | null,
): void {
  const links = sidebarLinksInNav(nav);
  for (const link of links) {
    link.setAttribute("tabindex", link === active ? "0" : "-1");
  }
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
  rovingTabIndex: number;
  onFocusLink: (id: number) => void;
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
  rovingTabIndex,
  onFocusLink,
  onToggleMenu,
  onMenuAction,
}: ListsSidebarRowProps) {
  const [dragOver, setDragOver] = useState(false);
  const displayName = listLabel(entry.title, entry.description, "");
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
          className="min-h-11 min-w-0 flex-1 rounded-lg border border-accent bg-background px-2 py-1.5 text-sm"
        />
      ) : (
        <a
          href={href}
          onClick={handleLinkClick}
          onFocus={() => onFocusLink(entry.id)}
          tabIndex={rovingTabIndex}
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
          <Tooltip
            label="Weitere Aktionen"
            type="button"
            draggable={false}
            data-list-menu-button=""
            aria-expanded={menuOpen}
            aria-controls={"list-row-menu-" + entry.id}
            aria-label={menuLabel}
            onClick={() => onToggleMenu(entry.id)}
            className="lists-list-menu-button"
          >
            <span aria-hidden="true">⋯</span>
          </Tooltip>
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
            <Tooltip
              label="Liste umbenennen"
              type="button"
              draggable={false}
              data-list-rename-btn=""
              onClick={() =>
                onMenuAction(entry.id, () => store.startRename(entry.id))
              }
              aria-label={renameLabel}
              className="lists-list-action"
            >
              <span aria-hidden="true" className="lists-list-action-icon">
                <SidebarActionIcon kind="rename" />
              </span>
              <span className="lists-list-action-label">Umbenennen</span>
            </Tooltip>
            <Tooltip
              label={copyHereTitle}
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
              className="lists-list-action disabled:cursor-not-allowed disabled:opacity-50"
            >
              <span aria-hidden="true" className="lists-list-action-icon">
                <SidebarActionIcon kind="copyHere" />
              </span>
              <span className="lists-list-action-label">Elemente hierher kopieren</span>
            </Tooltip>
            <Tooltip
              label="Liste duplizieren"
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
              className="lists-list-action disabled:cursor-not-allowed disabled:opacity-50"
            >
              <span aria-hidden="true" className="lists-list-action-icon">
                <SidebarActionIcon kind="copy" />
              </span>
              <span className="lists-list-action-label">Duplizieren</span>
            </Tooltip>
            <form
              method="POST"
              action={deleteAction}
              onSubmit={handleDeleteSubmit}
              data-undo-delete=""
              draggable={false}
              className="lists-list-action-form"
            >
              <HiddenFields
                entries={[
                  { name: "id", value: entry.id },
                  { name: "returnTo", value: returnTo },
                ]}
              />
              <Tooltip
                label="Liste löschen"
                type="submit"
                draggable={false}
                data-list-delete-btn=""
                aria-label={deleteLabel}
                className="lists-list-action lists-list-action-danger"
              >
                <span aria-hidden="true" className="lists-list-action-icon">
                  <SidebarActionIcon kind="delete" />
                </span>
                <span className="lists-list-action-label">Löschen</span>
              </Tooltip>
            </form>
          </div>
        </>
      ) : null}
    </div>
  );
});

export function ListsSidebar({ store }: { store: ListsStore }) {
  const snapshot = useListsSidebarSnapshot(store);
  const sidebar = snapshot.sidebar;
  const searchInputRef = useRef<HTMLInputElement>(null);
  const debounceRef = useRef<number | null>(null);
  const navRef = useRef<HTMLElement>(null);
  const asideRef = useRef<HTMLElement>(null);
  const [openMenuId, setOpenMenuId] = useState<number | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState(sidebar.filter);
  const [searchHighlight, setSearchHighlight] = useState(-1);
  const searchListboxId = useId();
  const suggestions = deriveSidebarSuggestions(sidebar.entries);
  const matches = filterSidebarSuggestions(suggestions, searchQuery);
  const firstLinkId =
    sidebar.entries.find((entry) => entry.id !== snapshot.renameListId)?.id ?? null;
  const clockMinute = snapshot.clockMinute;
  const openMenuListId =
    openMenuId !== null && sidebar.entries.some((entry) => entry.id === openMenuId)
      ? openMenuId
      : null;

  // Hydration markers for browser suites that wait for delegated listeners
  // before clicking controls wired after mount.
  useEffect(() => {
    const aside = asideRef.current;
    if (!aside) return undefined;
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
    if (openMenuListId === null) return undefined;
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
    const nav = navRef.current;
    if (!nav) return;
    const rows = Array.from(
      nav.querySelectorAll<HTMLElement>("[data-list-id]"),
    ).filter((row) => Number.isFinite(Number(row.dataset.listId)));
    for (const row of rows) row.removeAttribute("tabindex");
    applyRovingTabIndex(nav, sidebarLinksInNav(nav)[0] ?? null);
  }, [sidebar.entries, snapshot.renameListId]);

  useEffect(() => {
    const input = searchInputRef.current;
    if (input && normalizeListsFilter(input.value) !== sidebar.filter) {
      input.value = sidebar.filter;
    }
  }, [sidebar.filter]);

  const previousRenameIdRef = useRef<number | null>(null);
  useEffect(() => {
    const previous = previousRenameIdRef.current;
    previousRenameIdRef.current = snapshot.renameListId;
    if (previous === null || snapshot.renameListId !== null) return;
    const link = navRef.current?.querySelector<HTMLAnchorElement>(
      `[data-list-id="${previous}"] a[href]`,
    );
    link?.focus({ preventScroll: true });
  }, [snapshot.renameListId]);

  useEffect(
    () => () => {
      if (debounceRef.current !== null) window.clearTimeout(debounceRef.current);
    },
    [],
  );

  useEffect(() => {
    const id = snapshot.focusListId;
    if (id === null) return;
    const selector = '[data-list-id="' + id + '"] a[href]';
    const link = navRef.current?.querySelector<HTMLAnchorElement>(selector);
    if (link) {
      applyRovingTabIndex(navRef.current, link);
      link.focus({ preventScroll: true });
      store.clearFocusRequest();
    } else if (!sidebar.loading) {
      store.clearFocusRequest();
    }
  }, [snapshot.focusListId, sidebar.entries, sidebar.loading, store]);

  function handleFocusLink(id: number) {
    const row = navRef.current?.querySelector<HTMLElement>(
      '[data-list-id="' + id + '"]',
    );
    const link = row?.querySelector<HTMLAnchorElement>("a[href]") ?? null;
    if (link) applyRovingTabIndex(navRef.current, link);
  }

  function handleSidebarKeyDown(event: ReactKeyboardEvent<HTMLElement>) {
    const target = event.target as HTMLElement | null;
    if (!target) return;
    const link = target.closest<HTMLAnchorElement>("a.lists-sidebar-link");
    if (!link || !navRef.current?.contains(link)) return;
    const links = sidebarLinksInNav(navRef.current);
    const index = links.indexOf(link);
    if (index === -1) return;
    if (
      event.key === "ArrowDown" ||
      event.key === "ArrowUp" ||
      event.key === "Home" ||
      event.key === "End"
    ) {
      event.preventDefault();
      const targetIndex = nextFocusIndex(links.length, index, event.key);
      const nextLink = links[targetIndex];
      if (nextLink) {
        applyRovingTabIndex(navRef.current, nextLink);
        nextLink.focus();
      }
      return;
    }
    if (event.key === " ") {
      event.preventDefault();
      link.click();
      return;
    }
    if (
      event.key.length === 1 &&
      !event.altKey &&
      !event.ctrlKey &&
      !event.metaKey
    ) {
      const labels = links.map((item) => ({
        label:
          item.querySelector("[data-list-name]")?.textContent ??
          item.textContent ??
          "",
      }));
      const targetIndex = findTypeaheadTarget(labels, index, event.key);
      if (targetIndex !== -1) {
        event.preventDefault();
        const nextLink = links[targetIndex];
        if (nextLink) {
          applyRovingTabIndex(navRef.current, nextLink);
          nextLink.focus();
        }
      }
    }
  }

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
    const value = searchInputRef.current?.value ?? "";
    setSearchQuery(value);
    setSearchOpen(false);
    setSearchHighlight(-1);
    applyQuery(value);
  }

  function openSearchPopup() {
    const input = searchInputRef.current;
    const value = input?.value ?? sidebar.filter;
    const nextMatches = filterSidebarSuggestions(suggestions, value);
    const show = value.trim() !== "" && nextMatches.length > 0;
    setSearchQuery(value);
    setSearchOpen(show);
    setSearchHighlight(show ? 0 : -1);
  }

  function handleSearchChange(event: ChangeEvent<HTMLInputElement>) {
    const value = event.target.value;
    const nextMatches = filterSidebarSuggestions(suggestions, value);
    const show = value.trim() !== "" && nextMatches.length > 0;
    setSearchQuery(value);
    setSearchOpen(show);
    setSearchHighlight(show ? 0 : -1);
    scheduleApply(value);
  }

  function selectSuggestion(suggestion: string) {
    clearDebounce();
    const input = searchInputRef.current;
    setSearchQuery(suggestion);
    setSearchOpen(false);
    setSearchHighlight(-1);
    if (!input) {
      store.setSidebarFilter(suggestion);
      return;
    }
    input.value = suggestion;
    input.focus({ preventScroll: true });
    try {
      input.setSelectionRange(suggestion.length, suggestion.length);
    } catch {
      // Some search input implementations disallow selection range changes.
    }
    const form = input.form;
    if (form && typeof form.requestSubmit === "function") {
      form.requestSubmit();
    } else {
      applyQuery(suggestion);
    }
  }

  function submitClearedSearch(input: HTMLInputElement) {
    const form = input.form;
    if (form && typeof form.requestSubmit === "function") {
      form.requestSubmit();
    } else {
      applyQuery("");
    }
  }

  function handleSearchKeyDown(event: ReactKeyboardEvent<HTMLInputElement>) {
    const input = searchInputRef.current;
    if (!input) return;

    if (event.key === "Escape") {
      if (searchOpen) {
        event.preventDefault();
        clearDebounce();
        setSearchOpen(false);
        setSearchHighlight(-1);
        setSearchQuery(input.value);
        return;
      }
      if (input.value === "") return;
      event.preventDefault();
      clearDebounce();
      input.value = "";
      setSearchQuery("");
      setSearchOpen(false);
      setSearchHighlight(-1);
      submitClearedSearch(input);
      return;
    }

    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      const currentMatches = filterSidebarSuggestions(suggestions, input.value);
      if (currentMatches.length === 0) return;
      event.preventDefault();
      setSearchQuery(input.value);
      if (!searchOpen) {
        setSearchOpen(true);
        setSearchHighlight(
          event.key === "ArrowDown" ? 0 : currentMatches.length - 1,
        );
        return;
      }
      setSearchHighlight((current) => {
        const length = currentMatches.length;
        if (current < 0) return event.key === "ArrowDown" ? 0 : length - 1;
        return event.key === "ArrowDown"
          ? (current + 1) % length
          : (current - 1 + length) % length;
      });
      return;
    }

    if (event.key === "Enter" && searchOpen) {
      const currentMatches = filterSidebarSuggestions(suggestions, input.value);
      const selected =
        searchHighlight >= 0 ? currentMatches[searchHighlight] : undefined;
      if (selected !== undefined) {
        event.preventDefault();
        selectSuggestion(selected);
        return;
      }
      setSearchOpen(false);
      setSearchHighlight(-1);
    }
  }

  function handleClearSearch(event: ReactMouseEvent<HTMLAnchorElement>) {
    if (!isPlainLeftClick(event)) return;
    event.preventDefault();
    if (searchInputRef.current) searchInputRef.current.value = "";
    setSearchQuery("");
    setSearchOpen(false);
    setSearchHighlight(-1);
    applyQuery("");
  }

  function handleSortChange(value: string) {
    if (!isSidebarSort(value)) return;
    clearDebounce();
    setSearchOpen(false);
    setSearchHighlight(-1);
    store.applySidebarQuery({
      filter: searchInputRef.current?.value ?? sidebar.filter,
      sort: value,
    });
  }

  function handleSizeChange(value: string) {
    clearDebounce();
    setSearchOpen(false);
    setSearchHighlight(-1);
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
        onKeyDown={handleSidebarKeyDown}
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
            <div className="relative min-w-0 flex-1">
              <input
                ref={searchInputRef}
                id="lists-sidebar-search"
                type="search"
                name="filter"
                role="combobox"
                aria-autocomplete="list"
                aria-haspopup="listbox"
                aria-expanded={searchOpen ? "true" : "false"}
                aria-controls={searchListboxId}
                aria-activedescendant={
                  searchOpen &&
                  searchHighlight >= 0 &&
                  matches[searchHighlight] !== undefined
                    ? `${searchListboxId}-option-${searchHighlight}`
                    : undefined
                }
                defaultValue={sidebar.filter}
                onChange={handleSearchChange}
                onFocus={openSearchPopup}
                onClick={openSearchPopup}
                onBlur={() => {
                  setSearchOpen(false);
                  setSearchHighlight(-1);
                }}
                onKeyDown={handleSearchKeyDown}
                placeholder="Listen oder Einträge suchen…"
                aria-label="Listen und Einträge suchen"
                autoComplete="off"
                maxLength={200}
                className="min-h-10 w-full min-w-0 rounded-lg border border-control bg-background px-3 text-sm transition-colors focus:border-accent"
              />
              {searchOpen ? (
                <div className="absolute left-0 top-full z-30 mt-1 w-full overflow-hidden rounded-lg border border-border bg-surface p-1 shadow-md">
                  <div
                    id={searchListboxId}
                    role="listbox"
                    aria-label="Filtervorschläge"
                    className="flex max-h-52 flex-col overflow-auto"
                  >
                    {matches.map((suggestion, index) => (
                      <button
                        key={suggestion}
                        id={`${searchListboxId}-option-${index}`}
                        type="button"
                        role="option"
                        aria-selected={index === searchHighlight}
                        tabIndex={-1}
                        onMouseDown={(event) => event.preventDefault()}
                        onPointerEnter={() => setSearchHighlight(index)}
                        onClick={() => selectSuggestion(suggestion)}
                        className={`flex min-h-9 w-full items-center rounded-md px-2 text-left text-xs ${
                          index === searchHighlight
                            ? "bg-surface-muted text-foreground"
                            : "text-muted hover:bg-surface-muted"
                        }`}
                      >
                        {suggestion}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
            <HiddenFields
              entries={
                activeId !== null
                  ? [{ name: "load", value: activeId }]
                  : [{ name: "new", value: "1" }]
              }
            />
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
            <SubmitButton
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
            </SubmitButton>
          </div>
          <span role="status" className="sr-only">
            {searchQuery.trim() !== "" && matches.length === 0 && !searchOpen
              ? "Keine Vorschläge."
              : ""}
          </span>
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
            void store.newList();
          }}
          aria-current={activeId === null ? "page" : undefined}
          data-lists-new-link=""
          className={
            "mb-1 flex min-h-11 items-center gap-2 rounded-xl border border-dashed border-control px-2.5 text-sm font-semibold text-accent transition-colors hover:bg-surface-muted " +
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
                snapshot.activeItemCount > 0 &&
                !snapshot.transferBusy
              }
              copyHereTitle={
                snapshot.activeListId === null
                  ? "Bitte zuerst eine Liste öffnen"
                  : snapshot.activeListId === entry.id
                    ? "Die geöffnete Liste kann nicht in sich selbst kopiert werden"
                    : snapshot.activeItemCount === 0
                      ? "Die geöffnete Liste ist leer"
                      : "Elemente der geöffneten Liste hierher kopieren"
              }
              duplicateDisabled={snapshot.transferBusy}
              menuOpen={openMenuListId === entry.id}
              rovingTabIndex={entry.id === firstLinkId ? 0 : -1}
              onFocusLink={handleFocusLink}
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
                className="inline-flex min-h-11 items-center rounded-xl border border-control bg-background px-3 text-sm font-semibold text-foreground transition-colors hover:bg-surface-muted"
              >
                Suche zurücksetzen
              </a>
            ) : (
              <a
                href={newListHref}
                onClick={(event) => {
                  if (!isPlainLeftClick(event)) return;
                  event.preventDefault();
                  void store.newList();
                }}
                className="inline-flex min-h-11 items-center rounded-xl border border-control bg-background px-3 text-sm font-semibold text-foreground transition-colors hover:bg-surface-muted"
              >
                + Erste Liste erstellen
              </a>
            )}
          </div>
        ) : null}
      </nav>

      {!sidebar.idsMode && (sidebar.entries.length > 0 || sidebar.offset > 0) ? (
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
