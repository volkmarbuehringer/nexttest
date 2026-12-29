"use client";

import { memo } from "react";
import type { ListItem } from "@/lib/list-types";
import { isNestedListItem } from "@/lib/lists-state";
import type { ListsStore } from "@/lib/lists-store";

export interface ListsItemRowProps {
  item: ListItem;
  store: ListsStore;
  editing: boolean;
  editLabel: string | undefined;
}

const ROW_ACTION_CLASS =
  "inline-flex size-11 items-center justify-center rounded-lg text-muted transition-colors hover:bg-surface-muted hover:text-foreground";

export const ListsItemRow = memo(function ListsItemRow({
  item,
  store,
  editing,
  editLabel,
}: ListsItemRowProps) {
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
        className="flex flex-wrap items-center gap-2 px-3 py-2.5 text-sm"
      >
        <span aria-hidden="true" className="text-muted">
          ▤
        </span>
        <span className="min-w-0 flex-1 truncate font-medium">
          {item.label || "Unbenannte Liste"}
        </span>
        <span className="rounded-full bg-surface-muted px-2 py-0.5 text-xs text-muted">
          Liste · {children.length} {children.length === 1 ? "Eintrag" : "Einträge"}
          {doneCount > 0 ? ` · ${doneCount} erledigt` : ""}
        </span>
      </div>
    );
  }

  const done = item.done === true;

  return (
    <div
      role="listitem"
      data-item-id={item.id}
      className="flex flex-wrap items-start gap-2 px-3 py-2"
    >
      <input
        type="checkbox"
        data-done-item={item.id}
        checked={done}
        onChange={() => store.toggleItem(item.id)}
        aria-label={done ? "Als offen markieren" : "Als erledigt markieren"}
        title={done ? "Als offen markieren" : "Als erledigt markieren"}
        className="mt-3 size-4 shrink-0"
      />
      {editing ? (
        <div className="flex min-w-0 flex-1 flex-col gap-2 pt-1">
          <textarea
            autoFocus
            value={editLabel ?? ""}
            onChange={(event) => store.setEditLabel(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                store.cancelEdit();
              } else if (event.key === "Enter" && !event.shiftKey) {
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
      ) : (
        <>
          <span
            className={`min-w-0 flex-1 self-center whitespace-pre-wrap break-words text-sm ${
              done ? "text-muted line-through" : ""
            }`}
          >
            {item.label}
          </span>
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
