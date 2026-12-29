"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { ClientFormState } from "@/lib/action-state";
import { requireAdmin } from "@/lib/auth";
import {
  buildClientsHref,
  parseClientsGridStateFromFormData,
} from "@/lib/client-params";
import {
  isClientStatus,
  isClientStatusActive,
  type ClientStatus,
} from "@/lib/client-constants";
import {
  ClientValidationError,
  parseClientId,
  readClientFormInput,
  readClientFormValues,
} from "@/lib/client-validation";
import {
  createClient,
  getClientById,
  restoreClient,
  setClientStatus,
  softDeleteClient,
  updateClient,
} from "@/lib/clients";
import type { Client } from "@/lib/types";

const GENERIC_ERROR = "Something went wrong. Please try again.";

function revalidateClients(): void {
  revalidatePath("/clients");
}

function parseDesiredStatus(formData: FormData): ClientStatus | undefined {
  const raw = formData.get("desired_status");
  return isClientStatus(raw) ? raw : undefined;
}

function validationState(
  rawValues: Record<string, string>,
  fieldErrors: ClientFormState["fieldErrors"],
): ClientFormState {
  return { values: rawValues, fieldErrors, formError: null };
}

export async function createClientAction(
  _previousState: ClientFormState,
  formData: FormData,
): Promise<ClientFormState> {
  await requireAdmin();
  const gridState = parseClientsGridStateFromFormData(formData);
  const rawValues = readClientFormValues(formData);
  const input = readClientFormInput(formData);

  let created: Client;
  try {
    created = await createClient(input);
  } catch (error) {
    if (error instanceof ClientValidationError) {
      return validationState(rawValues, error.fieldErrors);
    }
    console.error("Create client failed:", error);
    return { values: rawValues, fieldErrors: {}, formError: GENERIC_ERROR };
  }

  revalidateClients();
  return redirect(buildClientsHref(gridState, {}, { editing: created.id, flash: "created" }));
}

export async function updateClientAction(
  _previousState: ClientFormState,
  formData: FormData,
): Promise<ClientFormState> {
  await requireAdmin();
  const gridState = parseClientsGridStateFromFormData(formData);
  const rawValues = readClientFormValues(formData);
  const input = readClientFormInput(formData);
  const id = parseClientId(formData.get("id"));

  if (id === null) {
    return redirect(buildClientsHref(gridState, {}, { flash: "invalid-id" }));
  }

  let updated: Client | null;
  try {
    updated = await updateClient(id, input);
  } catch (error) {
    if (error instanceof ClientValidationError) {
      return validationState(rawValues, error.fieldErrors);
    }
    console.error("Update client failed:", error);
    return { values: rawValues, fieldErrors: {}, formError: GENERIC_ERROR };
  }

  if (!updated) {
    return redirect(buildClientsHref(gridState, {}, { flash: "not-found" }));
  }

  revalidateClients();
  return redirect(buildClientsHref(gridState, {}, { editing: updated.id, flash: "updated" }));
}

export async function deleteClientAction(formData: FormData): Promise<void> {
  await requireAdmin();
  const gridState = parseClientsGridStateFromFormData(formData);
  const id = parseClientId(formData.get("id"));

  if (id === null) {
    redirect(buildClientsHref(gridState, {}, { flash: "invalid-id" }));
  }

  let deleted: Client | null = null;
  let failed = false;
  try {
    deleted = await softDeleteClient(id);
  } catch (error) {
    console.error("Delete client failed:", error);
    failed = true;
  }

  if (failed) {
    redirect(buildClientsHref(gridState, {}, { flash: "delete-failed" }));
  }
  if (!deleted) {
    redirect(buildClientsHref(gridState, {}, { flash: "not-found" }));
  }

  revalidateClients();
  redirect(buildClientsHref(gridState, {}, { flash: "deleted", undo: deleted.id }));
}

export async function restoreClientAction(formData: FormData): Promise<void> {
  await requireAdmin();
  const gridState = parseClientsGridStateFromFormData(formData);
  const id = parseClientId(formData.get("id"));

  if (id === null) {
    redirect(buildClientsHref(gridState, {}, { flash: "invalid-id" }));
  }

  let result: Awaited<ReturnType<typeof restoreClient>> = "not-found";
  try {
    result = await restoreClient(id);
  } catch (error) {
    console.error("Restore client failed:", error);
    redirect(buildClientsHref(gridState, {}, { flash: "restore-failed" }));
  }

  if (result === "not-found") {
    redirect(buildClientsHref(gridState, {}, { flash: "not-found" }));
  }

  revalidateClients();
  redirect(buildClientsHref(gridState, {}, { flash: "restored" }));
}

export async function toggleClientStatusAction(formData: FormData): Promise<void> {
  await requireAdmin();
  const gridState = parseClientsGridStateFromFormData(formData);
  const id = parseClientId(formData.get("id"));

  if (id === null) {
    redirect(buildClientsHref(gridState, {}, { flash: "invalid-id" }));
  }

  const hasDesiredStatus = formData.has("desired_status");
  const desiredStatus = parseDesiredStatus(formData);
  if (hasDesiredStatus && desiredStatus === undefined) {
    redirect(buildClientsHref(gridState, {}, { flash: "invalid-status" }));
  }

  let existing: Client | null = null;
  let failed = false;
  try {
    existing = await getClientById(id);
  } catch (error) {
    console.error("Load client failed:", error);
    failed = true;
  }
  if (failed) {
    redirect(buildClientsHref(gridState, {}, { flash: "status-failed" }));
  }
  if (!existing) {
    redirect(buildClientsHref(gridState, {}, { flash: "not-found" }));
  }

  const newStatus: ClientStatus =
    desiredStatus ?? (isClientStatusActive(existing.status) ? "Inactive" : "Active");

  if (existing.status !== newStatus) {
    try {
      await setClientStatus(id, newStatus);
    } catch (error) {
      console.error("Toggle client status failed:", error);
      failed = true;
    }
  }
  if (failed) {
    redirect(buildClientsHref(gridState, {}, { flash: "status-failed" }));
  }

  revalidateClients();
  redirect(
    buildClientsHref(gridState, {}, { flash: newStatus === "Active" ? "activated" : "deactivated" }),
  );
}
