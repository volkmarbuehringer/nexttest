"use client";

import Link from "next/link";
import { useActionState } from "react";
import { createClientAction, updateClientAction } from "@/app/clients/actions";
import { FormError } from "@/components/form/form-error";
import { FormField } from "@/components/form/form-field";
import { HiddenFields } from "@/components/form/hidden-fields";
import {
  FORM_CONTROL_CLASS,
  SECONDARY_BUTTON_CLASS,
} from "@/components/form/form-styles";
import { SubmitButton } from "@/components/form/submit-button";
import type { ClientFormMode, ClientFormState } from "@/lib/action-state";
import {
  CLIENT_EMAIL_MAX_LENGTH,
  CLIENT_NAME_MAX_LENGTH,
  CLIENT_NAME_MIN_LENGTH,
  CLIENT_ROLES,
  CLIENT_STATUSES,
  isClientRole,
  isClientStatus,
  CLIENT_DEFAULT_ROLE,
  CLIENT_DEFAULT_STATUS,
} from "@/lib/client-constants";
import type { ClientsGridState } from "@/lib/client-params";
import {
  formatIsoDateUtc,
  type ClientFormField,
  type ClientFormValues,
} from "@/lib/client-validation";
import type { ClientRow } from "@/lib/types";

type ClientFormAction = (
  previousState: ClientFormState,
  formData: FormData,
) => Promise<ClientFormState>;

interface ClientFormPanelProps {
  mode: ClientFormMode;
  row?: ClientRow | undefined;
  gridState: ClientsGridState;
  cancelHref: string;
  defaultRegistered: string;
  createAction?: ClientFormAction | undefined;
  updateAction?: ClientFormAction | undefined;
}

function initialValuesFor(
  mode: ClientFormMode,
  row: ClientRow | undefined,
  defaultRegistered: string,
): ClientFormValues {
  if (mode === "edit" && row) {
    return {
      name: row.name,
      email: row.email,
      role: isClientRole(row.role) ? row.role : CLIENT_DEFAULT_ROLE,
      status: isClientStatus(row.status) ? row.status : CLIENT_DEFAULT_STATUS,
      registered: formatIsoDateUtc(row.registered),
    };
  }
  return {
    name: "",
    email: "",
    role: CLIENT_DEFAULT_ROLE,
    status: CLIENT_DEFAULT_STATUS,
    registered: defaultRegistered,
  };
}

export function ClientFormPanel({
  mode,
  row,
  gridState,
  cancelHref,
  defaultRegistered,
  createAction,
  updateAction,
}: ClientFormPanelProps) {
  const initialValues = initialValuesFor(mode, row, defaultRegistered);
  const initialFormState: ClientFormState = {
    values: initialValues,
    fieldErrors: {},
    formError: null,
  };
  const action =
    mode === "create"
      ? (createAction ?? createClientAction)
      : (updateAction ?? updateClientAction);
  const [state, formAction, pending] = useActionState(action, initialFormState);
  const gridStateEntries = [
    { name: "_offset", value: gridState.offset },
    { name: "_sort", value: gridState.sort },
    { name: "_order", value: gridState.order },
    { name: "_filter", value: gridState.filter },
    { name: "_status", value: gridState.status ?? "" },
  ];

  const valueFor = (field: ClientFormField): string => {
    const submitted = state.values[field];
    return typeof submitted === "string" ? submitted : initialValues[field];
  };
  const errorFor = (field: ClientFormField): string | undefined => state.fieldErrors[field];
  const errorId = (field: ClientFormField): string => `client-${mode}-${field}-error`;
  const hintId = (field: ClientFormField): string => `client-${mode}-${field}-hint`;
  const describedBy = (field: ClientFormField): string | undefined => {
    if (errorFor(field)) {
      return errorId(field);
    }
    if (field === "name" || field === "registered") {
      return hintId(field);
    }
    return undefined;
  };

  return (
    <form
      action={formAction}
      aria-busy={pending}
      className="flex flex-col gap-4 rounded-2xl border border-border bg-surface p-4 shadow-sm sm:p-5"
    >
      {mode === "edit" && row ? <input type="hidden" name="id" value={row.id} /> : null}
      <HiddenFields entries={gridStateEntries} />

      <div className="flex items-center gap-2">
        {mode === "edit" && row ? (
          <span className="rounded-md bg-surface-muted px-2 py-0.5 font-mono text-xs font-semibold text-muted">
            #{row.id}
          </span>
        ) : null}
        <h2 className="text-lg font-semibold tracking-tight">
          {mode === "create" ? "New client" : "Edit client"}
        </h2>
      </div>

      <FormError message={state.formError} />

      <FormField
        label="Name"
        htmlFor={`client-${mode}-name`}
        hint={`At least ${CLIENT_NAME_MIN_LENGTH} characters.`}
        hintId={hintId("name")}
        error={errorFor("name")}
        errorId={errorId("name")}
      >
        <input
          id={`client-${mode}-name`}
          name="name"
          type="text"
          required
          minLength={CLIENT_NAME_MIN_LENGTH}
          maxLength={CLIENT_NAME_MAX_LENGTH}
          defaultValue={valueFor("name")}
          placeholder="Full name"
          autoComplete="off"
          aria-invalid={errorFor("name") ? true : undefined}
          aria-describedby={describedBy("name")}
          className={FORM_CONTROL_CLASS}
        />
      </FormField>

      <FormField
        label="Email"
        htmlFor={`client-${mode}-email`}
        error={errorFor("email")}
        errorId={errorId("email")}
      >
        <input
          id={`client-${mode}-email`}
          name="email"
          type="email"
          required
          maxLength={CLIENT_EMAIL_MAX_LENGTH}
          defaultValue={valueFor("email")}
          placeholder="user@example.com"
          autoComplete="off"
          aria-invalid={errorFor("email") ? true : undefined}
          aria-describedby={describedBy("email")}
          className={FORM_CONTROL_CLASS}
        />
      </FormField>

      <div className="grid grid-cols-2 gap-3">
        <FormField
          label="Role"
          htmlFor={`client-${mode}-role`}
          error={errorFor("role")}
          errorId={errorId("role")}
        >
          <select
            id={`client-${mode}-role`}
            name="role"
            defaultValue={valueFor("role")}
            aria-invalid={errorFor("role") ? true : undefined}
            aria-describedby={describedBy("role")}
            className={FORM_CONTROL_CLASS}
          >
            {CLIENT_ROLES.map((role) => (
              <option key={role} value={role}>
                {role}
              </option>
            ))}
          </select>
        </FormField>

        <FormField
          label="Status"
          htmlFor={`client-${mode}-status`}
          error={errorFor("status")}
          errorId={errorId("status")}
        >
          <select
            id={`client-${mode}-status`}
            name="status"
            defaultValue={valueFor("status")}
            aria-invalid={errorFor("status") ? true : undefined}
            aria-describedby={describedBy("status")}
            className={FORM_CONTROL_CLASS}
          >
            {CLIENT_STATUSES.map((status) => (
              <option key={status} value={status}>
                {status === "Active" ? "Active" : "Inactive"}
              </option>
            ))}
          </select>
        </FormField>
      </div>

      <FormField
        label="Registered"
        htmlFor={`client-${mode}-registered`}
        hint="Date in 2026."
        hintId={hintId("registered")}
        error={errorFor("registered")}
        errorId={errorId("registered")}
      >
        <input
          id={`client-${mode}-registered`}
          name="registered"
          type="date"
          required
          defaultValue={valueFor("registered")}
          aria-invalid={errorFor("registered") ? true : undefined}
          aria-describedby={describedBy("registered")}
          className={FORM_CONTROL_CLASS}
        />
      </FormField>

      <div className="flex flex-wrap items-center gap-2 pt-1">
        <SubmitButton pending={pending} pendingLabel="Saving…">
          {mode === "create" ? "Create client" : "Save changes"}
        </SubmitButton>
        <Link href={cancelHref} className={SECONDARY_BUTTON_CLASS}>
          Cancel
        </Link>
      </div>
    </form>
  );
}
