"use client";

import { useState } from "react";
import { ListsItemMeta } from "@/components/lists/lists-meta";
import { Tooltip } from "@/components/lists/lists-tooltip";
import {
  deleteNestedItemWithFocus,
  moveNestedItemWithFocus,
} from "@/components/lists/lists-row-menu";
import { MAX_LIST_NESTING_DEPTH, UNTITLED_LIST_LABEL, type ListItem } from "@/lib/list-types";
import { isNestedListItem } from "@/lib/lists-state";
import type { ListsStore } from "@/lib/lists-store";

function releaseHostRowDrag(element: HTMLElement, draggable: boolean): void {
  const row = element.closest<HTMLElement>("[data-item-id]");
  if (row) row.draggable = draggable;
}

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
        onPointerDown={(event) => releaseHostRowDrag(event.currentTarget, false)}
        onFocus={(event) => releaseHostRowDrag(event.currentTarget, false)}
        onBlur={(event) => {
          const row = event.currentTarget.closest<HTMLElement>("[data-item-id]");
          if (row && !row.querySelector("[data-nested-edit-input]")) {
            row.draggable = true;
          }
        }}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            submit();
          }
        }}
        className="min-h-9 min-w-0 flex-[1_1_160px] resize-y rounded-lg border border-control bg-background px-2 py-1.5 text-sm transition-colors focus:border-accent"
      />
      <button
        type="button"
        draggable={false}
        data-nested-add-item={parentId}
        aria-label={`Element zu ${label} hinzufügen`}
        onClick={submit}
        className="inline-flex min-h-9 shrink-0 items-center justify-center rounded-lg border border-control bg-background px-2.5 text-xs font-semibold transition-colors hover:bg-surface-muted"
      >
        + Eintrag
      </button>
    </div>
  );
}

interface NestedMenuButtonProps {
  child: ListItem;
  index: number;
  total: number;
  menuOpen: boolean;
  store: ListsStore;
}

function NestedRowMenu({ child, index, total, menuOpen, store }: NestedMenuButtonProps) {
  if (!child.id) return null;
  const label = child.label || UNTITLED_LIST_LABEL;
  const id = child.id;
  const isContainer = isNestedListItem(child);
  return (
    <>
      <Tooltip
        label="Weitere Aktionen"
        type="button"
        draggable={false}
        data-nested-item-menu-button={id}
        aria-label={`Weitere Aktionen für ${label}`}
        aria-expanded={menuOpen}
        aria-controls={`nested-item-menu-${id}`}
        onClick={() => store.toggleItemMenu(id)}
        className="lists-nested-item-menu-button"
      >
        ⋯
      </Tooltip>
      {menuOpen ? (
        <div
          id={`nested-item-menu-${id}`}
          draggable={false}
          data-nested-item-menu={id}
          role="group"
          aria-label="Element-Aktionen"
          className="lists-nested-item-menu"
        >
          {!isContainer ? (
            <button
              type="button"
              data-nested-row-action="edit"
              onClick={() => {
                store.closeItemMenu();
                store.startNestedEdit(id);
              }}
              className="lists-nested-item-menu-action"
            >
              Bearbeiten
            </button>
          ) : null}
          <button
            type="button"
            data-nested-row-action="up"
            aria-disabled={index === 0 ? "true" : undefined}
            data-disabled={index === 0 ? "" : undefined}
            onClick={() => {
              if (index === 0) return;
              moveNestedItemWithFocus(store, id, -1);
            }}
            className="lists-nested-item-menu-action"
          >
            Nach oben
          </button>
          <button
            type="button"
            data-nested-row-action="down"
            aria-disabled={index === total - 1 ? "true" : undefined}
            data-disabled={index === total - 1 ? "" : undefined}
            onClick={() => {
              if (index === total - 1) return;
              moveNestedItemWithFocus(store, id, 1);
            }}
            className="lists-nested-item-menu-action"
          >
            Nach unten
          </button>
          <button
            type="button"
            data-nested-row-action="delete"
            onClick={() => deleteNestedItemWithFocus(store, id)}
            className="lists-nested-item-menu-action lists-nested-item-menu-action-danger"
          >
            Löschen
          </button>
        </div>
      ) : null}
    </>
  );
}

interface ListsNestedListProps {
  parentId: string;
  parentLabel: string;
  items: ListItem[];
  depth: number;
  store: ListsStore;
  editingNestedId: string | null;
  nestedEditText: string;
  openItemMenuId?: string | null;
}

export function ListsNestedList({
  parentId,
  parentLabel,
  items,
  depth,
  store,
  editingNestedId,
  nestedEditText,
  openItemMenuId = null,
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
              const menuOpen = Boolean(child.id) && openItemMenuId === child.id;
              return (
                <li
                  key={key}
                  data-nested-list-item={child.id || undefined}
                  className="flex flex-wrap items-start gap-1 px-1.5 py-1"
                >
                  <span
                    aria-hidden="true"
                    className="lists-nested-list-marker mt-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded-md border border-border bg-surface-muted text-xs text-muted"
                  >
                    ▤
                  </span>
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="break-words text-sm font-semibold">
                      {child.label || UNTITLED_LIST_LABEL}
                    </span>
                    <ListsNestedList
                      parentId={child.id}
                      parentLabel={child.label}
                      items={child.items ?? []}
                      depth={depth + 1}
                      store={store}
                      editingNestedId={editingNestedId}
                      nestedEditText={nestedEditText}
                      openItemMenuId={openItemMenuId}
                    />
                  </div>
                  <NestedRowMenu
                    child={child}
                    index={index}
                    total={items.length}
                    menuOpen={menuOpen}
                    store={store}
                  />
                </li>
              );
            }
            const nestedEditing = Boolean(child.id) && editingNestedId === child.id;
            const done = child.done === true;
            const childLabel = child.label || UNTITLED_LIST_LABEL;
            const menuOpen =
              !nestedEditing && Boolean(child.id) && openItemMenuId === child.id;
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
                  aria-label={
                    done
                      ? `${childLabel} als offen markieren`
                      : `${childLabel} als erledigt markieren`
                  }
                  title={done ? "Als offen markieren" : "Als erledigt markieren"}
                  className="lists-nested-done-checkbox mt-0.5 shrink-0"
                />
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  {nestedEditing ? (
                    <div className="flex w-full flex-col gap-1">
                      <textarea
                        draggable={false}
                        data-nested-edit-input={child.id}
                        aria-label={`Name für ${child.label}`}
                        autoFocus
                        rows={2}
                        maxLength={2000}
                        wrap="soft"
                        value={nestedEditText}
                        onChange={(event) => store.setNestedEditText(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.nativeEvent.isComposing) return;
                          if (event.key === "Escape") {
                            event.preventDefault();
                            store.cancelNestedEdit();
                          } else if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
                            event.preventDefault();
                            store.saveNestedEdit();
                          }
                        }}
                        className="min-h-10 w-full resize-y rounded-lg border border-control bg-background px-2 py-1.5 text-sm focus:border-accent"
                      />
                      <div className="flex justify-end gap-1">
                        <button
                          type="button"
                          draggable={false}
                          data-nested-edit-action="cancel"
                          onClick={() => store.cancelNestedEdit()}
                          className="min-h-8 rounded-lg border border-control bg-background px-2 text-xs font-medium transition-colors hover:bg-surface-muted"
                        >
                          Abbrechen
                        </button>
                        <button
                          type="button"
                          draggable={false}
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
                        onDoubleClick={() => {
                          if (!child.id) return;
                          store.closeItemMenu();
                          store.startNestedEdit(child.id);
                        }}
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
                  <NestedRowMenu
                    child={child}
                    index={index}
                    total={items.length}
                    menuOpen={menuOpen}
                    store={store}
                  />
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
