import { cookies } from "next/headers";
import { ClientFormPanel } from "@/components/client-form-panel";
import { ClientsGrid } from "@/components/clients-grid";
import {
  createServiceClientAction,
  deleteServiceClientAction,
  toggleServiceClientStatusAction,
  updateServiceClientAction,
} from "@/app/clients-service/actions";
import { requireAdmin } from "@/lib/auth";
import { CLIENT_MOBILE_PAGE_SIZE, CLIENT_PAGE_SIZE } from "@/lib/client-constants";
import {
  CLIENTS_SERVICE_PATH,
  buildClientsHrefForPath,
  clientsOffsetToPage,
  clientsPageToOffset,
  parseClientsGridStateFromRecord,
  singleSearchParam,
  type ClientsGridState,
  type ClientsSearchParams,
} from "@/lib/client-params";
import { currentUtcDateIso, parseClientId } from "@/lib/client-validation";
import {
  ClientsServiceError,
  getClient,
  isPrerenderRejection,
  listClients,
  type ServiceClient,
  type ServiceClientsPage,
} from "@/lib/clients-service";
import { VIEWPORT_COOKIE_NAME } from "@/lib/viewport";

interface ClientsServiceDirectoryProps {
  searchParams: Promise<ClientsSearchParams>;
}

interface FlashEntry {
  message: string;
  tone: "success" | "error";
}

const FLASH_MESSAGES: Record<string, FlashEntry> = {
  created: { message: "Client created.", tone: "success" },
  updated: { message: "Client saved.", tone: "success" },
  deleted: { message: "Client deleted.", tone: "success" },
  activated: { message: "Client activated.", tone: "success" },
  deactivated: { message: "Client deactivated.", tone: "success" },
  "invalid-id": { message: "Invalid client ID.", tone: "error" },
  "invalid-status": { message: "Invalid status.", tone: "error" },
  "not-found": { message: "Client not found.", tone: "error" },
  "delete-failed": {
    message: "Could not delete the client. Please try again.",
    tone: "error",
  },
  "status-failed": {
    message: "Could not change the client status. Please try again.",
    tone: "error",
  },
};

const SERVICE_UNAVAILABLE_MESSAGE =
  "The client service is currently unavailable. Please try again.";

export async function ClientsServiceDirectory({ searchParams }: ClientsServiceDirectoryProps) {
  await requireAdmin();
  const params = await searchParams;
  const viewportCookie = (await cookies()).get(VIEWPORT_COOKIE_NAME)?.value;
  const requestedPageSize =
    viewportCookie === "mobile" ? CLIENT_MOBILE_PAGE_SIZE : CLIENT_PAGE_SIZE;
  const gridState = parseClientsGridStateFromRecord(params);
  const flashCode = singleSearchParam(params, "flash");
  const flash = flashCode ? FLASH_MESSAGES[flashCode] : undefined;
  const editingId = parseClientId(singleSearchParam(params, "editing"));
  const creatingParam = singleSearchParam(params, "creating") === "true";

  let list: ServiceClientsPage | null = null;
  let editRow: ServiceClient | null = null;
  let loadError: string | undefined;

  try {
    list = await listClients({
      page: clientsOffsetToPage(gridState.offset, requestedPageSize),
      pageSize: requestedPageSize,
      sort: gridState.sort,
      order: gridState.order,
      filter: gridState.filter || undefined,
      status: gridState.status,
    });

    if (
      list.clients.length === 0 &&
      list.pagination.total > 0 &&
      clientsPageToOffset(list.pagination.page, list.pagination.page_size) > 0
    ) {
      const pageSizeForClamp =
        list.pagination.page_size > 0 ? list.pagination.page_size : requestedPageSize;
      const totalPages =
        list.pagination.total_pages > 0
          ? Math.floor(list.pagination.total_pages)
          : Math.ceil(list.pagination.total / pageSizeForClamp);
      const clampedPage = Math.max(1, totalPages);
      if (clampedPage !== list.pagination.page) {
        list = await listClients({
          page: clampedPage,
          pageSize: requestedPageSize,
          sort: gridState.sort,
          order: gridState.order,
          filter: gridState.filter || undefined,
          status: gridState.status,
        });
      }
    }

    if (editingId !== null) {
      try {
        editRow = await getClient(editingId);
      } catch (error) {
        if (!(error instanceof ClientsServiceError && error.status === 404)) {
          throw error;
        }
      }
    }
  } catch (error) {
    if (isPrerenderRejection(error)) {
      throw error;
    }
    console.error("Load service clients failed:", error);
    loadError = SERVICE_UNAVAILABLE_MESSAGE;
    list = null;
    editRow = null;
  }

  const renderedPageSize =
    list && list.pagination.page_size > 0 ? list.pagination.page_size : requestedPageSize;
  const effectiveOffset = list
    ? clientsPageToOffset(list.pagination.page, renderedPageSize)
    : gridState.offset;
  const renderedGridState: ClientsGridState = { ...gridState, offset: effectiveOffset };
  const rows = list?.clients ?? [];
  const total = list?.pagination.total ?? 0;
  const hasMore = list ? effectiveOffset + rows.length < total : false;
  const creating = creatingParam && !editRow && !loadError;
  const hasPanel = Boolean(editRow || creating);
  const todayUtc = currentUtcDateIso();
  const panelHref = (extras: { editing?: number | null; creating?: boolean } = {}) =>
    buildClientsHrefForPath(CLIENTS_SERVICE_PATH, renderedGridState, {}, extras);

  return (
    <div className="flex flex-col gap-4">
      {flash ? (
        <div
          role={flash.tone === "error" ? "alert" : "status"}
          className={`rounded-xl border border-border px-4 py-3 text-sm font-medium ${
            flash.tone === "error"
              ? "bg-danger-surface text-danger"
              : "bg-surface text-foreground"
          }`}
        >
          {flash.message}
        </div>
      ) : null}

      <div
        className={
          hasPanel
            ? "grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start"
            : "flex flex-col gap-6"
        }
      >
        <ClientsGrid
          rows={rows}
          total={total}
          offset={effectiveOffset}
          pageSize={renderedPageSize}
          hasMore={hasMore}
          state={renderedGridState}
          editingId={editRow?.id ?? null}
          creating={creating}
          pendingUndo={undefined}
          basePath={CLIENTS_SERVICE_PATH}
          loadError={loadError}
          deleteAction={deleteServiceClientAction}
          toggleAction={toggleServiceClientStatusAction}
        />

        {hasPanel ? (
          <aside className="order-first lg:sticky lg:top-6 lg:order-none">
            {editRow ? (
              <ClientFormPanel
                key={`service-client-edit-${editRow.id}`}
                mode="edit"
                row={editRow}
                gridState={renderedGridState}
                cancelHref={panelHref()}
                defaultRegistered={todayUtc}
                createAction={createServiceClientAction}
                updateAction={updateServiceClientAction}
              />
            ) : (
              <ClientFormPanel
                key="service-client-create"
                mode="create"
                gridState={renderedGridState}
                cancelHref={panelHref()}
                defaultRegistered={todayUtc}
                createAction={createServiceClientAction}
                updateAction={updateServiceClientAction}
              />
            )}
          </aside>
        ) : null}
      </div>
    </div>
  );
}
