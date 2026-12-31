/**
 * Upload policy and pure helpers, shared by the `/admin/upload` page, the
 * multipart upload/download route handlers, and tests. Mirrors remix3test's
 * uploads validation (same allowlist, limits, and MIME-pair rules) without
 * importing any server-only or DOM-only APIs.
 */

/** Maximum size of a single uploaded file (bytes). */
export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

/** Maximum number of files accepted in one upload request. */
export const MAX_UPLOAD_FILES = 20;

/**
 * Whole multipart body budget: every allowed file plus framing overhead. Keeps
 * a full batch of maximum-size files from being rejected for multipart headers.
 */
export const MAX_UPLOAD_REQUEST_BYTES = MAX_UPLOAD_FILES * MAX_UPLOAD_BYTES + 1024 * 1024;

export const ALLOWED_EXTENSIONS = new Set([
  ".jpg",
  ".jpeg",
  ".png",
  ".gif",
  ".webp",
  ".pdf",
  ".txt",
  ".csv",
  ".json",
  ".xml",
]);

/** Comma-separated accept list for the file input. */
export const UPLOAD_ACCEPT = [...ALLOWED_EXTENSIONS].join(",");

/** Media types a file may declare for each allowed extension. */
const EXTENSION_MEDIA_TYPES: Record<string, readonly string[]> = {
  ".jpg": ["image/jpeg"],
  ".jpeg": ["image/jpeg"],
  ".png": ["image/png"],
  ".gif": ["image/gif"],
  ".webp": ["image/webp"],
  ".pdf": ["application/pdf"],
  ".txt": ["text/plain"],
  ".csv": ["text/csv", "text/plain"],
  ".json": ["application/json"],
  ".xml": ["application/xml", "text/xml"],
};

export type UploadErrorCode =
  | "file_too_large"
  | "too_many_files"
  | "no_file"
  | "invalid_type"
  | "invalid_name"
  | "invalid_request"
  | "store_failed"
  | "delete_failed"
  | "not_found";

const byteNumberFormat = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });

/** Format a byte count as a short human-readable size, e.g. `1.4 MB`. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) {
    return "—";
  }
  if (bytes < 1024) {
    return `${byteNumberFormat.format(bytes)} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${byteNumberFormat.format(bytes / 1024)} KB`;
  }
  return `${byteNumberFormat.format(bytes / (1024 * 1024))} MB`;
}

/** Human-friendly label for a stored media type in the uploads list. */
export function formatUploadType(mime: string): string {
  if (!mime) {
    return "—";
  }
  if (mime.startsWith("image/")) {
    return "Image";
  }
  if (mime === "application/pdf") {
    return "PDF";
  }
  if (mime === "text/plain") {
    return "Text";
  }
  if (mime === "text/csv") {
    return "CSV";
  }
  if (mime === "application/json") {
    return "JSON";
  }
  if (mime === "application/xml" || mime === "text/xml") {
    return "XML";
  }
  return mime;
}

/** Reduces a raw MIME type to its lower-cased media type without parameters. */
export function normalizeMimeType(mime: string): string {
  return mime.split(";")[0]?.trim().toLowerCase() ?? "";
}

/** Lower-cased file extension including the dot, or `undefined`. */
export function extensionOf(name: string): string | undefined {
  return name.toLowerCase().match(/\.[^.]+$/)?.[0];
}

export type UploadMetadataError = "invalid_name" | "invalid_type";

/**
 * Validates a file's untrusted name and declared media type against the shared
 * upload policy. Content is never written to a filesystem path, but path-like
 * names are still rejected so they cannot become misleading metadata.
 */
export function validateUploadMetadata(file: {
  name: string;
  type: string;
}): UploadMetadataError | null {
  if (
    file.name.length === 0 ||
    file.name.length > 255 ||
    /[\u0000-\u001F\u007F]/.test(file.name) ||
    file.name.includes("/") ||
    file.name.includes("\\")
  ) {
    return "invalid_name";
  }
  const extension = extensionOf(file.name);
  if (extension === undefined || !ALLOWED_EXTENSIONS.has(extension)) {
    return "invalid_type";
  }
  const dotIndex = file.name.lastIndexOf(".");
  if (dotIndex <= 0 || file.name.slice(0, dotIndex).trim().length === 0) {
    return "invalid_name";
  }
  const allowedTypes = EXTENSION_MEDIA_TYPES[extension];
  if (allowedTypes === undefined || !allowedTypes.includes(normalizeMimeType(file.type))) {
    return "invalid_type";
  }
  return null;
}

/**
 * Error copy keyed by the stable code carried in `?uploadError=`. Unknown codes
 * are ignored by the page (never resolved via prototype lookup).
 */
export const UPLOAD_ERROR_MESSAGES: Record<UploadErrorCode, string> = {
  file_too_large: `One file exceeds the maximum size of ${formatBytes(MAX_UPLOAD_BYTES)}.`,
  too_many_files: `Too many files in one upload (maximum ${MAX_UPLOAD_FILES}).`,
  no_file: "Choose at least one file to upload.",
  invalid_type: "This file type is not allowed.",
  invalid_name: "Invalid file name.",
  invalid_request: "The upload request could not be read. Please try again.",
  store_failed: "Upload failed. Please try again.",
  delete_failed: "The file could not be deleted. Please try again.",
  not_found: "The file was not found.",
};

/** Type guard for a stable upload error code. */
export function isUploadErrorCode(value: string | null | undefined): value is UploadErrorCode {
  return value !== null && value !== undefined && Object.hasOwn(UPLOAD_ERROR_MESSAGES, value);
}

/** Resolve an `?uploadError=` query value, ignoring unknown/prototype keys. */
export function parseUploadErrorCode(value: string | null | undefined): UploadErrorCode | null {
  return isUploadErrorCode(value) ? value : null;
}

/** Human-readable message for a stable error code. */
export function uploadErrorMessage(code: UploadErrorCode): string {
  return UPLOAD_ERROR_MESSAGES[code];
}

export const MAX_POSTGRES_INT4 = 2_147_483_647;

/** Parse a positive upload id from a route param or form field. */
export function parseUploadId(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isSafeInteger(value) && value > 0 && value <= MAX_POSTGRES_INT4 ? value : null;
  }
  if (typeof value !== "string" || !/^\d+$/.test(value.trim())) {
    return null;
  }
  const parsed = Number(value.trim());
  return Number.isSafeInteger(parsed) && parsed > 0 && parsed <= MAX_POSTGRES_INT4 ? parsed : null;
}
