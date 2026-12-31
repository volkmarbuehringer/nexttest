import { deleteUploadAction } from "@/app/admin/upload/actions";
import { UploadForm } from "@/components/uploads/upload-form";
import { UploadsList } from "@/components/uploads/uploads-list";
import { requireAdmin } from "@/lib/auth";
import {
  parseUploadsGridStateFromRecord,
  type UploadsGridState,
} from "@/lib/upload-params";
import { MAX_UPLOAD_FILES, parseUploadErrorCode, uploadErrorMessage } from "@/lib/upload-validation";
import { getUploadKindCounts, getUploadsPage } from "@/lib/uploads";

type SearchParams = Record<string, string | string[] | undefined>;

interface UploadManagerProps {
  searchParams: Promise<SearchParams>;
}

function firstParam(value: string | string[] | undefined): string | null {
  if (Array.isArray(value)) {
    return value[0] ?? null;
  }
  return value ?? null;
}

function uploadedCountFromParam(value: string | null): number {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    return 0;
  }
  return Math.min(parsed, MAX_UPLOAD_FILES);
}

export async function UploadManager({ searchParams }: UploadManagerProps) {
  const [params] = await Promise.all([searchParams, requireAdmin()]);
  const requestedState = parseUploadsGridStateFromRecord(params);
  const [pageData, kindCounts] = await Promise.all([
    getUploadsPage({
      page: requestedState.page,
      sort: requestedState.sort,
      order: requestedState.order,
      filter: requestedState.filter,
      kind: requestedState.kind,
    }),
    getUploadKindCounts({ filter: requestedState.filter }),
  ]);
  const state: UploadsGridState = { ...requestedState, page: pageData.page };

  const uploadedCount = uploadedCountFromParam(firstParam(params.uploaded));
  const errorCode = parseUploadErrorCode(firstParam(params.uploadError));
  const deleted = firstParam(params.deleted) === "1";

  return (
    <div className="flex flex-col gap-6">
      {uploadedCount > 0 ? (
        <p
          role="status"
          className="rounded-xl border border-success/30 bg-success/10 px-4 py-3 text-sm font-medium text-success"
        >
          {uploadedCount === 1 ? "File uploaded." : `${uploadedCount} files uploaded.`}
        </p>
      ) : null}
      {deleted ? (
        <p
          role="status"
          className="rounded-xl border border-success/30 bg-success/10 px-4 py-3 text-sm font-medium text-success"
        >
          File deleted.
        </p>
      ) : null}
      {errorCode !== null ? (
        <p
          role="alert"
          className="rounded-xl border border-border bg-danger-surface px-4 py-3 text-sm font-medium text-danger"
        >
          {uploadErrorMessage(errorCode)}
        </p>
      ) : null}

      <UploadForm />
      <UploadsList
        uploads={pageData.rows}
        total={pageData.total}
        totalPages={pageData.totalPages}
        kindCounts={kindCounts}
        state={state}
        deleteAction={deleteUploadAction}
      />
    </div>
  );
}
