"use client";

import { useActionState } from "react";
import { createTodoAction } from "@/app/actions";
import { PlusIcon } from "@/components/icons";
import { INITIAL_CREATE_STATE } from "@/lib/action-state";
import { MAX_TITLE_LENGTH } from "@/lib/validation";

export function AddTodoForm() {
  const [state, formAction, pending] = useActionState(createTodoAction, INITIAL_CREATE_STATE);

  return (
    <form
      action={formAction}
      className="rounded-2xl border border-border bg-surface p-4 shadow-sm sm:p-5"
    >
      <label htmlFor="new-todo-title" className="mb-2 block text-sm font-medium">
        Add a todo
      </label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <input
          id="new-todo-title"
          name="title"
          type="text"
          required
          maxLength={MAX_TITLE_LENGTH}
          defaultValue={state.title}
          placeholder="What needs doing?"
          autoComplete="off"
          aria-invalid={state.error ? true : undefined}
          aria-describedby={state.error ? "new-todo-error" : "new-todo-hint"}
          className="min-h-11 flex-1 rounded-xl border border-control bg-background px-3.5 text-base transition-colors placeholder:text-muted focus:border-accent sm:text-sm"
        />
        <button
          type="submit"
          disabled={pending}
          className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-accent px-5 text-sm font-semibold text-accent-foreground transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60"
        >
          <PlusIcon className="size-4" />
          {pending ? "Adding…" : "Add todo"}
        </button>
      </div>
      {state.error ? (
        <p id="new-todo-error" role="alert" className="mt-2 text-sm font-medium text-danger">
          {state.error}
        </p>
      ) : (
        <p id="new-todo-hint" className="mt-2 text-xs text-muted">
          Up to {MAX_TITLE_LENGTH} characters. Press Enter to add.
        </p>
      )}
    </form>
  );
}
