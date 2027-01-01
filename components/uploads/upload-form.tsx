import { FormField } from "@/components/form/form-field";
import { SubmitButton } from "@/components/form/submit-button";
import {
  MAX_UPLOAD_BYTES,
  MAX_UPLOAD_FILES,
  UPLOAD_ACCEPT,
  formatBytes,
} from "@/lib/upload-validation";

const UPLOAD_POLICY_LABEL =
  `PDF, images, CSV, JSON, XML, and text · max ${formatBytes(MAX_UPLOAD_BYTES)} per file, ` +
  `up to ${MAX_UPLOAD_FILES} files per upload`;

export function UploadForm() {
  return (
    <section
      aria-label="Upload files"
      className="flex flex-col gap-4 rounded-2xl border border-border bg-surface p-4 shadow-sm sm:p-5"
    >
      <form
        action="/api/admin/uploads"
        method="post"
        encType="multipart/form-data"
        data-upload-form="true"
        className="flex flex-col items-start gap-3"
      >
        <FormField
          label="Choose files"
          htmlFor="upload-files"
          labelClassName="text-sm font-semibold"
          hint={UPLOAD_POLICY_LABEL}
          hintId="upload-policy"
          className="flex w-full flex-col gap-3"
        >
          <input
            id="upload-files"
            name="file"
            type="file"
            multiple
            required
            accept={UPLOAD_ACCEPT}
            aria-describedby="upload-policy"
            className="w-full max-w-full text-sm text-muted file:mr-3 file:rounded-lg file:border-0 file:bg-surface-muted file:px-3 file:py-2 file:text-sm file:font-medium file:text-foreground hover:file:bg-surface-muted/80"
          />
        </FormField>
        <SubmitButton className="inline-flex min-h-11 items-center justify-center rounded-xl bg-accent px-4 text-sm font-semibold text-accent-foreground transition-colors hover:bg-accent-hover">
          Upload
        </SubmitButton>
      </form>
    </section>
  );
}
