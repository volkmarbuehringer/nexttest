"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { ClientFormState } from "@/lib/action-state";
import { requireAdmin } from "@/lib/auth";
import {
  CLIENTS_SERVICE_PATH,
  buildClientsHrefForPath,
  parseClientsGridStateFromFormData,
  type ClientsGridState,
  type ClientsHrefExtras,
} from "@/lib/client-params";
import {
  isClientStatus,
  isClientStatusActive,
  type ClientStatus,
} from "@/lib/client-constants";
import {
  CLIENT_VALIDATION_MESSAGES,
  parseClientId,
  readClientFormInput,
  readClientFormValues,
  validateClientCreate,
  validateClientUpdate,
} from "@/lib/client-validation";
import {
  ClientsServiceError,
  createClient,
  deleteClient,
  getClient,
  updateClient,
  type ServiceClient,
  type ServiceClientInput,
} from "@/lib/clients-service";

const GENERIC_ERROR = "Something went wrong. Please try again.";

function clientsServiceHref(
  state: ClientsGridState,
  extras: ClientsHrefExtras = {},
): string {
  return buildClientsHrefForPath(CLIENTS_SERVICE_PATH, state, {}, extras);
}

function revalidateClientsService(): void {
  revalidatePath(CLIENTS_SERVICE_PATH);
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

function isDuplicateEmailError(error: unknown): boolean {
  return (
    error instanceof ClientsServiceError &&
    error.status === 409 &&
    /already exists/i.test(error.message)
  );
}

export async function createServiceClientAction(
  _previousState: ClientFormState,
  formData: FormData,
): Promise<ClientFormState> {
  await requireAdmin();
  const gridState = parseClientsGridStateFromFormData(formData);
  const rawValues = readClientFormValues(formData);
  const parsed = validateClientCreate(readClientFormInput(formData));

  if (!parsed.ok) {
    return validationState(rawValues, parsed.fieldErrors);
  }

  const data = parsed.value;
  const input: ServiceClientInput = {
    name: data.name,
    email: data.email,
    role: data.role,
    status: data.status,
    registered: data.registered,
  };

  let created: ServiceClient;
  try {
    created = await createClient(input);
  } catch (error) {
    if (isDuplicateEmailError(error)) {
      return validationState(rawValues, {
        email: CLIENT_VALIDATION_MESSAGES.emailTaken,
      });
    }
    console.error("Create client via service failed:", error);
    return { values: rawValues, fieldErrors: {}, formError: GENERIC_ERROR };
  }

  revalidateClientsService();
  return redirect(clientsServiceHref(gridState, { editing: created.id, flash: "created" }));
}

export async function updateServiceClientAction(
  _previousState: ClientFormState,
  formData: FormData,
): Promise<ClientFormState> {
  await requireAdmin();
  const gridState = parseClientsGridStateFromFormData(formData);
  const rawValues = readClientFormValues(formData);
  const id = parseClientId(formData.get("id"));

  if (id === null) {
    return redirect(clientsServiceHref(gridState, { flash: "invalid-id" }));
  }

  const parsed = validateClientUpdate(readClientFormInput(formData));
  if (!parsed.ok) {
    return validationState(rawValues, parsed.fieldErrors);
  }

  // The webservice PUT replaces the whole record and applies defaults to
  // omitted optional fields, so load the current row to preserve them.
  let current: ServiceClient;
  try {
    current = await getClient(id);
  } catch (error) {
    if (error instanceof ClientsServiceError && error.status === 404) {
      return redirect(clientsServiceHref(gridState, { flash: "not-found" }));
    }
    console.error("Load client via service failed:", error);
    return { values: rawValues, fieldErrors: {}, formError: GENERIC_ERROR };
  }

  const data = parsed.value;
  const input: ServiceClientInput = {
    name: data.name,
    email: data.email,
    role: data.role ?? current.role,
    status: data.status ?? current.status,
    registered: data.registered ?? current.registered,
  };

  try {
    await updateClient(id, input);
  } catch (error) {
    if (error instanceof ClientsServiceError && error.status === 404) {
      return redirect(clientsServiceHref(gridState, { flash: "not-found" }));
    }
    if (isDuplicateEmailError(error)) {
      return validationState(rawValues, {
        email: CLIENT_VALIDATION_MESSAGES.emailTaken,
      });
    }
    console.error("Update client via service failed:", error);
    return { values: rawValues, fieldErrors: {}, formError: GENERIC_ERROR };
  }

  revalidateClientsService();
  return redirect(clientsServiceHref(gridState, { editing: id, flash: "updated" }));
}

export async function deleteServiceClientAction(formData: FormData): Promise<void> {
  await requireAdmin();
  const gridState = parseClientsGridStateFromFormData(formData);
  const id = parseClientId(formData.get("id"));

  if (id === null) {
    redirect(clientsServiceHref(gridState, { flash: "invalid-id" }));
  }

  let failed = false;
  try {
    await deleteClient(id);
  } catch (error) {
    if (error instanceof ClientsServiceError && error.status === 404) {
      redirect(clientsServiceHref(gridState, { flash: "not-found" }));
    }
    console.error("Delete client via service failed:", error);
    failed = true;
  }

  if (failed) {
    redirect(clientsServiceHref(gridState, { flash: "delete-failed" }));
  }

  revalidateClientsService();
  // The webservice delete is permanent, so there is no undo row/restore flow.
  redirect(clientsServiceHref(gridState, { flash: "deleted" }));
}

export async function toggleServiceClientStatusAction(formData: FormData): Promise<void> {
  await requireAdmin();
  const gridState = parseClientsGridStateFromFormData(formData);
  const id = parseClientId(formData.get("id"));

  if (id === null) {
    redirect(clientsServiceHref(gridState, { flash: "invalid-id" }));
  }

  const hasDesiredStatus = formData.has("desired_status");
  const desiredStatus = parseDesiredStatus(formData);
  if (hasDesiredStatus && desiredStatus === undefined) {
    redirect(clientsServiceHref(gridState, { flash: "invalid-status" }));
  }

  let existing: ServiceClient;
  try {
    existing = await getClient(id);
  } catch (error) {
    if (error instanceof ClientsServiceError && error.status === 404) {
      redirect(clientsServiceHref(gridState, { flash: "not-found" }));
    }
    console.error("Load client via service failed:", error);
    redirect(clientsServiceHref(gridState, { flash: "status-failed" }));
  }

  const newStatus: ClientStatus =
    desiredStatus ?? (isClientStatusActive(existing.status) ? "Inactive" : "Active");

  if (existing.status !== newStatus) {
    try {
      await updateClient(id, {
        name: existing.name,
        email: existing.email,
        role: existing.role,
        status: newStatus,
        registered: existing.registered,
      });
    } catch (error) {
      if (error instanceof ClientsServiceError && error.status === 404) {
        redirect(clientsServiceHref(gridState, { flash: "not-found" }));
      }
      console.error("Toggle client status via service failed:", error);
      redirect(clientsServiceHref(gridState, { flash: "status-failed" }));
    }
  }

  revalidateClientsService();
  redirect(
    clientsServiceHref(gridState, {
      flash: newStatus === "Active" ? "activated" : "deactivated",
    }),
  );
}
