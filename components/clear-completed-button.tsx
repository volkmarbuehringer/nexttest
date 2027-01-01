"use client";

import { useState, useTransition } from "react";
import { clearCompletedAction } from "@/app/actions";
import { SECONDARY_BUTTON_CLASS } from "@/components/form/form-styles";
import { GENERIC_ACTION_ERROR } from "@/lib/action-state";

interface ClearCompletedButtonProps {
  completedCount: number;
}

export function ClearCompletedButton({ completedCount }: ClearCompletedButtonProps) {
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function handleClear() {
    setError(null);
    startTransition(async () => {
      try {
        const result = await clearCompletedAction();
        if (!result.ok) {
          setError(result.error);
        }
      } catch {
        setError(GENERIC_ACTION_ERROR);
      }
    });
  }

  return (
    <div className="flex flex-col items-stretch gap-2 sm:items-end">
      <button
        type="button"
        onClick={handleClear}
        disabled={pending || completedCount === 0}
        className={SECONDARY_BUTTON_CLASS}
      >
        {pending ? "Clearing…" : completedCount > 0 ? `Clear completed (${completedCount})` : "Clear completed"}
      </button>
      {error ? (
        <p role="alert" className="text-sm font-medium text-danger sm:text-right">
          {error}
        </p>
      ) : null}
    </div>
  );
}
