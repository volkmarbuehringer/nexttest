import type { ClientFormState } from "@/lib/action-state";
import { isClientStatus, type ClientStatus } from "@/lib/client-constants";

export const GENERIC_CLIENT_ACTION_ERROR = "Something went wrong. Please try again.";

export function parseDesiredStatus(formData: FormData): ClientStatus | undefined {
  const raw = formData.get("desired_status");
  return isClientStatus(raw) ? raw : undefined;
}

export function validationState(
  rawValues: Record<string, string>,
  fieldErrors: ClientFormState["fieldErrors"],
): ClientFormState {
  return { values: rawValues, fieldErrors, formError: null };
}
