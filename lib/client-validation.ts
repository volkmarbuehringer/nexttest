import {
  CLIENT_DEFAULT_ROLE,
  CLIENT_DEFAULT_STATUS,
  CLIENT_EMAIL_MAX_LENGTH,
  CLIENT_NAME_MAX_LENGTH,
  CLIENT_NAME_MIN_LENGTH,
  CLIENT_REGISTERED_YEAR,
  isClientRole,
  isClientStatus,
  type ClientRole,
  type ClientStatus,
} from "@/lib/client-constants";
import { MAX_TODO_ID, ValidationError } from "@/lib/validation";

export const CLIENT_FORM_FIELDS = ["name", "email", "role", "status", "registered"] as const;

export type ClientFormField = (typeof CLIENT_FORM_FIELDS)[number];

export type ClientFormValues = Record<ClientFormField, string>;

export type ClientFormInput = Partial<Record<ClientFormField, unknown>>;

export type ClientFieldErrors = Partial<Record<ClientFormField, string>>;

export interface ClientCreateData {
  name: string;
  email: string;
  role: ClientRole;
  status: ClientStatus;
  registered: number;
}

export interface ClientUpdateData {
  name: string;
  email: string;
  role?: ClientRole;
  status?: ClientStatus;
  registered?: number;
}

export type ClientValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; fieldErrors: ClientFieldErrors };

export class ClientValidationError extends ValidationError {
  readonly fieldErrors: ClientFieldErrors;

  constructor(fieldErrors: ClientFieldErrors, message?: string) {
    const firstError = Object.values(fieldErrors).find((value) => value !== undefined);
    super(message ?? firstError ?? "Invalid client data.");
    this.name = "ClientValidationError";
    this.fieldErrors = { ...fieldErrors };
  }
}

export const CLIENT_VALIDATION_MESSAGES = {
  nameMin: `Name must be at least ${CLIENT_NAME_MIN_LENGTH} characters.`,
  nameMax: `Name must be ${CLIENT_NAME_MAX_LENGTH} characters or fewer.`,
  emailInvalid: "Enter a valid email address.",
  emailMax: `Email must be ${CLIENT_EMAIL_MAX_LENGTH} characters or fewer.`,
  roleInvalid: "Invalid role.",
  statusInvalid: "Invalid status.",
  registeredInvalid: `Enter a valid date in ${CLIENT_REGISTERED_YEAR}.`,
  emailTaken: "A client with this email already exists.",
} as const;

/** Accepts a positive PostgreSQL INTEGER id, mirroring the todo id rules. */
export function parseClientId(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isInteger(value) && value >= 1 && value <= MAX_TODO_ID ? value : null;
  }
  if (typeof value !== "string") {
    return null;
  }

  const trimmed = value.trim();
  if (!/^[1-9]\d*$/.test(trimmed)) {
    return null;
  }
  const id = Number(trimmed);
  return Number.isSafeInteger(id) && id >= 1 && id <= MAX_TODO_ID ? id : null;
}

/** Parses a strict `YYYY-MM-DD` date as UTC midnight; rejects rollovers like 2026-02-30. */
export function parseIsoDateUtc(value: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) {
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const ms = Date.UTC(year, month - 1, day);
  const date = new Date(ms);
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return ms;
}

export function formatIsoDateUtc(epochMs: number): string {
  const date = new Date(epochMs);
  if (Number.isNaN(date.getTime())) {
    return "";
  }
  return date.toISOString().slice(0, 10);
}

/** Today's UTC calendar date, used as the create form's default registration day. */
export function currentUtcDateIso(): string {
  return formatIsoDateUtc(Date.now());
}

export function isClientRegisteredDate(value: string): boolean {
  const ms = parseIsoDateUtc(value);
  return ms !== null && new Date(ms).getUTCFullYear() === CLIENT_REGISTERED_YEAR;
}

export function readClientFormValues(formData: FormData): ClientFormValues {
  const values = {} as ClientFormValues;
  for (const key of CLIENT_FORM_FIELDS) {
    const value = formData.get(key);
    values[key] = typeof value === "string" ? value : "";
  }
  return values;
}

/** Preserves omitted optional fields as undefined so updates can leave them unchanged. */
export function readClientFormInput(formData: FormData): ClientFormInput {
  const input: ClientFormInput = {};
  for (const key of CLIENT_FORM_FIELDS) {
    if (!formData.has(key)) {
      continue;
    }
    const value = formData.get(key);
    input[key] = typeof value === "string" ? value : undefined;
  }
  return input;
}

interface NormalizedClientFields {
  name: string;
  email: string;
  role?: ClientRole;
  status?: ClientStatus;
  registered?: number;
}

function parseOptionalRole(value: unknown, fieldErrors: ClientFieldErrors): ClientRole | undefined {
  if (value === undefined || value === null || value === "") {
    return undefined;
  }
  if (!isClientRole(value)) {
    fieldErrors.role = CLIENT_VALIDATION_MESSAGES.roleInvalid;
    return undefined;
  }
  return value;
}

function parseOptionalStatus(
  value: unknown,
  fieldErrors: ClientFieldErrors,
): ClientStatus | undefined {
  if (value === undefined || value === null || value === "") {
    return undefined;
  }
  if (!isClientStatus(value)) {
    fieldErrors.status = CLIENT_VALIDATION_MESSAGES.statusInvalid;
    return undefined;
  }
  return value;
}

function parseOptionalRegistered(
  value: unknown,
  fieldErrors: ClientFieldErrors,
): number | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value === "number") {
    const date = new Date(value);
    if (
      !Number.isSafeInteger(value) ||
      Number.isNaN(date.getTime()) ||
      date.getUTCFullYear() !== CLIENT_REGISTERED_YEAR
    ) {
      fieldErrors.registered = CLIENT_VALIDATION_MESSAGES.registeredInvalid;
      return undefined;
    }
    return value;
  }
  if (typeof value !== "string") {
    fieldErrors.registered = CLIENT_VALIDATION_MESSAGES.registeredInvalid;
    return undefined;
  }
  const trimmed = value.trim();
  if (trimmed === "" || trimmed === "0") {
    return undefined;
  }
  if (!isClientRegisteredDate(trimmed)) {
    fieldErrors.registered = CLIENT_VALIDATION_MESSAGES.registeredInvalid;
    return undefined;
  }
  const ms = parseIsoDateUtc(trimmed);
  if (ms === null) {
    fieldErrors.registered = CLIENT_VALIDATION_MESSAGES.registeredInvalid;
    return undefined;
  }
  return ms;
}

function parseClientFields(input: ClientFormInput): ClientValidationResult<NormalizedClientFields> {
  const fieldErrors: ClientFieldErrors = {};

  const rawName = typeof input.name === "string" ? input.name.trim() : "";
  if (rawName.length < CLIENT_NAME_MIN_LENGTH) {
    fieldErrors.name = CLIENT_VALIDATION_MESSAGES.nameMin;
  } else if (rawName.length > CLIENT_NAME_MAX_LENGTH) {
    fieldErrors.name = CLIENT_VALIDATION_MESSAGES.nameMax;
  }

  const rawEmail = typeof input.email === "string" ? input.email.trim().toLowerCase() : "";
  if (rawEmail.length > CLIENT_EMAIL_MAX_LENGTH) {
    fieldErrors.email = CLIENT_VALIDATION_MESSAGES.emailMax;
  } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)) {
    fieldErrors.email = CLIENT_VALIDATION_MESSAGES.emailInvalid;
  }

  const role = parseOptionalRole(input.role, fieldErrors);
  const status = parseOptionalStatus(input.status, fieldErrors);
  const registered = parseOptionalRegistered(input.registered, fieldErrors);

  if (Object.keys(fieldErrors).length > 0) {
    return { ok: false, fieldErrors };
  }

  return {
    ok: true,
    value: {
      name: rawName,
      email: rawEmail,
      ...(role !== undefined ? { role } : {}),
      ...(status !== undefined ? { status } : {}),
      ...(registered !== undefined ? { registered } : {}),
    },
  };
}

export function validateClientCreate(input: ClientFormInput): ClientValidationResult<ClientCreateData> {
  const parsed = parseClientFields(input);
  if (!parsed.ok) {
    return parsed;
  }
  const fields = parsed.value;
  return {
    ok: true,
    value: {
      name: fields.name,
      email: fields.email,
      role: fields.role ?? CLIENT_DEFAULT_ROLE,
      status: fields.status ?? CLIENT_DEFAULT_STATUS,
      registered: fields.registered ?? Date.now(),
    },
  };
}

export function validateClientUpdate(input: ClientFormInput): ClientValidationResult<ClientUpdateData> {
  const parsed = parseClientFields(input);
  if (!parsed.ok) {
    return parsed;
  }
  return { ok: true, value: parsed.value };
}
