"use client";

import Link from "next/link";
import { useActionState, type ReactNode } from "react";
import { createClientAction, updateClientAction } from "@/app/clients/actions";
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

const INPUT_CLASS =
  "min-h-11 w-full rounded-xl border border-control bg-background px-3.5 text-base transition-colors placeholder:text-muted focus:border-accent sm:text-sm";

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

function FieldError({ id, message }: { id: string; message: string | undefined }) {
  if (!message) {
    return null;
  }
  return (
    <p id={id} role="alert" className="text-xs font-medium text-danger">
      {message}
    </p>
  );
}

function Field({
  label,
  htmlFor,
  hint,
  error,
  errorId,
  children,
}: {
  label: string;
  htmlFor: string;
  hint?: string | undefined;
  error: string | undefined;
  errorId: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={htmlFor} className="text-sm font-medium">
        {label}
      </label>
      {children}
      {error ? (
        <FieldError id={errorId} message={error} />
      ) : hint ? (
        <p className="text-xs text-muted">{hint}</p>
      ) : null}
    </div>
  );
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

  const valueFor = (field: ClientFormField): string => {
    const submitted = state.values[field];
    return typeof submitted === "string" ? submitted : initialValues[field];
  };
  const errorFor = (field: ClientFormField): string | undefined => state.fieldErrors[field];
  const describedBy = (field: ClientFormField): string | undefined => {
    const error = errorFor(field);
    return error ? `client-${mode}-${field}-error` : undefined;
  };
  const errorId = (field: ClientFormField): string => `client-${mode}-${field}-error`;

  return (
    <form
      action={formAction}
      aria-busy={pending}
      className="flex flex-col gap-4 rounded-2xl border border-border bg-surface p-4 shadow-sm sm:p-5"
    >
      {mode === "edit" && row ? <input type="hidden" name="id" value={row.id} /> : null}
      <input type="hidden" name="_offset" value={gridState.offset} />
      <input type="hidden" name="_sort" value={gridState.sort} />
      <input type="hidden" name="_order" value={gridState.order} />
      <input type="hidden" name="_filter" value={gridState.filter} />
      <input type="hidden" name="_status" value={gridState.status ?? ""} />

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

      {state.formError ? (
        <p role="alert" className="rounded-xl border border-border bg-danger-surface px-3 py-2 text-sm font-medium text-danger">
          {state.formError}
        </p>
      ) : null}

      <Field
        label="Name"
        htmlFor={`client-${mode}-name`}
        hint={`At least ${CLIENT_NAME_MIN_LENGTH} characters.`}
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
          className={INPUT_CLASS}
        />
      </Field>

      <Field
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
          className={INPUT_CLASS}
        />
      </Field>

      <div className="grid grid-cols-2 gap-3">
        <Field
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
            className={INPUT_CLASS}
          >
            {CLIENT_ROLES.map((role) => (
              <option key={role} value={role}>
                {role}
              </option>
            ))}
          </select>
        </Field>

        <Field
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
            className={INPUT_CLASS}
          >
            {CLIENT_STATUSES.map((status) => (
              <option key={status} value={status}>
                {status === "Active" ? "Active" : "Inactive"}
              </option>
            ))}
          </select>
        </Field>
      </div>

      <Field
        label="Registered"
        htmlFor={`client-${mode}-registered`}
        hint="Date in 2026."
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
          className={INPUT_CLASS}
        />
      </Field>

      <div className="flex flex-wrap items-center gap-2 pt-1">
        <button
          type="submit"
          disabled={pending}
          className="inline-flex min-h-11 items-center justify-center rounded-xl bg-accent px-5 text-sm font-semibold text-accent-foreground transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60"
        >
          {pending ? "Saving…" : mode === "create" ? "Create client" : "Save changes"}
        </button>
        <Link
          href={cancelHref}
          className="inline-flex min-h-11 items-center justify-center rounded-xl border border-control bg-background px-4 text-sm font-medium transition-colors hover:bg-surface-muted"
        >
          Cancel
        </Link>
      </div>
    </form>
  );
}
