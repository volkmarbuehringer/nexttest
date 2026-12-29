import {
  LIST_FILTER_MAX_LENGTH,
  isSidebarSort,
  type SidebarSort,
} from "@/lib/list-types";

export const LIST_SUMMARY_DEFAULT_LIMIT = 20;
export const LIST_SUMMARY_MAX_LIMIT = 100;
export const LIST_TARGETS_DEFAULT_LIMIT = 100;

/** Parse an integer query parameter; blank, fractional, and unsafe values are undefined. */
export function parseIntegerParam(raw: string | null | undefined): number | undefined {
  if (raw == null || raw.trim() === "") {
    return undefined;
  }
  const value = Number(raw);
  return Number.isSafeInteger(value) ? value : undefined;
}

/** Parse a grid offset; anything that is not a non-negative safe integer is 0. */
export function parseOffsetParam(raw: string | null | undefined): number {
  const value = parseIntegerParam(raw);
  return value !== undefined && value > 0 ? value : 0;
}

/** Parse a row limit; invalid values fall back to the default and larger values clamp. */
export function parseLimitParam(
  raw: string | null | undefined,
  defaultValue: number,
  max: number,
): number {
  const value = parseIntegerParam(raw);
  if (value === undefined || value < 1) {
    return Math.min(defaultValue, max);
  }
  return Math.min(value, max);
}

export function parseListFilter(raw: string | null | undefined): string | undefined {
  const trimmed = raw?.trim();
  if (!trimmed) {
    return undefined;
  }
  return trimmed.slice(0, LIST_FILTER_MAX_LENGTH);
}

export function parseSidebarSort(raw: string | null | undefined): SidebarSort {
  return isSidebarSort(raw) ? raw : "recent";
}

/** Escape LIKE wildcards so user text is matched literally. */
export function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}

/** Build the parameterized `%term%` pattern used by list search, or undefined. */
export function buildListSearchPattern(raw: string | null | undefined): string | undefined {
  const filter = parseListFilter(raw);
  if (!filter) {
    return undefined;
  }
  return `%${escapeLikePattern(filter)}%`;
}

export function parsePositiveListId(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isInteger(value) && value >= 1 && value <= 2_147_483_647 ? value : null;
  }
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  if (!/^[1-9]\d*$/.test(trimmed)) {
    return null;
  }
  const id = Number(trimmed);
  return Number.isSafeInteger(id) && id >= 1 && id <= 2_147_483_647 ? id : null;
}
