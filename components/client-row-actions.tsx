"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { deleteClientAction, toggleClientStatusAction } from "@/app/clients/actions";
import { PencilIcon, PowerIcon, TrashIcon } from "@/components/icons";
import { isClientStatusActive } from "@/lib/client-constants";
import {
  CLIENTS_PATH,
  buildClientsHrefForPath,
  gridStateFormEntries,
  type ClientsGridState,
} from "@/lib/client-params";

type ClientFormAction = (formData: FormData) => Promise<void>;

interface ClientRowActionsProps {
  client: {
    id: number;
    name: string;
    status: string;
  };
  gridState: ClientsGridState;
  basePath?: string;
  deleteAction?: ClientFormAction | undefined;
  toggleAction?: ClientFormAction | undefined;
}

const ACTION_BUTTON_CLASS =
  "inline-flex size-9 items-center justify-center border-r border-border text-muted transition-colors last:border-r-0 hover:bg-surface-muted hover:text-foreground focus-visible:relative focus-visible:z-10";

export function ClientRowActions({
  client,
  gridState,
  basePath = CLIENTS_PATH,
  deleteAction,
  toggleAction,
}: ClientRowActionsProps) {
  const [open, setOpen] = useState(false);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const clusterRef = useRef<HTMLDivElement>(null);

  const active = isClientStatusActive(client.status);
  const nextStatus = active ? "Inactive" : "Active";
  const editHref = buildClientsHrefForPath(basePath, gridState, {}, {
    editing: client.id,
    creating: false,
  });
  const stateEntries = gridStateFormEntries(gridState);
  const menuId = `client-row-actions-${client.id}`;
  const onDelete = deleteAction ?? deleteClientAction;
  const onToggle = toggleAction ?? toggleClientStatusAction;

  useEffect(() => {
    if (!open) {
      return undefined;
    }

    function handlePointerDown(event: PointerEvent) {
      if (!(event.target instanceof Node)) {
        return;
      }
      if (wrapperRef.current?.contains(event.target)) {
        return;
      }
      setOpen(false);
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") {
        return;
      }
      event.preventDefault();
      setOpen(false);
      triggerRef.current?.focus();
    }

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  function handleTriggerClick() {
    if (open) {
      setOpen(false);
      return;
    }
    setOpen(true);
    const firstAction = clusterRef.current?.querySelector<HTMLElement>("a[href], button");
    firstAction?.focus();
  }

  return (
    <td data-label="Actions" className="relative w-12 px-0 py-2.5">
      {/* Hover/focus reveal is CSS-only (works before hydration and without JS); the client script only pins the menu open on click and handles Escape/outside clicks. Below md the cluster stays visible in the mobile card instead of hiding behind the kebab. */}
      <div ref={wrapperRef} className="group/actions relative flex justify-end pr-1 max-md:pr-0">
        <button
          ref={triggerRef}
          type="button"
          data-row-actions-trigger=""
          aria-expanded={open}
          aria-controls={menuId}
          aria-label={`Actions for ${client.name}`}
          title="Actions"
          onClick={handleTriggerClick}
          className={`hidden size-9 items-center justify-center rounded-lg border border-control text-base leading-none transition-colors md:inline-flex ${
            open
              ? "bg-surface-muted text-foreground"
              : "bg-background text-muted hover:bg-surface-muted hover:text-foreground"
          }`}
        >
          <span aria-hidden="true">⋮</span>
        </button>

        <div
          ref={clusterRef}
          id={menuId}
          role="group"
          aria-label={`Actions for ${client.name}`}
          data-row-actions=""
          data-row-actions-open={open ? "" : undefined}
          className={`flex items-center overflow-hidden rounded-lg border border-control bg-surface shadow-sm md:absolute md:top-1/2 md:right-full md:z-20 md:mr-1 md:-translate-y-1/2 md:transition-opacity ${
            open
              ? "md:opacity-100"
              : "md:pointer-events-none md:opacity-0 md:focus-within:pointer-events-auto md:focus-within:opacity-100 md:group-hover/actions:pointer-events-auto md:group-hover/actions:opacity-100"
          }`}
        >
          <Link
            href={editHref}
            scroll={false}
            onClick={() => setOpen(false)}
            aria-label={`Edit ${client.name}`}
            title="Edit"
            className={ACTION_BUTTON_CLASS}
          >
            <PencilIcon className="size-3.5" />
          </Link>

          <form action={onToggle} data-toggle-form={client.id} className="inline-flex">
            {stateEntries.map((entry) => (
              <input key={entry.name} type="hidden" name={entry.name} value={entry.value} />
            ))}
            <input type="hidden" name="desired_status" value={nextStatus} />
            <button
              type="submit"
              name="id"
              value={client.id}
              onClick={() => setOpen(false)}
              aria-label={active ? `Deactivate ${client.name}` : `Activate ${client.name}`}
              title={active ? "Deactivate" : "Activate"}
              className={ACTION_BUTTON_CLASS}
            >
              <PowerIcon className="size-3.5" />
            </button>
          </form>

          <form action={onDelete} data-delete-form={client.id} className="inline-flex">
            {stateEntries.map((entry) => (
              <input key={entry.name} type="hidden" name={entry.name} value={entry.value} />
            ))}
            <button
              type="submit"
              name="id"
              value={client.id}
              onClick={() => setOpen(false)}
              aria-label={`Delete ${client.name}`}
              title="Delete"
              className={`${ACTION_BUTTON_CLASS} text-danger hover:bg-danger-surface hover:text-danger`}
            >
              <TrashIcon className="size-3.5" />
            </button>
          </form>
        </div>
      </div>
    </td>
  );
}
