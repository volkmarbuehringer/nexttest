import Link from "next/link";
import { HiddenFields } from "@/components/form/hidden-fields";
import { SubmitButton } from "@/components/form/submit-button";
import { UploadDeleteForm } from "@/components/uploads/upload-delete-form";
import { formatShortDate } from "@/lib/date-format";
import {
  UPLOAD_KINDS,
  UPLOAD_KIND_LABELS,
  buildUploadsHref,
  uploadKindHref,
  uploadSortHref,
  type UploadKind,
  type UploadsGridState,
  type UploadSortField,
} from "@/lib/upload-params";
import { formatBytes, formatUploadType } from "@/lib/upload-validation";
import type { UploadKindCounts, UploadSummary } from "@/lib/uploads";

interface UploadsListProps {
  uploads: UploadSummary[];
  total: number;
  totalPages: number;
  kindCounts: UploadKindCounts;
  state: UploadsGridState;
  deleteAction: (formData: FormData) => Promise<void>;
}

const PAGE_LINK_CLASS =
  "inline-flex min-h-11 items-center justify-center rounded-lg border border-control bg-background px-3 text-sm font-medium transition-colors hover:bg-surface-muted";

const PAGE_LINK_DISABLED_CLASS =
  "inline-flex min-h-11 items-center justify-center rounded-lg border border-control bg-surface px-3 text-sm font-medium text-muted opacity-50";

const TH_CLASS =
  "px-3 py-2 text-xs font-semibold uppercase tracking-wide text-muted";

const KIND_FILE_NOUNS: Record<UploadKind, string> = {
  pdf: "PDF",
  image: "image",
  text: "text",
};

const uploadDateTimeFormatter = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "UTC",
});

const KIND_TABS: { value: UploadKind | undefined; label: string }[] = [
  { value: undefined, label: "All" },
  ...UPLOAD_KINDS.map((value) => ({ value, label: UPLOAD_KIND_LABELS[value] })),
];

function emptyStateMessage(filter: string, kind: UploadKind | undefined): string {
  if (filter && kind) {
    return `No ${KIND_FILE_NOUNS[kind]} files match this search.`;
  }
  if (filter) {
    return "No files match this search.";
  }
  if (kind) {
    return `No ${KIND_FILE_NOUNS[kind]} files found.`;
  }
  return "No files uploaded yet.";
}

function SortableHeader({
  field,
  label,
  state,
}: {
  field: UploadSortField;
  label: string;
  state: UploadsGridState;
}) {
  const active = state.sort === field;
  const ariaSort = active ? (state.order === "asc" ? "ascending" : "descending") : "none";
  return (
    <th scope="col" aria-sort={ariaSort} className={TH_CLASS}>
      <Link
        href={uploadSortHref(state, field)}
        scroll={false}
        className="inline-flex min-h-11 items-center gap-1 transition-colors hover:text-foreground"
      >
        {label}
        <span aria-hidden="true" className={active ? "text-foreground" : "opacity-50"}>
          {active ? (state.order === "asc" ? "↑" : "↓") : "↕"}
        </span>
      </Link>
    </th>
  );
}

export function UploadsList({
  uploads,
  total,
  totalPages,
  kindCounts,
  state,
  deleteAction,
}: UploadsListProps) {
  const hasPrev = state.page > 1;
  const hasNext = state.page < totalPages;
  const hasActiveFilter = Boolean(state.filter || state.kind);
  const filterHiddenEntries = [
    { name: "page", value: 1 },
    { name: "sort", value: state.sort },
    { name: "order", value: state.order },
    ...(state.kind ? [{ name: "kind", value: state.kind }] : []),
  ];

  return (
    <section
      aria-label="Uploaded files"
      className="flex flex-col gap-4 rounded-2xl border border-border bg-surface p-4 shadow-sm sm:p-5"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg font-semibold tracking-tight">Files</h2>
        <p className="text-sm text-muted" data-uploads-count="true">
          {total === 0 ? "No files" : `${total} ${total === 1 ? "file" : "files"}`}
        </p>
      </div>

      <div className="flex flex-col gap-3" data-uploads-toolbar="true">
        <div
          className="flex w-full flex-wrap items-center gap-1 rounded-xl bg-surface-muted p-1 sm:w-fit"
          role="group"
          aria-label="Filter by file type"
        >
          {KIND_TABS.map((tab) => {
            const active = state.kind === tab.value;
            const count = tab.value === undefined ? kindCounts.all : kindCounts[tab.value];
            return (
              <Link
                key={tab.label}
                href={uploadKindHref(state, tab.value)}
                scroll={false}
                aria-current={active ? "page" : undefined}
                aria-label={`${tab.label}: ${count} ${count === 1 ? "file" : "files"}`}
                className={`inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg px-3 text-sm font-medium transition-colors ${
                  active
                    ? "bg-surface text-foreground shadow-sm"
                    : "text-muted hover:bg-surface/60 hover:text-foreground"
                }`}
              >
                {tab.label}
                <span
                  aria-hidden="true"
                  className={`rounded-full px-1.5 text-xs tabular-nums ${
                    active ? "bg-accent/10 text-accent" : "bg-surface px-1.5 text-muted"
                  }`}
                >
                  {count}
                </span>
              </Link>
            );
          })}
        </div>

        <form
          method="GET"
          action="/admin/upload"
          className="flex flex-wrap items-center gap-2"
          data-uploads-filter-form="true"
        >
          <HiddenFields entries={filterHiddenEntries} />
          <label htmlFor="uploads-filter" className="sr-only">
            Search by filename, type, or ID
          </label>
          <input
            key={state.filter}
            id="uploads-filter"
            name="filter"
            type="search"
            defaultValue={state.filter}
            placeholder="Filename, type, or ID…"
            className="min-h-11 min-w-0 flex-1 basis-48 rounded-xl border border-control bg-background px-3 text-sm transition-colors placeholder:text-muted focus:border-accent"
          />
          <SubmitButton className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-xl border border-control bg-background px-3.5 text-sm font-medium transition-colors hover:bg-surface-muted">
            Search
          </SubmitButton>
          {hasActiveFilter ? (
            <Link
              href={buildUploadsHref(state, { page: 1, filter: "", kind: undefined })}
              scroll={false}
              className="text-sm font-medium text-accent underline-offset-2 hover:underline"
            >
              Reset
            </Link>
          ) : null}
        </form>
      </div>

      {uploads.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border px-6 py-10 text-center">
          <p className="font-medium">{emptyStateMessage(state.filter, state.kind)}</p>
          <p className="mt-1 text-sm text-muted">
            {hasActiveFilter
              ? "Try a different search or clear the filters."
              : "Choose one or more files above to store them here."}
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border">
          <table
            className="w-full min-w-[760px] border-collapse text-left text-sm"
            data-uploads-table="true"
          >
            <caption className="sr-only">Uploaded files</caption>
            <thead className="bg-surface-muted">
              <tr>
                <SortableHeader field="id" label="ID" state={state} />
                <SortableHeader field="filename" label="File" state={state} />
                <SortableHeader field="mime_type" label="Type" state={state} />
                <SortableHeader field="size" label="Size" state={state} />
                <SortableHeader field="created_at" label="Uploaded" state={state} />
                <th scope="col" className={`${TH_CLASS} text-right`}>
                  Actions
                </th>
              </tr>
            </thead>
            <tbody>
              {uploads.map((upload) => (
                <tr
                  key={upload.id}
                  data-upload-id={upload.id}
                  data-upload-filename={upload.filename}
                  className="align-middle"
                >
                  <td className="border-t border-border px-3 py-3 tabular-nums text-muted">
                    {upload.id}
                  </td>
                  <td className="max-w-[280px] border-t border-border px-3 py-3">
                    <a
                      href={`/api/admin/uploads/${upload.id}/download`}
                      download={upload.filename}
                      aria-label={`Download ${upload.filename}`}
                      className="break-words font-medium text-accent underline-offset-2 hover:underline"
                    >
                      {upload.filename}
                    </a>
                  </td>
                  <td className="border-t border-border px-3 py-3">
                    <span
                      title={upload.mimeType}
                      className="inline-flex rounded-full border border-border bg-surface-muted px-2 py-0.5 text-xs font-medium"
                    >
                      {formatUploadType(upload.mimeType)}
                    </span>
                  </td>
                  <td className="whitespace-nowrap border-t border-border px-3 py-3 tabular-nums">
                    {formatBytes(upload.size)}
                  </td>
                  <td className="whitespace-nowrap border-t border-border px-3 py-3 text-muted">
                    <time
                      dateTime={upload.createdAt}
                      title={uploadDateTimeFormatter.format(new Date(upload.createdAt))}
                    >
                      {formatShortDate(upload.createdAt)}
                    </time>
                  </td>
                  <td className="border-t border-border px-3 py-3">
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      <a
                        href={`/api/admin/uploads/${upload.id}/download`}
                        download={upload.filename}
                        aria-label={`Download ${upload.filename}`}
                        className={PAGE_LINK_CLASS}
                      >
                        Download
                      </a>
                      <UploadDeleteForm
                        id={upload.id}
                        filename={upload.filename}
                        state={state}
                        action={deleteAction}
                      />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {total > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted">
            Page {state.page} of {totalPages}
          </p>
          <nav aria-label="Pagination" className="flex items-center gap-2">
            {hasPrev ? (
              <Link
                href={buildUploadsHref(state, { page: state.page - 1 })}
                scroll={false}
                rel="prev"
                className={PAGE_LINK_CLASS}
              >
                Previous
              </Link>
            ) : (
              <span aria-disabled="true" className={PAGE_LINK_DISABLED_CLASS}>
                Previous
              </span>
            )}
            {hasNext ? (
              <Link
                href={buildUploadsHref(state, { page: state.page + 1 })}
                scroll={false}
                rel="next"
                className={PAGE_LINK_CLASS}
              >
                Next
              </Link>
            ) : (
              <span aria-disabled="true" className={PAGE_LINK_DISABLED_CLASS}>
                Next
              </span>
            )}
          </nav>
        </div>
      ) : null}
    </section>
  );
}
