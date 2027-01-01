"use client";

import { useEffect, useRef, useState, type FocusEvent } from "react";
import { restoreClientAction } from "@/app/clients/actions";
import { HiddenFields } from "@/components/form/hidden-fields";
import { SubmitButton } from "@/components/form/submit-button";
import { CLIENT_UNDO_WINDOW_MS } from "@/lib/client-constants";
import { gridStateFormEntries, type ClientsGridState } from "@/lib/client-params";

interface ClientUndoNoticeProps {
  clientId: number;
  clientName: string;
  gridState: ClientsGridState;
  columnCount: number;
}

export function ClientUndoNotice({
  clientId,
  clientName,
  gridState,
  columnCount,
}: ClientUndoNoticeProps) {
  const [visible, setVisible] = useState(true);
  const rowRef = useRef<HTMLTableRowElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const remainingRef = useRef(CLIENT_UNDO_WINDOW_MS);
  const startedAtRef = useRef<number | null>(null);
  const timerRef = useRef<number | null>(null);
  const hoverPausedRef = useRef(false);
  const focusPausedRef = useRef(false);

  function isPaused(): boolean {
    return hoverPausedRef.current || focusPausedRef.current;
  }

  function scheduleExpiry() {
    if (isPaused() || !visible) {
      return;
    }
    startedAtRef.current = Date.now();
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      startedAtRef.current = null;
      const focusedInside = rowRef.current?.contains(document.activeElement) ?? false;
      setVisible(false);
      if (focusedInside) {
        window.requestAnimationFrame(() => {
          document.getElementById("clients-filter")?.focus();
        });
      }
    }, remainingRef.current);
  }

  function pauseCountdown() {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (startedAtRef.current !== null) {
      remainingRef.current = Math.max(
        0,
        remainingRef.current - (Date.now() - startedAtRef.current),
      );
      startedAtRef.current = null;
    }
  }

  function resumeCountdown() {
    if (!visible || isPaused() || timerRef.current !== null) {
      return;
    }
    scheduleExpiry();
  }

  function handleMouseEnter() {
    hoverPausedRef.current = true;
    pauseCountdown();
  }

  function handleMouseLeave() {
    hoverPausedRef.current = false;
    resumeCountdown();
  }

  function handleFocus() {
    focusPausedRef.current = true;
    pauseCountdown();
  }

  useEffect(() => {
    // Bring the server-confirmed undo row into view even when the deleted row
    // was below the fold (especially on mobile), and focus Undo for keyboard
    // users. The countdown pauses while hovered or focused.
    rowRef.current?.scrollIntoView({ block: "center", behavior: "auto" });
    buttonRef.current?.focus({ preventScroll: true });
    scheduleExpiry();
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  if (!visible) {
    return null;
  }

  const stateEntries = gridStateFormEntries(gridState);

  function handleBlur(event: FocusEvent<HTMLTableRowElement>) {
    if (event.relatedTarget instanceof Node && rowRef.current?.contains(event.relatedTarget)) {
      return;
    }
    focusPausedRef.current = false;
    resumeCountdown();
  }

  return (
    <tr
      ref={rowRef}
      data-undo-notice=""
      data-undo-id={String(clientId)}
      data-undo-timeout={String(CLIENT_UNDO_WINDOW_MS)}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      onFocus={handleFocus}
      onBlur={handleBlur}
    >
      <td colSpan={columnCount} className="border-b border-border bg-surface-muted px-4 py-3 text-sm">
        <div className="flex flex-wrap items-center gap-3">
          <span role="status">Client &ldquo;{clientName}&rdquo; deleted.</span>
          <form action={restoreClientAction} data-undo-restore={String(clientId)} className="inline-flex">
            <HiddenFields entries={stateEntries} />
            <SubmitButton
              ref={buttonRef}
              name="id"
              value={clientId}
              data-undo-action=""
              className="min-h-9 rounded-lg px-2 text-sm font-semibold text-accent underline underline-offset-2 transition-colors hover:text-accent-hover"
            >
              Undo
            </SubmitButton>
          </form>
        </div>
      </td>
    </tr>
  );
}
