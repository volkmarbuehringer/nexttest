import Link from "next/link";
import { ClientRowActions } from "@/components/client-row-actions";
import { ClientUndoNotice } from "@/components/client-undo-notice";
import {
  CLIENT_PAGE_SIZE,
  CLIENT_SORTABLE_FIELDS,
  clientStatusLabel,
  isClientStatusActive,
  type ClientSortColumn,
} from "@/lib/client-constants";
import {
  CLIENTS_PATH,
  buildClientsHrefForPath,
  type ClientsGridState,
  type ClientsHrefExtras,
} from "@/lib/client-params";
import type { ClientRow } from "@/lib/types";

type ClientFormAction = (formData: FormData) => Promise<void>;

interface ClientsGridProps {
  rows: ClientRow[];
  total: number;
  offset: number;
  pageSize?: number;
  hasMore: boolean;
  state: ClientsGridState;
  editingId: number | null;
  creating: boolean;
  pendingUndo?: { id: number; name: string } | undefined;
  basePath?: string;
  loadError?: string | undefined;
  deleteAction?: ClientFormAction | undefined;
  toggleAction?: ClientFormAction | undefined;
}

const dateFormatter = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

function formatRegistered(epochMs: number): string {
  const date = new Date(epochMs);
  if (Number.isNaN(date.getTime())) {
    return "—";
  }
  return dateFormatter.format(date);
}

const COLUMN_LABELS: Record<ClientSortColumn, string> = {
  id: "ID",
  name: "Name",
  email: "Email",
  role: "Role",
  status: "Status",
  registered: "Registered",
};

const SORTABLE_COLUMNS: readonly ClientSortColumn[] = CLIENT_SORTABLE_FIELDS;

const PAGE_LINK_CLASS =
  "inline-flex min-h-10 items-center justify-center rounded-lg border border-border bg-background px-3 text-sm font-medium transition-colors hover:bg-surface-muted";

const PAGE_LINK_DISABLED_CLASS =
  "inline-flex min-h-10 items-center justify-center rounded-lg border border-border bg-surface px-3 text-sm font-medium text-muted opacity-50";

export function ClientsGrid({
  rows,
  total,
  offset,
  pageSize = CLIENT_PAGE_SIZE,
  hasMore,
  state,
  editingId,
  creating,
  pendingUndo,
  basePath = CLIENTS_PATH,
  loadError,
  deleteAction,
  toggleAction,
}: ClientsGridProps) {
  const pageStart = rows.length > 0 ? offset + 1 : 0;
  const pageEnd = offset + rows.length;
  const currentPage = Math.floor(offset / pageSize) + 1;
  const totalPages = total > 0 ? Math.ceil(total / pageSize) : 0;

  const panelExtras: ClientsHrefExtras = {
    editing: editingId,
    creating,
  };

  function href(
    overrides: Partial<ClientsGridState> = {},
    extras: ClientsHrefExtras = {},
  ): string {
    return buildClientsHrefForPath(basePath, state, overrides, {
      ...panelExtras,
      ...extras,
    });
  }

  const statusTabs = [
    { value: undefined, label: "All" },
    { value: "active" as const, label: "Active" },
    { value: "inactive" as const, label: "Inactive" },
  ];

  const hasPanel = editingId !== null || creating;
  const visibleColumns = hasPanel
    ? SORTABLE_COLUMNS.filter((field) => field !== "id" && field !== "registered")
    : SORTABLE_COLUMNS;
  const columnCount = visibleColumns.length + 1;

  const showPagination = offset > 0 || hasMore || rows.length > 0;
  const showTable = rows.length > 0 || pendingUndo !== undefined;

  const paginationInfo = (
    <>
      {rows.length > 0 ? (
        <span>
          Showing {pageStart}–{pageEnd} of {total}
        </span>
      ) : null}
      {totalPages > 0 ? (
        <span className="rounded-full bg-surface-muted px-2 py-0.5 text-xs font-medium">
          Page {currentPage} of {totalPages}
        </span>
      ) : null}
    </>
  );

  const paginationControls = (
    <>
      {offset > 0 ? (
        <Link
          href={href({ offset: Math.max(0, offset - pageSize) })}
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
      {hasMore ? (
        <Link
          href={href({ offset: offset + pageSize })}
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
    </>
  );

  return (
    <section
      aria-label="Client directory"
      id="client-grid-content"
      className="flex min-w-0 flex-col gap-4 rounded-2xl border border-border bg-surface p-4 shadow-sm sm:p-5"
    >
      <form
        method="GET"
        action={basePath}
        className="flex flex-wrap items-center gap-2"
      >
        <div
          className="flex w-full items-center gap-1 rounded-xl bg-surface-muted p-1 sm:w-auto"
          role="group"
          aria-label="Filter by status"
        >
          {statusTabs.map((tab) => {
            const active = state.status === tab.value;
            return (
              <Link
                key={tab.label}
                href={href({ offset: 0, status: tab.value })}
                scroll={false}
                aria-current={active ? "page" : undefined}
                className={`inline-flex min-h-9 flex-1 items-center justify-center rounded-lg px-3 text-sm font-medium transition-colors sm:flex-none ${
                  active
                    ? "bg-surface text-foreground shadow-sm"
                    : "text-muted hover:bg-surface/60 hover:text-foreground"
                }`}
              >
                {tab.label}
              </Link>
            );
          })}
        </div>

        {state.sort !== "registered" ? (
          <input type="hidden" name="sort" value={state.sort} />
        ) : null}
        {state.order !== "desc" ? <input type="hidden" name="order" value={state.order} /> : null}
        {state.status ? <input type="hidden" name="status" value={state.status} /> : null}
        {editingId ? <input type="hidden" name="editing" value={editingId} /> : null}
        {creating ? <input type="hidden" name="creating" value="true" /> : null}

        <label htmlFor="clients-filter" className="sr-only">
          Search by name, email, or ID
        </label>
        <input
          id="clients-filter"
          name="filter"
          type="search"
          defaultValue={state.filter}
          placeholder="Name, email, or ID…"
          className="min-h-10 min-w-0 flex-1 basis-48 rounded-xl border border-border bg-background px-3 text-sm transition-colors placeholder:text-muted focus:border-accent"
        />
        <button
          type="submit"
          className="inline-flex min-h-10 shrink-0 items-center justify-center rounded-xl border border-border bg-background px-3.5 text-sm font-medium transition-colors hover:bg-surface-muted"
        >
          Search
        </button>
        {state.filter ? (
          <Link
            href={href({ filter: "", offset: 0 })}
            scroll={false}
            className="text-sm font-medium text-accent underline-offset-2 hover:underline"
          >
            Reset
          </Link>
        ) : null}

        <span className="hidden flex-1 sm:block" />

        <Link
          href={href({}, { editing: null, creating: true })}
          scroll={false}
          className="inline-flex min-h-10 w-full items-center justify-center rounded-xl bg-accent px-4 text-sm font-semibold text-accent-foreground transition-colors hover:bg-accent-hover sm:w-auto"
        >
          New client
        </Link>
      </form>

      {loadError ? (
        <div
          role="alert"
          className="rounded-xl border border-border bg-danger-surface px-4 py-3 text-sm font-medium text-danger"
        >
          {loadError}
        </div>
      ) : null}

      {showPagination ? (
        <div
          data-pagination-mobile="true"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-background px-3 py-2 text-xs text-muted md:hidden"
        >
          <div className="flex flex-wrap items-center gap-2">{paginationInfo}</div>
          <div className="flex items-center gap-1.5">{paginationControls}</div>
        </div>
      ) : null}

      {!showTable ? (
        <div className="rounded-xl border border-dashed border-border px-6 py-10 text-center">
          <p className="font-medium">
            {loadError
              ? "No clients available from the client service."
              : state.filter
                ? "No clients match this search."
                : "No clients found."}
          </p>
        </div>
      ) : (
        <div
          className="clients-table-wrap overflow-x-auto rounded-xl border border-border"
          data-clients-table-wrap="true"
          data-clients-table="true"
          data-grid-scroll="true"
        >
          <table className="clients-table w-full min-w-[760px] border-collapse text-left text-sm">
            <caption className="sr-only">Clients</caption>
            <thead className="bg-surface-muted">
              <tr>
                {visibleColumns.map((field) => {
                  const active = state.sort === field;
                  const nextOrder = active ? (state.order === "asc" ? "desc" : "asc") : "asc";
                  const ariaSort = active
                    ? state.order === "asc"
                      ? "ascending"
                      : "descending"
                    : undefined;
                  return (
                    <th
                      key={field}
                      scope="col"
                      aria-sort={ariaSort}
                      className="px-3 py-2.5 text-xs font-semibold uppercase tracking-wide text-muted"
                    >
                      <Link
                        href={href({ offset: 0, sort: field, order: nextOrder })}
                        scroll={false}
                        className="inline-flex items-center gap-1 hover:text-foreground"
                      >
                        {COLUMN_LABELS[field]}
                        <span aria-hidden="true" className={active ? "text-accent" : "opacity-50"}>
                          {active ? (state.order === "asc" ? "↑" : "↓") : "↕"}
                        </span>
                      </Link>
                    </th>
                  );
                })}
                <th scope="col" className="w-12 px-0 py-2.5">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {pendingUndo ? (
                <ClientUndoNotice
                  clientId={pendingUndo.id}
                  clientName={pendingUndo.name}
                  gridState={state}
                  columnCount={columnCount}
                />
              ) : null}
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={columnCount} className="px-4 py-8 text-center text-muted">
                    {state.filter ? "No clients match this search." : "No clients found."}
                  </td>
                </tr>
              ) : null}
              {rows.map((row) => {
                const isEditing = editingId === row.id;
                return (
                  <tr
                    key={row.id}
                    data-row-id={row.id}
                    data-status={row.status}
                    data-editing={isEditing ? "true" : undefined}
                    className={isEditing ? "bg-surface-muted/70" : undefined}
                  >
                    {!hasPanel ? (
                      <td
                        data-label="ID"
                        className="px-3 py-2.5 font-mono text-xs text-muted"
                        title={String(row.id)}
                      >
                        {row.id}
                      </td>
                    ) : null}
                    <td
                      data-label="Name"
                      className="max-w-56 truncate px-3 py-2.5 font-medium"
                      title={row.name}
                    >
                      {row.name}
                    </td>
                    <td
                      data-label="Email"
                      className="max-w-64 truncate px-3 py-2.5 text-muted"
                      title={row.email}
                    >
                      {row.email}
                    </td>
                    <td data-label="Role" className="px-3 py-2.5">
                      {row.role}
                    </td>
                    <td data-label="Status" className="px-3 py-2.5">
                      <span
                        className={`inline-flex rounded-full border border-border px-2 py-0.5 text-xs font-medium ${
                          isClientStatusActive(row.status)
                            ? "bg-surface-muted text-success"
                            : "bg-surface-muted text-muted"
                        }`}
                      >
                        {clientStatusLabel(row.status)}
                      </span>
                    </td>
                    {!hasPanel ? (
                      <td
                        data-label="Registered"
                        className="whitespace-nowrap px-3 py-2.5 text-muted"
                        title={formatRegistered(row.registered)}
                      >
                        {formatRegistered(row.registered)}
                      </td>
                    ) : null}
                    <ClientRowActions
                      client={{ id: row.id, name: row.name, status: row.status }}
                      gridState={state}
                      basePath={basePath}
                      deleteAction={deleteAction}
                      toggleAction={toggleAction}
                    />
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {showPagination ? (
        <div className="flex flex-col gap-3 border-t border-border pt-4 text-sm sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-2 text-muted">{paginationInfo}</div>
          <div className="flex items-center gap-2">{paginationControls}</div>
        </div>
      ) : null}
    </section>
  );
}
