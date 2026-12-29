"use client";

import { useEffect, useRef } from "react";
import type { ListsStore } from "@/lib/lists-store";

const SHORTCUTS: Array<[string, string]> = [
  ["Enter / Leertaste", "Element aufnehmen bzw. ablegen (Greifmodus)"],
  ["↑ / ↓", "Fokus bewegen; beim Greifen das Element verschieben"],
  ["Strg/Cmd + ↑↓", "Element direkt verschieben"],
  ["Esc", "Greifen abbrechen oder Dialog schließen"],
  ["Strg/Cmd + Z", "Letzte Aktion rückgängig (außerhalb von Eingabefeldern)"],
  ["Doppelklick", "Elementtext bearbeiten (oder Stift-Symbol)"],
  ["?", "Diese Hilfe öffnen"],
];

export function ListsHelpDialog({ store }: { store: ListsStore }) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return undefined;
    const previous =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!dialog.open) dialog.showModal();
    // Keep the source focus contract: opening lands on the close button.
    dialog.querySelector<HTMLElement>("[data-help-close]")?.focus();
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

  return (
    <dialog
      ref={dialogRef}
      id="lists-help-dialog"
      data-help-overlay=""
      aria-labelledby="lists-help-title"
      className="m-auto w-[min(34rem,calc(100vw-2rem))] rounded-2xl border border-border bg-surface p-0 text-foreground shadow-xl backdrop:bg-black/40"
      onCancel={(event) => {
        event.preventDefault();
        store.closeHelp();
      }}
      onClose={() => {
        if (store.getSnapshot().helpOpen) store.closeHelp();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) store.closeHelp();
      }}
    >
      <div data-help-dialog="" className="flex flex-col gap-3 p-4">
        <div className="flex items-start justify-between gap-2">
          <h2 id="lists-help-title" className="text-base font-semibold">
            Tastatur & Maus
          </h2>
          <button
            type="button"
            data-help-close=""
            aria-label="Hilfe schließen"
            title="Schließen"
            onClick={() => store.closeHelp()}
            className="inline-flex size-10 shrink-0 items-center justify-center rounded-lg text-muted transition-colors hover:bg-surface-muted hover:text-foreground"
          >
            ✕
          </button>
        </div>
        <ul className="m-0 flex list-none flex-col gap-2 p-0 text-sm">
          {SHORTCUTS.map(([keys, label]) => (
            <li key={keys} className="flex flex-wrap items-baseline gap-2">
              <kbd className="rounded-md border border-border bg-surface-muted px-1.5 py-0.5 font-mono text-xs">
                {keys}
              </kbd>
              <span className="min-w-0 flex-1 text-muted">{label}</span>
            </li>
          ))}
        </ul>
        <p className="text-xs text-muted">
          Der Greifmodus bleibt aktiv, bis du Enter/Leertaste drückst oder Esc abbrichst.
        </p>
      </div>
    </dialog>
  );
}
