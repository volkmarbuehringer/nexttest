"use client";

import {
  memo,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { ListsItemMeta } from "@/components/lists/lists-meta";
import { ListsNestedList } from "@/components/lists/lists-nested-list";
import { useListsExitRegistrar } from "@/components/lists/lists-row-exit";
import { Tooltip, TooltipGroup } from "@/components/lists/lists-tooltip";
import {
  deleteTopLevelItemWithFocus,
  focusItemKebabNow,
  moveTopLevelItemWithFocus,
} from "@/components/lists/lists-row-menu";
import { playRowEntrance } from "@/lib/lists-motion";
import { UNTITLED_LIST_LABEL, type ItemPriority, type ListItem } from "@/lib/list-types";
import {
  currentTagToken,
  isNestedListItem,
  priorityLabel,
  replaceCurrentTag,
} from "@/lib/lists-state";
import type { ListsItemEditDraft, ListsStore } from "@/lib/lists-store";

interface ListsItemRowProps {
  item: ListItem;
  store: ListsStore;
  /** Present only for the row currently being edited. */
  editDraft?: ListsItemEditDraft;
  /** Distinct tags from the list, passed to the editing row only. */
  tagOptions?: string[];
  /** Nested inline edit state, passed only to containers that hold the draft. */
  editingNestedId?: string | null;
  nestedEditText?: string;
  selected?: boolean;
  draggable?: boolean;
  grabbed?: boolean;
  dragging?: boolean;
  dropIndicator?: "before" | "after" | null;
  tabIndex?: number;
  /** Shared row menu state; nested menus live under the same open id. */
  openItemMenuId?: string | null;
  /** False while a view filter/order locks the ↑/↓ actions. */
  rowMovable?: boolean;
  canMoveUp?: boolean;
  canMoveDown?: boolean;
  /** True only for rows just inserted client-side this commit. */
  entering?: boolean;
}

const META_FIELD_CLASS =
  "rounded-lg border border-control bg-background px-2 py-1 text-xs transition-colors focus:border-accent";

function ListsItemEditForm({
  store,
  draft,
  tagOptions,
}: {
  store: ListsStore;
  draft: ListsItemEditDraft;
  tagOptions: string[];
}) {
  const [tagQuery, setTagQuery] = useState("");
  const [tagsOpen, setTagsOpen] = useState(false);
  const [highlight, setHighlight] = useState(-1);
  const listboxId = useId();
  const normalizedQuery = tagQuery.trim().toLocaleLowerCase("de-DE");
  const suggestions = useMemo(
    () =>
      tagOptions.filter(
        (tag) =>
          normalizedQuery === "" ||
          tag.toLocaleLowerCase("de-DE").includes(normalizedQuery),
      ),
    [tagOptions, normalizedQuery],
  );
  const showSuggestions = tagsOpen && suggestions.length > 0;
  const showNoMatches = tagsOpen && suggestions.length === 0 && normalizedQuery !== "";

  const applyTag = (tag: string): void => {
    store.setEditTags(replaceCurrentTag(draft.tags, tag));
    setTagQuery("");
    setHighlight(-1);
    setTagsOpen(false);
  };

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-2 pt-1">
      <textarea
        autoFocus
        value={draft.label}
        onChange={(event) => store.setEditLabel(event.target.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Escape") {
            event.preventDefault();
            store.cancelEdit();
          } else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            store.saveEdit();
          }
        }}
        rows={2}
        maxLength={2000}
        wrap="soft"
        aria-label="Elementtext bearbeiten"
        className="min-h-16 w-full resize-y rounded-lg border border-accent bg-background px-2 py-1.5 text-sm"
      />
      <div className="flex flex-wrap items-center gap-2">
        <select
          aria-label="Priorität"
          value={draft.priority}
          onChange={(event) =>
            store.setEditPriority(event.target.value as "" | ItemPriority)
          }
          className={META_FIELD_CLASS}
        >
          <option value="">Keine</option>
          <option value="low">{priorityLabel("low")}</option>
          <option value="medium">{priorityLabel("medium")}</option>
          <option value="high">{priorityLabel("high")}</option>
        </select>
        <input
          type="date"
          aria-label="Fällig am"
          value={draft.due}
          onChange={(event) => store.setEditDue(event.target.value)}
          className={META_FIELD_CLASS}
        />
        <div className="relative min-w-44 flex-1">
          <input
            type="text"
            role="combobox"
            aria-label="Tags"
            aria-autocomplete="list"
            aria-expanded={showSuggestions}
            aria-controls={showSuggestions ? listboxId : undefined}
            aria-activedescendant={
              showSuggestions && highlight >= 0
                ? `${listboxId}-option-${highlight}`
                : undefined
            }
            placeholder="Tags, kommagetrennt"
            value={draft.tags}
            onFocus={() => setTagsOpen(true)}
            onClick={() => setTagsOpen(true)}
            onBlur={() => {
              setTagsOpen(false);
              setHighlight(-1);
            }}
            onChange={(event) => {
              const value = event.target.value;
              store.setEditTags(value);
              setTagQuery(currentTagToken(value));
              setTagsOpen(true);
              setHighlight(-1);
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "Escape") {
                if (tagsOpen) {
                  event.preventDefault();
                  event.stopPropagation();
                  setTagsOpen(false);
                  setHighlight(-1);
                }
                return;
              }
              if (event.key === "ArrowDown") {
                event.preventDefault();
                if (suggestions.length === 0) return;
                setTagsOpen(true);
                setHighlight((current) =>
                  current < suggestions.length - 1 ? current + 1 : 0,
                );
                return;
              }
              if (event.key === "ArrowUp") {
                event.preventDefault();
                if (suggestions.length === 0) return;
                setTagsOpen(true);
                setHighlight((current) =>
                  current > 0 ? current - 1 : suggestions.length - 1,
                );
                return;
              }
              if (event.key === "Enter") {
                const selected =
                  showSuggestions && highlight >= 0 ? suggestions[highlight] : undefined;
                if (selected !== undefined) {
                  event.preventDefault();
                  event.stopPropagation();
                  applyTag(selected);
                }
              }
            }}
            className={`${META_FIELD_CLASS} w-full`}
          />
          {showSuggestions ? (
            <div
              id={listboxId}
              role="listbox"
              aria-label="Tag-Vorschläge"
              className="absolute left-0 top-full z-20 mt-1 flex max-h-52 w-full min-w-44 flex-col overflow-auto rounded-lg border border-border bg-surface p-1 shadow-md"
            >
              {suggestions.map((tag, index) => (
                <button
                  key={tag}
                  id={`${listboxId}-option-${index}`}
                  type="button"
                  role="option"
                  aria-selected={index === highlight}
                  className={`flex min-h-9 w-full items-center rounded-md px-2 text-left text-xs ${
                    index === highlight
                      ? "bg-surface-muted text-foreground"
                      : "text-muted hover:bg-surface-muted"
                  }`}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => applyTag(tag)}
                >
                  {tag}
                </button>
              ))}
            </div>
          ) : null}
          {showNoMatches ? (
            <div
              role="status"
              className="absolute left-0 top-full z-20 mt-1 w-full rounded-lg border border-border bg-surface px-2 py-1 text-xs text-muted shadow-md"
            >
              Keine Tag-Vorschläge.
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

interface RowActionButtonProps {
  action: string;
  label: string;
  title?: string;
  disabled?: boolean;
  danger?: boolean;
  first?: boolean;
  last?: boolean;
  onClick: () => void;
}

function RowActionButton({
  action,
  label,
  title,
  disabled = false,
  danger = false,
  first = false,
  last = false,
  onClick,
}: RowActionButtonProps) {
  const classes = [
    "lists-row-action",
    first ? "lists-row-action-first" : "",
    last ? "lists-row-action-last" : "",
    danger ? "lists-row-action-danger" : "",
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <Tooltip
      label={title ?? label}
      type="button"
      draggable={false}
      data-row-action={action}
      aria-label={label}
      aria-disabled={disabled ? "true" : undefined}
      data-disabled={disabled ? "" : undefined}
      onClick={() => {
        if (disabled) return;
        onClick();
      }}
      className={classes}
    >
      {label === "Nach oben" ? (
        "↑"
      ) : label === "Nach unten" ? (
        "↓"
      ) : label === "Bearbeiten" ? (
        "✎"
      ) : label === "In Liste verschieben" ? (
        "→"
      ) : label === "Löschen" ? (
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
          <use href="#lists-glyph-trash" />
        </svg>
      ) : label === "Speichern" ? (
        "✓"
      ) : (
        "✕"
      )}
    </Tooltip>
  );
}

export const ListsItemRow = memo(function ListsItemRow({
  item,
  store,
  editDraft,
  tagOptions,
  editingNestedId,
  nestedEditText,
  selected = false,
  draggable = false,
  grabbed = false,
  dragging = false,
  dropIndicator = null,
  tabIndex = -1,
  openItemMenuId = null,
  rowMovable = true,
  canMoveUp = false,
  canMoveDown = false,
  entering = false,
}: ListsItemRowProps) {
  const registerExit = useListsExitRegistrar();
  const rowRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!entering) return undefined;
    const node = rowRef.current;
    if (!node) return undefined;
    const animation = playRowEntrance(node);
    return () => {
      animation?.cancel();
    };
  }, [entering]);
  const nestedList = isNestedListItem(item);
  const itemLabel = item.label || UNTITLED_LIST_LABEL;
  const menuOpen = !editDraft && openItemMenuId === item.id;
  const interactionClass = `${grabbed ? "ring-2 ring-accent" : ""} ${
    dragging ? "opacity-40" : ""
  } ${
    dropIndicator === "before"
      ? "border-t-2 border-t-accent"
      : dropIndicator === "after"
        ? "border-b-2 border-b-accent"
        : ""
  }`;
  const selectionCheckbox = (
    <label className="lists-select-checkbox-label mt-2 shrink-0">
      <input
        type="checkbox"
        data-select-item={item.id}
        checked={selected}
        onChange={() => store.toggleSelectItem(item.id)}
        aria-label={
          selected
            ? `${itemLabel} von der Auswahl entfernen`
            : `${itemLabel} auswählen`
        }
        title={selected ? "Element von der Auswahl entfernen" : "Element auswählen"}
        className="lists-select-checkbox"
      />
    </label>
  );

  function editItem(): void {
    store.closeItemMenu();
    store.startEdit(item.id);
  }

  function moveToList(): void {
    store.closeItemMenu();
    focusItemKebabNow(item.id);
    store.openTargetPicker("move", [item.id]);
  }

  if (nestedList) {
    const children = item.items ?? [];
    const doneCount = children.filter(
      (child) => !isNestedListItem(child) && child.done === true,
    ).length;
    return (
      <TooltipGroup>
        <div
          ref={rowRef}
          role="listitem"
          data-item-id={item.id}
          data-item-kind="list"
          data-item-actions-open={menuOpen ? "" : undefined}
          data-grabbed={grabbed ? "" : undefined}
          data-dragging={dragging ? "" : undefined}
          data-drop-indicator={dropIndicator ?? undefined}
          tabIndex={tabIndex}
          draggable={draggable}
          className={`lists-item-row lists-item-row-nested ${interactionClass}`}
        >
        {selectionCheckbox}
        <span data-grip="" aria-hidden="true" className="lists-item-grip">
          ⠿
        </span>
        <span
          aria-hidden="true"
          title="Eingefügte Liste"
          className="lists-nested-list-marker mt-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded-lg border border-border bg-surface-muted text-xs text-accent"
        >
          ▤
        </span>
        <div className="lists-item-main flex min-w-0 flex-1 flex-col">
          <span
            title="Eingefügte Liste (Titel schreibgeschützt)"
            className="break-words font-semibold"
          >
            {item.label || UNTITLED_LIST_LABEL}
          </span>
          <div
            data-nested-list-meta=""
            className="mt-1 flex flex-wrap items-center gap-1"
          >
            <span className="inline-flex items-center rounded-full border border-border bg-surface-muted px-2 py-0.5 text-xs text-accent">
              Liste
            </span>
            <span className="inline-flex items-center rounded-full border border-border bg-surface-muted px-2 py-0.5 text-xs text-muted">
              {children.length} {children.length === 1 ? "Eintrag" : "Einträge"}
            </span>
            {doneCount > 0 ? (
              <span className="inline-flex items-center rounded-full border border-border bg-surface-muted px-2 py-0.5 text-xs text-success">
                {doneCount} erledigt
              </span>
            ) : null}
          </div>
          <ListsNestedList
            parentId={item.id}
            parentLabel={item.label}
            items={children}
            depth={0}
            store={store}
            editingNestedId={editingNestedId ?? null}
            nestedEditText={nestedEditText ?? ""}
            openItemMenuId={openItemMenuId}
          />
        </div>
        <Tooltip
          label="Weitere Aktionen"
          type="button"
          draggable={false}
          data-item-menu-button={item.id}
          aria-label={`Weitere Aktionen für ${item.label || UNTITLED_LIST_LABEL}`}
          aria-expanded={menuOpen}
          aria-controls={`item-row-menu-${item.id}`}
          onClick={() => store.toggleItemMenu(item.id)}
          className="lists-item-menu-button"
        >
          ⋯
        </Tooltip>
        <div
          draggable={false}
          data-item-actions=""
          className="lists-item-actions"
        >
          <RowActionButton
            action="move"
            label="In Liste verschieben"
            first
            onClick={moveToList}
          />
          <RowActionButton
            action="delete"
            label="Löschen"
            danger
            last={!rowMovable}
            onClick={() =>
              deleteTopLevelItemWithFocus(store, item.id, (removed) =>
                registerExit?.([removed]),
              )
            }
          />
          {rowMovable ? (
            <>
              <RowActionButton
                action="up"
                label="Nach oben"
                disabled={!canMoveUp}
                onClick={() =>
                  moveTopLevelItemWithFocus(store, item.id, -1, "action")
                }
              />
              <RowActionButton
                action="down"
                label="Nach unten"
                disabled={!canMoveDown}
                last
                onClick={() =>
                  moveTopLevelItemWithFocus(store, item.id, 1, "action")
                }
              />
            </>
          ) : null}
        </div>
        {menuOpen ? (
          <div
            id={`item-row-menu-${item.id}`}
            draggable={false}
            data-item-menu={item.id}
            role="group"
            aria-label="Element-Aktionen"
            className="lists-item-menu"
          >
            {rowMovable ? (
              <>
                <button
                  type="button"
                  data-row-action="menu-up"
                  aria-disabled={!canMoveUp ? "true" : undefined}
                  data-disabled={!canMoveUp ? "" : undefined}
                  onClick={() => {
                    if (!canMoveUp) return;
                    moveTopLevelItemWithFocus(store, item.id, -1, "trigger");
                  }}
                  className="lists-item-menu-action"
                >
                  Nach oben
                </button>
                <button
                  type="button"
                  data-row-action="menu-down"
                  aria-disabled={!canMoveDown ? "true" : undefined}
                  data-disabled={!canMoveDown ? "" : undefined}
                  onClick={() => {
                    if (!canMoveDown) return;
                    moveTopLevelItemWithFocus(store, item.id, 1, "trigger");
                  }}
                  className="lists-item-menu-action"
                >
                  Nach unten
                </button>
              </>
            ) : null}
            <button
              type="button"
              data-row-action="menu-move"
              onClick={moveToList}
              className="lists-item-menu-action"
            >
              In Liste verschieben
            </button>
            <button
              type="button"
              data-row-action="delete"
              onClick={() =>
                deleteTopLevelItemWithFocus(store, item.id, (removed) =>
                  registerExit?.([removed]),
                )
              }
              className="lists-item-menu-action lists-item-menu-action-danger"
            >
              Löschen
            </button>
          </div>
        ) : null}
        </div>
      </TooltipGroup>
    );
  }

  const done = item.done === true;

  const onRowKeyDown = editDraft
    ? (event: KeyboardEvent<HTMLDivElement>) => {
        if (event.defaultPrevented) return;
        if (event.key === "Escape") {
          event.preventDefault();
          store.cancelEdit();
        } else if (event.key === "Enter") {
          const target = event.target as HTMLElement;
          if (target.tagName === "TEXTAREA" || target.tagName === "BUTTON") return;
          event.preventDefault();
          store.saveEdit();
        }
      }
    : undefined;

  return (
    <TooltipGroup>
      <div
        ref={rowRef}
        role="listitem"
        data-item-id={item.id}
        data-item-actions-open={menuOpen ? "" : undefined}
        data-grabbed={grabbed ? "" : undefined}
        data-dragging={dragging ? "" : undefined}
        data-drop-indicator={dropIndicator ?? undefined}
        tabIndex={tabIndex}
        draggable={draggable}
        className={`lists-item-row ${interactionClass}`}
        onKeyDown={onRowKeyDown}
        onDoubleClick={(event) => {
          if (editDraft) return;
          const target = event.target as HTMLElement;
          if (target.closest("input, button, a, textarea, select, label")) return;
          store.closeItemMenu();
          store.startEdit(item.id);
        }}
      >
      {selectionCheckbox}
      <span data-grip="" aria-hidden="true" className="lists-item-grip">
        ⠿
      </span>
      <input
        type="checkbox"
        data-done-item={item.id}
        checked={done}
        onChange={() => store.toggleItem(item.id)}
        aria-label={
          done ? `${itemLabel} als offen markieren` : `${itemLabel} als erledigt markieren`
        }
        title={done ? "Als offen markieren" : "Als erledigt markieren"}
        className="lists-done-checkbox mt-3 shrink-0"
      />
      {editDraft ? (
        <ListsItemEditForm store={store} draft={editDraft} tagOptions={tagOptions ?? []} />
      ) : (
        <>
          <div className="lists-item-main flex min-w-0 flex-1 flex-col gap-0.5 self-center">
            <span
              title="Doppelklick zum Bearbeiten"
              className={`min-w-0 whitespace-pre-wrap break-words text-sm ${
                done ? "text-muted line-through" : ""
              }`}
            >
              {item.label}
            </span>
            <ListsItemMeta item={item} onTagClick={(tag) => store.applyTagFilter(tag)} />
          </div>
          <Tooltip
            label="Weitere Aktionen"
            type="button"
            draggable={false}
            data-item-menu-button={item.id}
            aria-label={`Weitere Aktionen für ${item.label}`}
            aria-expanded={menuOpen}
            aria-controls={`item-row-menu-${item.id}`}
            onClick={() => store.toggleItemMenu(item.id)}
            className="lists-item-menu-button"
          >
            ⋯
          </Tooltip>
        </>
      )}
      <div
        draggable={false}
        data-item-actions=""
        className={`lists-item-actions ${editDraft ? "is-editing" : ""}`}
      >
        {editDraft ? (
          <>
            <RowActionButton
              action="save"
              label="Speichern"
              first
              onClick={() => store.saveEdit()}
            />
            <RowActionButton
              action="cancel"
              label="Abbrechen"
              last
              onClick={() => store.cancelEdit()}
            />
          </>
        ) : (
          <>
            <RowActionButton
              action="edit"
              label="Bearbeiten"
              first
              onClick={editItem}
            />
            <RowActionButton
              action="move"
              label="In Liste verschieben"
              onClick={moveToList}
            />
            <RowActionButton
              action="delete"
              label="Löschen"
              danger
              last={!rowMovable}
              onClick={() =>
                deleteTopLevelItemWithFocus(store, item.id, (removed) =>
                  registerExit?.([removed]),
                )
              }
            />
            {rowMovable ? (
              <>
                <RowActionButton
                  action="up"
                  label="Nach oben"
                  disabled={!canMoveUp}
                  onClick={() =>
                    moveTopLevelItemWithFocus(store, item.id, -1, "action")
                  }
                />
                <RowActionButton
                  action="down"
                  label="Nach unten"
                  disabled={!canMoveDown}
                  last
                  onClick={() =>
                    moveTopLevelItemWithFocus(store, item.id, 1, "action")
                  }
                />
              </>
            ) : null}
          </>
        )}
      </div>
      {menuOpen ? (
        <div
          id={`item-row-menu-${item.id}`}
          draggable={false}
          data-item-menu={item.id}
          role="group"
          aria-label="Element-Aktionen"
          className="lists-item-menu"
        >
          <button
            type="button"
            data-row-action="edit"
            onClick={editItem}
            className="lists-item-menu-action"
          >
            Bearbeiten
          </button>
          {rowMovable ? (
            <>
              <button
                type="button"
                data-row-action="menu-up"
                aria-disabled={!canMoveUp ? "true" : undefined}
                data-disabled={!canMoveUp ? "" : undefined}
                onClick={() => {
                  if (!canMoveUp) return;
                  moveTopLevelItemWithFocus(store, item.id, -1, "trigger");
                }}
                className="lists-item-menu-action"
              >
                Nach oben
              </button>
              <button
                type="button"
                data-row-action="menu-down"
                aria-disabled={!canMoveDown ? "true" : undefined}
                data-disabled={!canMoveDown ? "" : undefined}
                onClick={() => {
                  if (!canMoveDown) return;
                  moveTopLevelItemWithFocus(store, item.id, 1, "trigger");
                }}
                className="lists-item-menu-action"
              >
                Nach unten
              </button>
            </>
          ) : null}
          <button
            type="button"
            data-row-action="menu-move"
            onClick={moveToList}
            className="lists-item-menu-action"
          >
            In Liste verschieben
          </button>
          <button
            type="button"
            data-row-action="delete"
            onClick={() =>
              deleteTopLevelItemWithFocus(store, item.id, (removed) =>
                registerExit?.([removed]),
              )
            }
            className="lists-item-menu-action lists-item-menu-action-danger"
          >
            Löschen
          </button>
        </div>
      ) : null}
      </div>
    </TooltipGroup>
  );
});
