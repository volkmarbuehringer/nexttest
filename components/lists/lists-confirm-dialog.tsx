"use client";

import { useEffect, useRef } from "react";
import { useListsExitRegistrar } from "@/components/lists/lists-row-exit";
import type { ListsStore } from "@/lib/lists-store";

export function ListsConfirmDialog({ store }: { store: ListsStore }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const registerExit = useListsExitRegistrar();
  const confirm = store.getSnapshot().confirmDialog;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return undefined;
    if (!dialog.open) dialog.showModal();
    return () => {
      if (dialog.open) dialog.close();
    };
  }, []);

  if (!confirm) return null;
  return (
    <dialog
      ref={dialogRef}
      data-confirm-dialog=""
      aria-labelledby="lists-confirm-title"
      aria-describedby="lists-confirm-message"
      className="m-auto w-[min(28rem,calc(100vw-2rem))] rounded-2xl border border-border bg-surface p-0 text-foreground shadow-xl backdrop:bg-overlay"
      onCancel={(event) => {
        event.preventDefault();
        store.cancelConfirm();
      }}
      onClose={() => {
        if (store.getSnapshot().confirmDialog !== null) store.cancelConfirm();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) store.cancelConfirm();
      }}
    >
      <div className="flex flex-col gap-3 p-4">
        <h2 id="lists-confirm-title" className="text-base font-semibold">
          {confirm.title}
        </h2>
        <p id="lists-confirm-message" className="text-sm text-muted">
          {confirm.message}
        </p>
        <div className="flex justify-end gap-2">
          <button
            type="button"
            data-confirm-cancel=""
            onClick={() => store.cancelConfirm()}
            autoFocus
            className="inline-flex min-h-10 items-center justify-center rounded-lg border border-control bg-background px-3 text-sm font-medium transition-colors hover:bg-surface-muted"
          >
            Abbrechen
          </button>
          <button
            type="button"
            data-confirm-accept=""
            onClick={() => {
              if (confirm && confirm.action.kind === "clearAll") {
                registerExit?.(store.getSnapshot().items);
              }
              store.resolveConfirm(true);
            }}
            className="inline-flex min-h-10 items-center justify-center rounded-lg bg-danger px-3 text-sm font-semibold text-danger-foreground transition-colors hover:opacity-90"
          >
            {confirm.confirmLabel}
          </button>
        </div>
      </div>
    </dialog>
  );
}
