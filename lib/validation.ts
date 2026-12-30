import type { TodoFilter } from "@/lib/types";

export const MAX_TITLE_LENGTH = 200;
export const MAX_TODO_ID = 2_147_483_647;
export const MAX_EMAIL_LENGTH = 254;

export class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ValidationError";
  }
}

export function isTodoFilter(value: unknown): value is TodoFilter {
  return value === "all" || value === "active" || value === "completed";
}

export function normalizeTitle(value: unknown): string {
  if (typeof value !== "string") {
    throw new ValidationError("Title is required.");
  }

  const title = value.trim();
  if (title.length === 0) {
    throw new ValidationError("Title cannot be empty.");
  }
  if (title.length > MAX_TITLE_LENGTH) {
    throw new ValidationError(`Title must be ${MAX_TITLE_LENGTH} characters or fewer.`);
  }

  return title;
}

/**
 * Accepts a positive PostgreSQL INTEGER id as a number or decimal string.
 * Returns null for anything else so callers can respond gracefully.
 */
export function parsePositiveIntegerId(value: unknown): number | null {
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

export function parseTodoId(value: unknown): number | null {
  return parsePositiveIntegerId(value);
}

/** Loose email-shape check shared by auth and client validation. */
export function isPlausibleEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

/** Trims and lowercases an email address, returning null when it is not plausible. */
export function normalizeEmail(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }

  const email = value.trim().toLowerCase();
  if (email.length === 0 || email.length > MAX_EMAIL_LENGTH) {
    return null;
  }
  return isPlausibleEmail(email) ? email : null;
}
