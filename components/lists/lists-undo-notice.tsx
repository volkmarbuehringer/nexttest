"use client";

import {
  useEffect,
  useRef,
  type FocusEvent,
  type FormEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { restoreListAction } from "@/app/lists/actions";
import { HiddenFields } from "@/components/form/hidden-fields";
import { SubmitButton } from "@/components/form/submit-button";
import type { PendingListUndo } from "@/lib/lists-client-types";
import type { ListsStore } from "@/lib/lists-store";
import { LISTS_SIDEBAR_UNDO_WINDOW_MS } from "@/lib/lists-url";
import { listLabel } from "@/lib/list-types";

interface ListsUndoNoticeProps {
  undo: PendingListUndo;
  store: ListsStore;
  undoKey: number;
  returnTo: string;
  restoring: boolean;
}

/**
 * Sidebar undo notice for soft-deleted lists. The restore form is a real
 * Server Action form (works without JS); with JS it uses the JSON API so the
 * notice and sidebar update in place. The countdown pauses on hover/keyboard
 * focus and restarts on leave, like remix3test's notice.
 */
export function ListsUndoNotice({
  undo,
  store,
  undoKey,
  returnTo,
  restoring,
}: ListsUndoNoticeProps) {
  const noticeRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const hoverPausedRef = useRef(false);
  const focusPausedRef = useRef(false);
  const keyboardRef = useRef(false);

  useEffect(() => {
    const notice = noticeRef.current;
    const active = document.activeElement;
    if (active === null || active === document.body) {
      buttonRef.current?.focus({ preventScroll: true });
    }
    const onKeyDown = () => {
      keyboardRef.current = true;
    };
    const onPointerDown = () => {
      keyboardRef.current = false;
    };
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("pointerdown", onPointerDown, true);
      const current = document.activeElement;
      if (current instanceof Node && notice?.contains(current)) {
        document.getElementById("lists-sidebar-nav")?.focus({ preventScroll: true });
      }
    };
  }, []);

  function handlePointerEnter(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.pointerType === "touch") return;
    hoverPausedRef.current = true;
    store.pauseUndo();
  }

  function handlePointerLeave(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.pointerType === "touch") return;
    if (!hoverPausedRef.current) return;
    hoverPausedRef.current = false;
    if (!focusPausedRef.current) store.resumeUndo();
  }

  function handleFocus() {
    if (!keyboardRef.current) return;
    focusPausedRef.current = true;
    store.pauseUndo();
  }

  function handleBlur(event: FocusEvent<HTMLDivElement>) {
    if (event.relatedTarget instanceof Node && noticeRef.current?.contains(event.relatedTarget)) {
      return;
    }
    if (!focusPausedRef.current) return;
    focusPausedRef.current = false;
    if (!hoverPausedRef.current) store.resumeUndo();
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void store.restoreList(undo.id);
  }

  const label =
    listLabel(undo.title, undo.description);

  return (
    <div
      ref={noticeRef}
      data-undo-notice=""
      data-undo-id={String(undo.id)}
      data-undo-timeout={String(LISTS_SIDEBAR_UNDO_WINDOW_MS)}
      onPointerEnter={handlePointerEnter}
      onPointerLeave={handlePointerLeave}
      onFocus={handleFocus}
      onBlur={handleBlur}
      className="my-2 rounded-xl border border-border bg-surface-muted p-3 text-sm"
    >
      <div className="flex flex-col items-start gap-1">
        <span role="status" className="break-words text-foreground/80">
          Liste „{label}“ entfernt.
        </span>
        <form
          method="POST"
          action={restoreListAction}
          onSubmit={handleSubmit}
          data-undo-restore={String(undo.id)}
          className="m-0 p-0"
        >
          <HiddenFields
            entries={[
              { name: "id", value: undo.id },
              { name: "returnTo", value: returnTo },
            ]}
          />
          <SubmitButton
            ref={buttonRef}
            data-undo-action=""
            pending={restoring}
            className="inline-flex min-h-10 items-center px-1 text-sm font-semibold text-accent underline underline-offset-2 transition-colors hover:text-accent-hover disabled:opacity-50"
          >
            Rückgängig
          </SubmitButton>
        </form>
      </div>
      <span
        key={undoKey}
        aria-hidden="true"
        data-undo-progress=""
        className="lists-undo-progress mt-2 block h-0.5 origin-left rounded bg-accent"
      />
    </div>
  );
}
