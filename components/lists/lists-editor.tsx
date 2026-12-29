"use client";

import { ListsItemRow } from "@/components/lists/lists-item-row";
import { isListsDirty, type ListsSnapshot, type ListsStore } from "@/lib/lists-store";
import { UNTITLED_LIST_LABEL } from "@/lib/list-types";

const SECONDARY_BUTTON =
  "inline-flex min-h-10 items-center justify-center rounded-lg border border-border bg-background px-3 text-sm font-medium transition-colors hover:bg-surface-muted disabled:cursor-not-allowed disabled:opacity-50";

const BANNER_BUTTON =
  "inline-flex min-h-9 items-center justify-center rounded-lg border border-border bg-background px-2.5 text-xs font-medium transition-colors hover:bg-surface-muted disabled:cursor-not-allowed disabled:opacity-50";

const BANNER = "mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-border px-3 py-2.5 text-sm";

function saveStatusLabel(snapshot: ListsSnapshot): string {
  if (snapshot.activeListId === null && snapshot.saveStatus === "saved") return "Nicht gespeichert";
  switch (snapshot.saveStatus) {
    case "saved":
      return "Gespeichert";
    case "saving":
      return "Speichern…";
    case "dirty":
      return "Ungespeichert";
    default:
      return "Fehler";
  }
}

function saveStatusClass(snapshot: ListsSnapshot): string {
  switch (snapshot.saveStatus) {
    case "saved":
      return "text-muted";
    case "saving":
      return "text-foreground/70";
    case "dirty":
      return "text-warning";
    default:
      return "text-danger";
  }
}

export function ListsEditor({
  store,
  snapshot,
}: {
  store: ListsStore;
  snapshot: ListsSnapshot;
}) {
  if (snapshot.loadingList) {
    return (
      <section
        data-loading-list=""
        role="status"
        aria-live="polite"
        className="flex min-h-72 flex-col gap-4 rounded-2xl border border-border bg-surface p-4 shadow-sm sm:p-6"
      >
        <span className="sr-only">Liste wird geladen…</span>
        {[0, 1, 2].map((row) => (
          <span
            key={row}
            aria-hidden="true"
            className={`block rounded-lg bg-surface-muted motion-safe:animate-pulse ${
              row === 0 ? "h-8 w-3/5" : "h-12 w-full"
            }`}
          />
        ))}
      </section>
    );
  }

  const dirty = isListsDirty(snapshot);
  const saving = snapshot.saveStatus === "saving";
  const totalCount = snapshot.items.length;
  const doneCount = snapshot.items.filter((item) => item.done === true).length;
  const contextLabel =
    snapshot.activeListId === null
      ? "Neue Liste"
      : snapshot.title.trim()
        ? "Liste"
        : UNTITLED_LIST_LABEL;

  return (
    <section
      data-lists-ready="true"
      data-lists-active-id={
        snapshot.activeListId === null ? undefined : String(snapshot.activeListId)
      }
      className="rounded-2xl border border-border bg-surface p-4 shadow-sm sm:p-6"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-start sm:justify-between">
        <div className="w-full min-w-0 sm:flex-1">
          <span
            data-list-context=""
            className="text-xs font-semibold uppercase tracking-[0.18em] text-muted"
          >
            {contextLabel}
          </span>
          <h1 className="mt-1">
            <label className="sr-only" htmlFor="lists-title">
              Titel der Liste
            </label>
            <input
              id="lists-title"
              type="text"
              value={snapshot.title}
              onChange={(event) => store.setTitle(event.target.value)}
              onBlur={() => store.blurEditorField()}
              placeholder={
                snapshot.activeListId === null
                  ? "Kurzer Titel für diese Liste…"
                  : "Titel der Liste…"
              }
              maxLength={200}
              className="w-full rounded-lg border border-transparent bg-transparent px-1 py-0.5 text-2xl font-semibold tracking-tight outline-none transition-colors hover:border-border focus:border-accent sm:text-3xl"
            />
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2 sm:justify-end">
          {snapshot.activeListId === null ? (
            <button
              type="button"
              onClick={() => void store.create()}
              disabled={saving}
              className="inline-flex min-h-10 items-center justify-center rounded-lg bg-accent px-4 text-sm font-semibold text-accent-foreground transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-50"
            >
              {saving ? "Speichert…" : "+ Liste hinzufügen"}
            </button>
          ) : (
            <>
              {dirty ? (
                <button
                  type="button"
                  onClick={() => store.discardChanges()}
                  disabled={saving}
                  title="Ungespeicherte Änderungen verwerfen"
                  className={SECONDARY_BUTTON}
                >
                  ↶ Verwerfen
                </button>
              ) : null}
              <button
                type="button"
                data-manual-save=""
                onClick={() => void store.flushNow()}
                disabled={!dirty || saving}
                title="Jetzt speichern — Änderungen werden sonst automatisch gespeichert"
                className={SECONDARY_BUTTON}
              >
                Speichern
              </button>
            </>
          )}
          {snapshot.saveError !== "" ? (
            <button
              type="button"
              data-save-status-retry=""
              onClick={() => store.retrySave()}
              title={snapshot.saveError}
              aria-label={`Speichern fehlgeschlagen: ${snapshot.saveError}. Erneut versuchen`}
              className={`inline-flex min-h-9 items-center rounded-full bg-surface-muted px-3 text-xs font-semibold ${saveStatusClass(snapshot)}`}
            >
              Fehler – Erneut versuchen
            </button>
          ) : (
            <span
              role="status"
              data-save-status=""
              aria-live="polite"
              title="Speicherstatus dieser Liste"
              className={`inline-flex min-h-9 items-center rounded-full bg-surface-muted px-3 text-xs font-semibold ${saveStatusClass(snapshot)}`}
            >
              {saveStatusLabel(snapshot)}
            </span>
          )}
        </div>
      </div>

      <div className="mt-4">
        <div aria-live="polite" className="sr-only">
          <span key={snapshot.announcementSeq}>{snapshot.announcement}</span>
        </div>

        {snapshot.loadError !== "" ? (
          <div role="alert" className={`${BANNER} bg-danger-surface text-danger`}>
            <span className="min-w-0 flex-1">{snapshot.loadError}</span>
            {snapshot.failedLoadId !== null ? (
              <button
                type="button"
                onClick={() => store.retryLoad()}
                className={BANNER_BUTTON}
              >
                Erneut versuchen
              </button>
            ) : null}
          </div>
        ) : null}

        {snapshot.conflict !== null ? (
          <div role="alert" className={`${BANNER} bg-danger-surface text-danger`}>
            <span className="min-w-0 flex-1">
              Die Liste wurde in einem anderen Tab geändert.
            </span>
            <button
              type="button"
              onClick={() => store.reloadFromServer()}
              className={BANNER_BUTTON}
            >
              Verwerfen &amp; neu laden
            </button>
            <button
              type="button"
              onClick={() => store.forceOverwrite()}
              className="inline-flex min-h-9 items-center justify-center rounded-lg bg-danger px-2.5 text-xs font-semibold text-background transition-colors hover:opacity-90"
            >
              Trotzdem speichern
            </button>
          </div>
        ) : null}

        {snapshot.saveError !== "" ? (
          <div
            role="alert"
            data-save-error-banner=""
            className={`${BANNER} bg-danger-surface text-danger`}
          >
            <span className="min-w-0 flex-1">{snapshot.saveError}</span>
            <button
              type="button"
              data-save-retry=""
              onClick={() => store.retrySave()}
              className={BANNER_BUTTON}
            >
              Erneut versuchen
            </button>
            <button
              type="button"
              onClick={() => store.dismissSaveError()}
              aria-label="Fehlermeldung schließen"
              title="Schließen"
              className={BANNER_BUTTON}
            >
              ×
            </button>
          </div>
        ) : null}

        {snapshot.offline ? (
          <div role="status" data-offline-banner="" className={`${BANNER} bg-warning-surface text-warning`}>
            <span className="min-w-0 flex-1">
              Offline — Änderungen werden gespeichert, sobald die Verbindung wieder da ist.
            </span>
          </div>
        ) : null}

        {snapshot.draftRestored && snapshot.activeListId === null ? (
          <div className={`${BANNER} bg-surface-muted`}>
            <span className="min-w-0 flex-1">
              Ein ungespeicherter Entwurf wurde wiederhergestellt.
            </span>
            <button
              type="button"
              onClick={() => store.discardDraft()}
              className={BANNER_BUTTON}
            >
              Entwurf verwerfen
            </button>
          </div>
        ) : null}

        {snapshot.undoItem !== null ? (
          <div className={`${BANNER} bg-surface-muted`}>
            <span className="min-w-0 flex-1">
              {snapshot.undoItem.kind === "clear"
                ? "Alle Elemente gelöscht."
                : snapshot.undoItem.kind === "clearDone"
                  ? "Erledigte Elemente gelöscht."
                  : snapshot.undoItem.kind === "deleteSelected"
                    ? "Ausgewählte Elemente gelöscht."
                    : snapshot.undoItem.kind === "bulkDone"
                      ? "Auswahl als erledigt markiert."
                      : snapshot.undoItem.kind === "bulkOpen"
                        ? "Auswahl als offen markiert."
                        : "Element gelöscht."}
            </span>
            <button
              type="button"
              onClick={() => store.undoItemChange()}
              title="Rückgängig"
              className={BANNER_BUTTON}
            >
              ↶ Rückgängig
            </button>
          </div>
        ) : null}

        {snapshot.activeListId === null ? (
          <p className="mb-3 text-xs text-muted">
            {!snapshot.title.trim() && !snapshot.description.trim()
              ? "Gib deiner Liste einen Titel oder eine Beschreibung."
              : "Bereit — klicke auf „+ Liste hinzufügen“, um die Liste zu speichern."}
          </p>
        ) : null}

        <div className="mb-4">
          {snapshot.descriptionOpen ? (
            <>
              <div className="mb-1 flex items-center justify-between gap-2">
                <label
                  className="text-xs font-semibold uppercase tracking-[0.14em] text-muted"
                  htmlFor="lists-description"
                >
                  Beschreibung
                </label>
                <button
                  type="button"
                  onClick={() => store.setDescriptionOpen(false)}
                  aria-label="Beschreibung ausblenden"
                  title="Beschreibung ausblenden"
                  className="inline-flex size-10 items-center justify-center rounded-lg text-muted transition-colors hover:bg-surface-muted hover:text-foreground"
                >
                  −
                </button>
              </div>
              <textarea
                id="lists-description"
                rows={2}
                wrap="soft"
                maxLength={500}
                value={snapshot.description}
                onChange={(event) => store.setDescription(event.target.value)}
                onBlur={() => store.blurEditorField()}
                placeholder="Beschreibung für diese Liste eingeben…"
                className="min-h-16 w-full resize-y rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none transition-colors focus:border-accent"
              />
            </>
          ) : (
            <button
              type="button"
              data-lists-description-toggle=""
              onClick={() => store.setDescriptionOpen(true)}
              className="text-sm font-medium text-accent underline-offset-2 hover:underline"
            >
              {snapshot.description.trim()
                ? "Beschreibung bearbeiten"
                : "+ Beschreibung hinzufügen"}
            </button>
          )}
        </div>

        <div className="mb-4 flex flex-wrap items-center gap-2">
          <textarea
            rows={1}
            wrap="soft"
            maxLength={2000}
            value={snapshot.newItemLabel}
            onChange={(event) => store.setNewItemLabel(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                store.addItem();
              }
            }}
            placeholder="Neues Element eingeben…"
            aria-label="Neues Element"
            className="min-h-10 min-w-0 flex-[1_1_220px] resize-y rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none transition-colors focus:border-accent"
          />
          <button
            type="button"
            onClick={() => store.addItem()}
            className="inline-flex min-h-10 shrink-0 items-center justify-center rounded-lg bg-accent px-4 text-sm font-semibold text-accent-foreground transition-colors hover:bg-accent-hover"
          >
            + Element hinzufügen
          </button>
        </div>

        <div className="overflow-hidden rounded-xl border border-border">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2">
            <h2 className="text-xs font-semibold uppercase tracking-[0.14em] text-muted">
              Elemente
            </h2>
            <span className="text-xs text-muted tabular-nums">
              {totalCount > 0
                ? `${doneCount} von ${totalCount} erledigt`
                : "0 Einträge"}
            </span>
          </div>
          {totalCount === 0 ? (
            <p className="px-3 py-10 text-center text-sm text-muted">
              Noch keine Elemente. Füge oben eines hinzu.
            </p>
          ) : (
            <div role="list" className="divide-y divide-border">
              {snapshot.items.map((item) => {
                const editing = snapshot.editingItemId === item.id;
                return (
                  <ListsItemRow
                    key={item.id}
                    item={item}
                    store={store}
                    editing={editing}
                    editLabel={editing ? snapshot.editLabel : undefined}
                  />
                );
              })}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
