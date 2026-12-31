"use client";

import {
  uploadGridStateFormEntries,
  type UploadsGridState,
} from "@/lib/upload-params";

interface UploadDeleteFormProps {
  id: number;
  filename: string;
  state: UploadsGridState;
  action: (formData: FormData) => Promise<void>;
}

export function UploadDeleteForm({
  id,
  filename,
  state,
  action,
}: UploadDeleteFormProps) {
  return (
    <form
      action={action}
      onSubmit={(event) => {
        if (!window.confirm(`Delete "${filename}"?`)) {
          event.preventDefault();
        }
      }}
    >
      <input type="hidden" name="id" value={id} />
      {uploadGridStateFormEntries(state).map((entry) => (
        <input key={entry.name} type="hidden" name={entry.name} value={entry.value} />
      ))}
      <button
        type="submit"
        aria-label={`Delete ${filename}`}
        className="inline-flex min-h-11 items-center justify-center rounded-lg border border-control bg-background px-3 text-sm font-medium text-danger transition-colors hover:bg-danger-surface"
      >
        Delete
      </button>
    </form>
  );
}
