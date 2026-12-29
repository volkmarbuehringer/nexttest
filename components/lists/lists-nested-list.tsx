"use client";

import { useState } from "react";
import { ListsItemMeta } from "@/components/lists/lists-meta";
import { MAX_LIST_NESTING_DEPTH, UNTITLED_LIST_LABEL, type ListItem } from "@/lib/list-types";
import { isNestedListItem } from "@/lib/lists-state";
import type { ListsStore } from "@/lib/lists-store";

const NESTED_ACTION_CLASS =
  "inline-flex size-8 shrink-0 items-center justify-center rounded-md text-xs text-muted transition-colors hover:bg-surface-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40";

function NestedComposer({
  parentId,
  parentLabel,
  depth,
  store,
}: {
  parentId: string;
  parentLabel: string;
  depth: number;
  store: ListsStore;
}) {
  const [value, setValue] = useState("");
  const label = parentLabel.trim() || UNTITLED_LIST_LABEL;
  const submit = (): void => {
    if (store.addNestedItem(parentId, value)) setValue("");
  };
  return (
    <div
      data-nested-composer={parentId}
      className={`flex flex-wrap items-center gap-2 ${
        depth > 0 ? "mt-1" : "mt-2 border-t border-dashed border-border pt-2"
      }`}
    >
      <textarea
        draggable={false}
        data-nested-new-item-input={parentId}
        aria-label={`Neues Element in ${label}`}
        placeholder="Neuer Eintrag…"
        rows={1}
        maxLength={2000}
        wrap="soft"
        value={value}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            submit();
          }
        }}
        className="min-h-9 min-w-0 flex-[1_1_160px] resize-y rounded-lg border border-border bg-background px-2 py-1.5 text-sm outline-none transition-colors focus:border-accent"
      />
      <button
        type="button"
        draggable={false}
        data-nested-add-item={parentId}
        aria-label={`Element zu ${label} hinzufügen`}
        onClick={submit}
        className="inline-flex min-h-9 shrink-0 items-center justify-center rounded-lg border border-border bg-background px-2.5 text-xs font-semibold transition-colors hover:bg-surface-muted"
      >
        + Eintrag
      </button>
    </div>
  );
}

export interface ListsNestedListProps {
  parentId: string;
  parentLabel: string;
  items: ListItem[];
  depth: number;
  store: ListsStore;
  editingNestedId: string | null;
  nestedEditText: string;
}

export function ListsNestedList({
  parentId,
  parentLabel,
  items,
  depth,
  store,
  editingNestedId,
  nestedEditText,
}: ListsNestedListProps) {
  const showComposer = depth < MAX_LIST_NESTING_DEPTH;
  const blockClass =
    depth === 0
      ? "mt-2 w-full rounded-xl border border-border border-l-[3px] border-l-accent bg-background p-2 shadow-sm"
      : "mt-1 ml-0.5 min-w-0 border-l-2 border-l-border pl-3";
  return (
    <div data-nested-list="" className={blockClass}>
      {items.length === 0 ? (
        <p className="px-1 py-2 text-xs italic text-muted">Keine Einträge</p>
      ) : (
        <ul className="flex flex-col gap-0.5">
          {items.map((child, index) => {
            const key = child.id || `nested-${index}`;
            if (isNestedListItem(child)) {
              return (
                <li
                  key={key}
                  data-nested-list-item={child.id || undefined}
                  className="flex flex-wrap items-start gap-1 px-1.5 py-1"
                >
                  <span
                    aria-hidden="true"
                    className="mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-md border border-border bg-surface-muted text-[10px] text-muted"
                  >
                    ▤
                  </span>
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="break-words text-sm font-semibold">
                      {child.label || "Unbenannte Liste"}
                    </span>
                    <ListsNestedList
                      parentId={child.id}
                      parentLabel={child.label}
                      items={child.items ?? []}
                      depth={depth + 1}
                      store={store}
                      editingNestedId={editingNestedId}
                      nestedEditText={nestedEditText}
                    />
                  </div>
                  <div className="flex shrink-0 items-center gap-0.5">
                    <button
                      type="button"
                      data-nested-row-action="up"
                      disabled={index === 0}
                      aria-label="Nach oben"
                      title="Nach oben"
                      onClick={() => store.moveNestedItem(child.id, -1)}
                      className={NESTED_ACTION_CLASS}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      data-nested-row-action="down"
                      disabled={index === items.length - 1}
                      aria-label="Nach unten"
                      title="Nach unten"
                      onClick={() => store.moveNestedItem(child.id, 1)}
                      className={NESTED_ACTION_CLASS}
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      data-nested-row-action="delete"
                      aria-label="Löschen"
                      title="Löschen"
                      onClick={() => store.deleteNestedItem(child.id)}
                      className="inline-flex size-8 shrink-0 items-center justify-center rounded-md text-xs text-muted transition-colors hover:bg-danger-surface hover:text-danger"
                    >
                      ✕
                    </button>
                  </div>
                </li>
              );
            }
            const nestedEditing = Boolean(child.id) && editingNestedId === child.id;
            const done = child.done === true;
            return (
              <li
                key={key}
                data-nested-item={child.id || undefined}
                className="flex flex-wrap items-start gap-1 rounded-lg px-1.5 py-1.5 hover:bg-surface-muted focus-within:bg-surface-muted"
              >
                <input
                  type="checkbox"
                  data-nested-done-item={child.id || undefined}
                  checked={done}
                  disabled={!child.id}
                  onChange={() => store.toggleNestedItem(child.id)}
                  aria-label={done ? "Als offen markieren" : "Als erledigt markieren"}
                  title={done ? "Als offen markieren" : "Als erledigt markieren"}
                  className="mt-0.5 size-4 shrink-0"
                />
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  {nestedEditing ? (
                    <div className="flex w-full flex-col gap-1">
                      <textarea
                        data-nested-edit-input={child.id}
                        aria-label={`Name für ${child.label}`}
                        autoFocus
                        rows={2}
                        maxLength={2000}
                        wrap="soft"
                        value={nestedEditText}
                        onChange={(event) => store.setNestedEditText(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === "Escape") {
                            event.preventDefault();
                            store.cancelNestedEdit();
                          } else if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
                            event.preventDefault();
                            store.saveNestedEdit();
                          }
                        }}
                        className="min-h-10 w-full resize-y rounded-lg border border-border bg-background px-2 py-1.5 text-sm outline-none focus:border-accent"
                      />
                      <div className="flex justify-end gap-1">
                        <button
                          type="button"
                          data-nested-edit-action="cancel"
                          onClick={() => store.cancelNestedEdit()}
                          className="min-h-8 rounded-lg border border-border bg-background px-2 text-xs font-medium transition-colors hover:bg-surface-muted"
                        >
                          Abbrechen
                        </button>
                        <button
                          type="button"
                          data-nested-edit-action="save"
                          onClick={() => store.saveNestedEdit()}
                          className="min-h-8 rounded-lg bg-accent px-2 text-xs font-semibold text-accent-foreground transition-colors hover:bg-accent-hover"
                        >
                          Speichern
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <span
                        title="Doppelklick zum Bearbeiten"
                        onDoubleClick={() => store.startNestedEdit(child.id)}
                        className={`break-words whitespace-pre-wrap text-sm ${
                          done ? "text-muted line-through" : ""
                        }`}
                      >
                        {child.label}
                      </span>
                      <ListsItemMeta item={child} />
                    </>
                  )}
                </div>
                {!nestedEditing ? (
                  <div className="flex shrink-0 items-center gap-0.5">
                    <button
                      type="button"
                      data-nested-row-action="edit"
                      onClick={() => store.startNestedEdit(child.id)}
                      aria-label={`Name für ${child.label} bearbeiten`}
                      title="Bearbeiten"
                      className={NESTED_ACTION_CLASS}
                    >
                      ✎
                    </button>
                    <button
                      type="button"
                      data-nested-row-action="up"
                      disabled={index === 0}
                      onClick={() => store.moveNestedItem(child.id, -1)}
                      aria-label="Nach oben"
                      title="Nach oben"
                      className={NESTED_ACTION_CLASS}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      data-nested-row-action="down"
                      disabled={index === items.length - 1}
                      onClick={() => store.moveNestedItem(child.id, 1)}
                      aria-label="Nach unten"
                      title="Nach unten"
                      className={NESTED_ACTION_CLASS}
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      data-nested-row-action="delete"
                      onClick={() => store.deleteNestedItem(child.id)}
                      aria-label="Löschen"
                      title="Löschen"
                      className="inline-flex size-8 shrink-0 items-center justify-center rounded-md text-xs text-muted transition-colors hover:bg-danger-surface hover:text-danger"
                    >
                      ✕
                    </button>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      {showComposer ? (
        <NestedComposer
          parentId={parentId}
          parentLabel={parentLabel}
          depth={depth}
          store={store}
        />
      ) : null}
    </div>
  );
}
