"use client";

import {
  useEffect,
  useRef,
  useState,
  useTransition,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { deleteTodoAction, renameTodoAction, toggleTodoAction } from "@/app/actions";
import { SubmitButton } from "@/components/form/submit-button";
import { PencilIcon, TrashIcon } from "@/components/icons";
import { GENERIC_ACTION_ERROR, type ActionResult } from "@/lib/action-state";
import { formatShortDate } from "@/lib/date-format";
import type { Todo } from "@/lib/types";
import { MAX_TITLE_LENGTH } from "@/lib/validation";

interface TodoItemProps {
  todo: Todo;
}

export function TodoItem({ todo }: TodoItemProps) {
  const [editing, setEditing] = useState(false);
  const [draftTitle, setDraftTitle] = useState(todo.title);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const inputRef = useRef<HTMLInputElement>(null);
  const editButtonRef = useRef<HTMLButtonElement>(null);
  const wasEditingRef = useRef(false);

  useEffect(() => {
    if (editing) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [editing]);

  useEffect(() => {
    if (wasEditingRef.current && !editing) {
      editButtonRef.current?.focus();
    }
    wasEditingRef.current = editing;
  }, [editing]);

  function runMutation(action: () => Promise<ActionResult>, onSuccess?: () => void) {
    setError(null);
    startTransition(async () => {
      try {
        const result = await action();
        if (result.ok) {
          onSuccess?.();
        } else {
          setError(result.error);
        }
      } catch {
        setError(GENERIC_ACTION_ERROR);
      }
    });
  }

  function handleToggle(checked: boolean) {
    runMutation(() => toggleTodoAction(todo.id, checked));
  }

  function startEditing() {
    setDraftTitle(todo.title);
    setError(null);
    setEditing(true);
  }

  function cancelEditing() {
    setEditing(false);
    setError(null);
  }

  function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    runMutation(
      () => renameTodoAction(todo.id, draftTitle),
      () => setEditing(false),
    );
  }

  function handleInputKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape" && !pending) {
      cancelEditing();
    }
  }

  function handleDelete() {
    runMutation(() => deleteTodoAction(todo.id));
  }

  const inputId = `todo-title-input-${todo.id}`;

  return (
    <li
      aria-busy={pending}
      className={`flex flex-col gap-2 rounded-xl border border-border bg-background p-3 transition-opacity sm:p-4 ${
        pending ? "opacity-70" : ""
      }`}
    >
      <div className="flex items-start gap-2 sm:gap-3">
        <label className="-m-2 flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-xl hover:bg-surface-muted">
          <input
            type="checkbox"
            checked={todo.completed}
            onChange={(event) => handleToggle(event.target.checked)}
            disabled={pending}
            aria-label={
              todo.completed
                ? `Mark "${todo.title}" as active`
                : `Mark "${todo.title}" as completed`
            }
            className="size-5 cursor-pointer rounded border-control disabled:cursor-not-allowed"
          />
        </label>

        {editing ? (
          <form onSubmit={handleSave} className="flex min-w-0 flex-1 flex-col gap-2">
            <label htmlFor={inputId} className="sr-only">
              Edit todo title
            </label>
            <input
              ref={inputRef}
              id={inputId}
              type="text"
              value={draftTitle}
              onChange={(event) => setDraftTitle(event.target.value)}
              onKeyDown={handleInputKeyDown}
              maxLength={MAX_TITLE_LENGTH}
              required
              disabled={pending}
              className="min-h-11 w-full rounded-lg border border-control bg-surface px-3 text-base transition-colors focus:border-accent disabled:opacity-60 sm:text-sm"
            />
            <div className="flex flex-wrap items-center gap-2">
              <SubmitButton
                pending={pending}
                pendingLabel="Saving…"
                className="inline-flex min-h-10 items-center justify-center rounded-lg bg-accent px-4 text-sm font-semibold text-accent-foreground transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60"
              >
                Save
              </SubmitButton>
              <button
                type="button"
                onClick={cancelEditing}
                disabled={pending}
                className="inline-flex min-h-10 items-center justify-center rounded-lg border border-control bg-surface px-4 text-sm font-medium transition-colors hover:bg-surface-muted disabled:cursor-not-allowed disabled:opacity-60"
              >
                Cancel
              </button>
              <span className="text-xs text-muted">Esc to cancel</span>
            </div>
          </form>
        ) : (
          <>
            <div className="min-w-0 flex-1 pt-0.5">
              <p
                className={`break-words text-base leading-6 ${
                  todo.completed ? "text-muted line-through" : ""
                }`}
              >
                {todo.title}
              </p>
              <p className="mt-0.5 text-xs text-muted">
                Added <time dateTime={todo.createdAt}>{formatShortDate(todo.createdAt)}</time>
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <button
                ref={editButtonRef}
                type="button"
                onClick={startEditing}
                disabled={pending}
                aria-label={`Edit "${todo.title}"`}
                className="inline-flex size-11 items-center justify-center rounded-xl text-muted transition-colors hover:bg-surface-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
              >
                <PencilIcon className="size-4" />
              </button>
              <button
                type="button"
                onClick={handleDelete}
                disabled={pending}
                aria-label={`Delete "${todo.title}"`}
                className="inline-flex size-11 items-center justify-center rounded-xl text-muted transition-colors hover:bg-danger-surface hover:text-danger disabled:cursor-not-allowed disabled:opacity-50"
              >
                <TrashIcon className="size-4" />
              </button>
            </div>
          </>
        )}
      </div>

      {error ? (
        <p role="alert" className="text-sm font-medium text-danger">
          {error}
        </p>
      ) : null}
    </li>
  );
}
