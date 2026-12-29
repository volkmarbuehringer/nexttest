"use client";

import { useEffect, useRef, type KeyboardEvent } from "react";
import type { ListTarget } from "@/lib/lists-api";
import { UNTITLED_LIST_LABEL } from "@/lib/list-types";
import type { ListsSnapshot, ListsStore } from "@/lib/lists-store";

function targetLabel(target: ListTarget): string {
  return (
    target.title.trim() ||
    target.description.trim() ||
    `${UNTITLED_LIST_LABEL} (#${target.id})`
  );
}

export function ListsTargetPicker({
  store,
  snapshot,
}: {
  store: ListsStore;
  snapshot: ListsSnapshot;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const picker = snapshot.picker;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return undefined;
    const previous =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!dialog.open) dialog.showModal();
    searchRef.current?.focus();
    return () => {
      const active = document.activeElement;
      if (dialog.open) dialog.close();
      if (
        previous &&
        previous.isConnected &&
        (active === null ||
          active === document.body ||
          active === dialog ||
          dialog.contains(active))
      ) {
        previous.focus();
      }
    };
  }, []);

  if (!picker) return null;
  const title =
    picker.purpose === "copy"
      ? "In Liste kopieren"
      : picker.purpose === "move"
        ? "In Liste verschieben"
        : "Liste einfügen";

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const buttons = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>("[data-target-option]"),
    );
    if (buttons.length === 0) return;
    event.preventDefault();
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next =
      event.key === "ArrowDown"
        ? index < 0
          ? 0
          : Math.min(buttons.length - 1, index + 1)
        : index < 0
          ? buttons.length - 1
          : Math.max(0, index - 1);
    buttons[next]?.focus();
  };

  return (
    <dialog
      ref={dialogRef}
      data-target-picker-overlay=""
      aria-labelledby="target-picker-title"
      className="m-auto w-[min(32rem,calc(100vw-2rem))] rounded-2xl border border-border bg-surface p-0 text-foreground shadow-xl backdrop:bg-black/40"
      onCancel={(event) => {
        event.preventDefault();
        store.closeTargetPicker();
      }}
      onClose={() => {
        if (store.getSnapshot().picker !== null) store.closeTargetPicker();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) store.closeTargetPicker();
      }}
    >
      <div
        data-target-picker-dialog=""
        className="flex flex-col gap-3 p-4"
        onKeyDown={handleKeyDown}
      >
        <div className="flex items-start justify-between gap-2">
          <h2 id="target-picker-title" className="text-base font-semibold">
            {title}
          </h2>
          <button
            type="button"
            data-target-picker-close=""
            aria-label="Ziel-Liste schließen"
            title="Schließen"
            onClick={() => store.closeTargetPicker()}
            className="inline-flex size-10 shrink-0 items-center justify-center rounded-lg text-muted transition-colors hover:bg-surface-muted hover:text-foreground"
          >
            ✕
          </button>
        </div>
        <p className="text-xs text-muted" data-target-picker-count="">
          {picker.purpose === "insert"
            ? "Liste suchen, die als Kopie in diese Liste eingefügt wird:"
            : `${picker.itemIds.length} ${
                picker.itemIds.length === 1 ? "Element" : "Elemente"
              } ausgewählt. Ziel-Liste suchen:`}
        </p>
        <input
          ref={searchRef}
          type="search"
          data-target-picker-search=""
          placeholder="Liste suchen…"
          aria-label="Ziel-Liste suchen"
          value={snapshot.pickerQuery}
          onChange={(event) => store.setPickerQuery(event.target.value)}
          className="min-h-10 w-full rounded-lg border border-border bg-background px-3 text-sm outline-none transition-colors focus:border-accent"
        />
        {snapshot.pickerError !== "" ? (
          <div
            role="alert"
            data-target-picker-error=""
            className="flex flex-wrap items-center gap-2 rounded-lg border border-danger bg-danger-surface px-3 py-2 text-xs text-danger"
          >
            <span className="min-w-0 flex-1">{snapshot.pickerError}</span>
            <button
              type="button"
              onClick={() => store.retryTargetSearch()}
              className="inline-flex min-h-8 items-center rounded-lg border border-border bg-background px-2 text-xs font-medium text-foreground transition-colors hover:bg-surface-muted"
            >
              Erneut versuchen
            </button>
          </div>
        ) : snapshot.pickerLoading ? (
          <p role="status" data-target-picker-loading="" className="py-2 text-sm text-muted">
            Listen werden geladen…
          </p>
        ) : snapshot.pickerResults.length === 0 ? (
          <p data-target-picker-empty="" className="py-2 text-sm text-muted">
            Keine Listen gefunden.
          </p>
        ) : (
          <div
            data-target-picker-results=""
            role="group"
            aria-label="Ziel-Listen"
            className="flex max-h-72 flex-col gap-1 overflow-auto"
          >
            {snapshot.pickerResults.map((target) => {
              const label = targetLabel(target);
              return (
                <button
                  key={target.id}
                  type="button"
                  data-target-option={target.id}
                  title={`${label} – ${target.count} Einträge`}
                  onClick={() => store.selectTarget(target)}
                  className="flex min-h-11 w-full items-center justify-between gap-2 rounded-lg border border-border bg-background px-3 text-left text-sm transition-colors hover:bg-surface-muted"
                >
                  <span className="min-w-0 truncate font-medium">{label}</span>
                  <span className="shrink-0 text-xs text-muted tabular-nums">
                    {target.doneCount}/{target.count}
                  </span>
                </button>
              );
            })}
          </div>
        )}
        {snapshot.pickerHasMore && !snapshot.pickerLoading && snapshot.pickerError === "" ? (
          <p className="text-xs text-muted">Weitere Listen vorhanden – Suche eingrenzen.</p>
        ) : null}
        <p className="text-xs text-muted">
          Pfeiltasten wechseln, Enter wählt, Esc schließt.
        </p>
      </div>
    </dialog>
  );
}
