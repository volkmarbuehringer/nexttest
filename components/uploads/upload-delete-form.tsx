"use client";

import { HiddenFields } from "@/components/form/hidden-fields";
import { SubmitButton } from "@/components/form/submit-button";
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
  const gridStateEntries = uploadGridStateFormEntries(state);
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
      <HiddenFields entries={gridStateEntries} />
      <SubmitButton
        aria-label={`Delete ${filename}`}
        className="inline-flex min-h-11 items-center justify-center rounded-lg border border-control bg-background px-3 text-sm font-medium text-danger transition-colors hover:bg-danger-surface"
      >
        Delete
      </SubmitButton>
    </form>
  );
}
