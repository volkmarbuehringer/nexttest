"use client";

import { memo, useId, useMemo, useState, type KeyboardEvent } from "react";
import { ListsItemMeta } from "@/components/lists/lists-meta";
import { ListsNestedList } from "@/components/lists/lists-nested-list";
import { UNTITLED_LIST_LABEL, type ItemPriority, type ListItem } from "@/lib/list-types";
import {
  currentTagToken,
  isNestedListItem,
  priorityLabel,
  replaceCurrentTag,
} from "@/lib/lists-state";
import type { ListsItemEditDraft, ListsStore } from "@/lib/lists-store";

export interface ListsItemRowProps {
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
}

const ROW_ACTION_CLASS =
  "inline-flex size-11 items-center justify-center rounded-lg text-muted transition-colors hover:bg-surface-muted hover:text-foreground";

const META_FIELD_CLASS =
  "rounded-lg border border-border bg-background px-2 py-1 text-xs outline-none transition-colors focus:border-accent";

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
  };

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-2 pt-1">
      <textarea
        autoFocus
        value={draft.label}
        onChange={(event) => store.setEditLabel(event.target.value)}
        onKeyDown={(event) => {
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
                  type="button"
                  role="option"
                  aria-selected={index === highlight}
                  className={`flex min-h-9 w-full items-center rounded-md px-2 text-left text-xs ${
                    index === highlight ? "bg-surface-muted text-foreground" : "text-muted hover:bg-surface-muted"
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
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => store.saveEdit()}
          className="min-h-10 rounded-lg bg-accent px-3 text-xs font-semibold text-accent-foreground transition-colors hover:bg-accent-hover"
        >
          Speichern
        </button>
        <button
          type="button"
          onClick={() => store.cancelEdit()}
          className="min-h-10 rounded-lg border border-border bg-background px-3 text-xs font-medium transition-colors hover:bg-surface-muted"
        >
          Abbrechen
        </button>
      </div>
    </div>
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
}: ListsItemRowProps) {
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
    <input
      type="checkbox"
      data-select-item={item.id}
      checked={selected}
      onChange={() => store.toggleSelectItem(item.id)}
      aria-label={selected ? "Element von der Auswahl entfernen" : "Element auswählen"}
      title={selected ? "Element von der Auswahl entfernen" : "Element auswählen"}
      className="mt-3 size-4 shrink-0"
    />
  );
  if (isNestedListItem(item)) {
    const children = item.items ?? [];
    const doneCount = children.filter(
      (child) => !isNestedListItem(child) && child.done === true,
    ).length;
    return (
      <div
        role="listitem"
        data-item-id={item.id}
        data-item-kind="list"
        data-grabbed={grabbed ? "" : undefined}
        data-dragging={dragging ? "" : undefined}
        data-drop-indicator={dropIndicator ?? undefined}
        tabIndex={tabIndex}
        draggable={draggable}
        className={`flex flex-wrap items-start gap-2 px-3 py-2.5 text-sm ${interactionClass}`}
      >
        {selectionCheckbox}
        <span
          aria-hidden="true"
          title="Eingefügte Liste"
          className="mt-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded-lg border border-border bg-surface-muted text-xs text-accent"
        >
          ▤
        </span>
        <div className="flex min-w-0 flex-1 flex-col">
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
          />
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => store.deleteItem(item.id)}
            aria-label={`Liste "${item.label || UNTITLED_LIST_LABEL}" löschen`}
            title="Löschen"
            className="inline-flex size-11 items-center justify-center rounded-lg text-muted transition-colors hover:bg-danger-surface hover:text-danger"
          >
            <span aria-hidden="true">✕</span>
          </button>
        </div>
      </div>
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
    <div
      role="listitem"
      data-item-id={item.id}
      data-grabbed={grabbed ? "" : undefined}
      data-dragging={dragging ? "" : undefined}
      data-drop-indicator={dropIndicator ?? undefined}
      tabIndex={tabIndex}
      draggable={draggable}
      className={`flex flex-wrap items-start gap-2 px-3 py-2 ${interactionClass}`}
      onKeyDown={onRowKeyDown}
    >
      {selectionCheckbox}
      <input
        type="checkbox"
        data-done-item={item.id}
        checked={done}
        onChange={() => store.toggleItem(item.id)}
        aria-label={done ? "Als offen markieren" : "Als erledigt markieren"}
        title={done ? "Als offen markieren" : "Als erledigt markieren"}
        className="mt-3 size-4 shrink-0"
      />
      {editDraft ? (
        <ListsItemEditForm store={store} draft={editDraft} tagOptions={tagOptions ?? []} />
      ) : (
        <>
          <div className="flex min-w-0 flex-1 flex-col gap-0.5 self-center">
            <span
              title="Doppelklick zum Bearbeiten"
              onDoubleClick={() => store.startEdit(item.id)}
              className={`min-w-0 self-center whitespace-pre-wrap break-words text-sm ${
                done ? "text-muted line-through" : ""
              }`}
            >
              {item.label}
            </span>
            <ListsItemMeta item={item} onTagClick={(tag) => store.applyTagFilter(tag)} />
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => store.startEdit(item.id)}
              aria-label={`Element "${item.label}" bearbeiten`}
              title="Bearbeiten"
              className={ROW_ACTION_CLASS}
            >
              <span aria-hidden="true">✎</span>
            </button>
            <button
              type="button"
              onClick={() => store.deleteItem(item.id)}
              aria-label={`Element "${item.label}" löschen`}
              title="Löschen"
              className="inline-flex size-11 items-center justify-center rounded-lg text-muted transition-colors hover:bg-danger-surface hover:text-danger"
            >
              <span aria-hidden="true">✕</span>
            </button>
          </div>
        </>
      )}
    </div>
  );
});
