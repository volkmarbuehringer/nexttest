import { cookies } from "next/headers";
import { ClientFormPanel } from "@/components/client-form-panel";
import { ClientsGrid } from "@/components/clients-grid";
import { requireAdmin } from "@/lib/auth";
import { CLIENT_MOBILE_PAGE_SIZE, CLIENT_PAGE_SIZE } from "@/lib/client-constants";
import type { ClientsSearchParams } from "@/lib/client-params";
import { buildClientsHref, parseClientsGridStateFromRecord, singleSearchParam } from "@/lib/client-params";
import { currentUtcDateIso, parseClientId } from "@/lib/client-validation";
import { getClientById, listClients } from "@/lib/clients";
import { VIEWPORT_COOKIE_NAME } from "@/lib/viewport";

interface ClientsDirectoryProps {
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
  restored: { message: "Client restored.", tone: "success" },
  activated: { message: "Client activated.", tone: "success" },
  deactivated: { message: "Client deactivated.", tone: "success" },
  "invalid-id": { message: "Invalid client ID.", tone: "error" },
  "invalid-status": { message: "Invalid status.", tone: "error" },
  "not-found": { message: "Client not found.", tone: "error" },
  "delete-failed": {
    message: "Could not delete the client. Please try again.",
    tone: "error",
  },
  "restore-failed": {
    message: "Could not restore the client. Please try again.",
    tone: "error",
  },
  "status-failed": {
    message: "Could not change the client status. Please try again.",
    tone: "error",
  },
};

export async function ClientsDirectory({ searchParams }: ClientsDirectoryProps) {
  await requireAdmin();
  const params = await searchParams;
  const viewportCookie = (await cookies()).get(VIEWPORT_COOKIE_NAME)?.value;
  const pageSize = viewportCookie === "mobile" ? CLIENT_MOBILE_PAGE_SIZE : CLIENT_PAGE_SIZE;
  const gridState = parseClientsGridStateFromRecord(params);
  const flashCode = singleSearchParam(params, "flash");
  const flash = flashCode ? FLASH_MESSAGES[flashCode] : undefined;
  const editingId = parseClientId(singleSearchParam(params, "editing"));
  const creatingParam = singleSearchParam(params, "creating") === "true";
  const undoId = parseClientId(singleSearchParam(params, "undo"));

  const [initialList, editRow, undoRow] = await Promise.all([
    listClients({
      offset: gridState.offset,
      pageSize,
      sort: gridState.sort,
      order: gridState.order,
      filter: gridState.filter,
      ...(gridState.status ? { status: gridState.status } : {}),
    }),
    editingId ? getClientById(editingId) : Promise.resolve(null),
    undoId ? getClientById(undoId, { includeDeleted: true }) : Promise.resolve(null),
  ]);

  let list = initialList;
  let effectiveOffset = gridState.offset;
  if (list.rows.length === 0 && list.total > 0 && effectiveOffset > 0) {
    const lastOffset = Math.max(0, Math.floor((list.total - 1) / pageSize) * pageSize);
    if (lastOffset !== effectiveOffset) {
      effectiveOffset = lastOffset;
      list = await listClients({
        offset: effectiveOffset,
        pageSize,
        sort: gridState.sort,
        order: gridState.order,
        filter: gridState.filter,
        ...(gridState.status ? { status: gridState.status } : {}),
      });
    }
  }
  const effectiveGridState = { ...gridState, offset: effectiveOffset };

  const creating = creatingParam && !editRow;
  const hasPanel = Boolean(editRow || creating);
  const pendingUndo =
    undoRow && undoRow.deletedAt !== null ? { id: undoRow.id, name: undoRow.name } : undefined;
  const todayUtc = currentUtcDateIso();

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
          rows={list.rows}
          total={list.total}
          offset={effectiveGridState.offset}
          pageSize={pageSize}
          hasMore={list.hasMore}
          state={effectiveGridState}
          editingId={editRow?.id ?? null}
          creating={creating}
          pendingUndo={pendingUndo}
        />

        {hasPanel ? (
          <aside className="order-first lg:sticky lg:top-6 lg:order-none">
            {editRow ? (
              <ClientFormPanel
                key={`client-edit-${editRow.id}`}
                mode="edit"
                row={editRow}
                gridState={effectiveGridState}
                cancelHref={buildClientsHref(effectiveGridState)}
                defaultRegistered={todayUtc}
              />
            ) : (
              <ClientFormPanel
                key="client-create"
                mode="create"
                gridState={effectiveGridState}
                cancelHref={buildClientsHref(effectiveGridState)}
                defaultRegistered={todayUtc}
              />
            )}
          </aside>
        ) : null}
      </div>
    </div>
  );
}
