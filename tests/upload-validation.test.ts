import { describe, expect, it } from "vitest";
import { attachmentDisposition } from "@/lib/upload-http";
import {
  ALLOWED_EXTENSIONS,
  MAX_UPLOAD_BYTES,
  MAX_UPLOAD_FILES,
  MAX_UPLOAD_REQUEST_BYTES,
  UPLOAD_ACCEPT,
  UPLOAD_ERROR_MESSAGES,
  extensionOf,
  formatBytes,
  formatUploadType,
  isUploadErrorCode,
  normalizeMimeType,
  parseUploadErrorCode,
  parseUploadId,
  uploadErrorMessage,
  validateUploadMetadata,
} from "@/lib/upload-validation";

describe("upload policy", () => {
  it("derives the accept list and request budget from shared constants", () => {
    expect(UPLOAD_ACCEPT.split(",").toSorted()).toEqual([...ALLOWED_EXTENSIONS].toSorted());
    expect(MAX_UPLOAD_BYTES).toBe(50 * 1024 * 1024);
    expect(MAX_UPLOAD_FILES).toBe(20);
    expect(MAX_UPLOAD_REQUEST_BYTES).toBe(MAX_UPLOAD_FILES * MAX_UPLOAD_BYTES + 1024 * 1024);
  });

  it("normalizes MIME types and extracts extensions", () => {
    expect(normalizeMimeType("Text/Plain; charset=utf-8")).toBe("text/plain");
    expect(normalizeMimeType("  IMAGE/PNG  ")).toBe("image/png");
    expect(normalizeMimeType("")).toBe("");
    expect(extensionOf("Report.PDF")).toBe(".pdf");
    expect(extensionOf("README")).toBeUndefined();
  });

  it("accepts the allowed extension and media-type pairs", () => {
    expect(validateUploadMetadata({ name: "photo.png", type: "image/png" })).toBeNull();
    expect(validateUploadMetadata({ name: "doc.pdf", type: "application/pdf" })).toBeNull();
    expect(validateUploadMetadata({ name: "note.txt", type: "text/plain; charset=utf-8" })).toBeNull();
    expect(validateUploadMetadata({ name: "data.csv", type: "text/plain" })).toBeNull();
    expect(validateUploadMetadata({ name: "data.json", type: "application/json" })).toBeNull();
    expect(validateUploadMetadata({ name: "feed.xml", type: "text/xml" })).toBeNull();
  });

  it("rejects disallowed extensions, mismatched types, and path-like names", () => {
    expect(validateUploadMetadata({ name: "script.js", type: "text/javascript" })).toBe(
      "invalid_type",
    );
    expect(validateUploadMetadata({ name: "photo.png", type: "text/plain" })).toBe("invalid_type");
    expect(validateUploadMetadata({ name: "README", type: "text/plain" })).toBe("invalid_type");
    expect(validateUploadMetadata({ name: "../note.txt", type: "text/plain" })).toBe(
      "invalid_name",
    );
    expect(validateUploadMetadata({ name: "sub\\note.txt", type: "text/plain" })).toBe(
      "invalid_name",
    );
    expect(validateUploadMetadata({ name: ".txt", type: "text/plain" })).toBe("invalid_name");
    expect(validateUploadMetadata({ name: " .txt", type: "text/plain" })).toBe("invalid_name");
    expect(validateUploadMetadata({ name: "bad\nname.txt", type: "text/plain" })).toBe(
      "invalid_name",
    );
    expect(validateUploadMetadata({ name: "bad\u0000name.txt", type: "text/plain" })).toBe(
      "invalid_name",
    );
    expect(
      validateUploadMetadata({ name: `${"a".repeat(252)}.txt`, type: "text/plain" }),
    ).toBe("invalid_name");
    expect(
      validateUploadMetadata({ name: `${"a".repeat(251)}.txt`, type: "text/plain" }),
    ).toBeNull();
  });
});

describe("upload error codes", () => {
  it("resolves only known error codes and ignores prototype properties", () => {
    expect(parseUploadErrorCode("file_too_large")).toBe("file_too_large");
    expect(parseUploadErrorCode("no_file")).toBe("no_file");
    expect(parseUploadErrorCode("unknown")).toBeNull();
    expect(parseUploadErrorCode("toString")).toBeNull();
    expect(parseUploadErrorCode("__proto__")).toBeNull();
    expect(parseUploadErrorCode(null)).toBeNull();
    expect(isUploadErrorCode("toString")).toBe(false);
  });

  it("builds limit messages from the shared constants", () => {
    expect(uploadErrorMessage("file_too_large")).toBe(
      UPLOAD_ERROR_MESSAGES.file_too_large,
    );
    expect(UPLOAD_ERROR_MESSAGES.file_too_large).toContain(formatBytes(MAX_UPLOAD_BYTES));
    expect(UPLOAD_ERROR_MESSAGES.too_many_files).toContain(String(MAX_UPLOAD_FILES));
  });

  it("parses positive upload ids within the PostgreSQL int4 range", () => {
    expect(parseUploadId("42")).toBe(42);
    expect(parseUploadId(7)).toBe(7);
    expect(parseUploadId(" 12 ")).toBe(12);
    expect(parseUploadId("0")).toBeNull();
    expect(parseUploadId("-1")).toBeNull();
    expect(parseUploadId("1.5")).toBeNull();
    expect(parseUploadId("abc")).toBeNull();
    expect(parseUploadId("")).toBeNull();
    expect(parseUploadId(null)).toBeNull();
    expect(parseUploadId("2147483648")).toBeNull();
  });
});

describe("upload formatting and headers", () => {
  it("formats MIME labels and byte sizes", () => {
    expect(formatUploadType("image/webp")).toBe("Image");
    expect(formatUploadType("application/pdf")).toBe("PDF");
    expect(formatUploadType("text/csv")).toBe("CSV");
    expect(formatUploadType("application/octet-stream")).toBe("application/octet-stream");
    expect(formatUploadType("")).toBe("—");
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(50 * 1024 * 1024)).toBe("50 MB");
    expect(formatBytes(-1)).toBe("—");
  });

  it("builds a safe attachment disposition with ASCII and RFC 8187 filenames", () => {
    expect(attachmentDisposition("note.txt")).toBe('attachment; filename="note.txt"');
    expect(attachmentDisposition('quo"te.txt')).toBe('attachment; filename="quo\\"te.txt"');
    expect(attachmentDisposition("line\r\nbreak.txt")).toBe(
      'attachment; filename="linebreak.txt"',
    );
    expect(attachmentDisposition("résumé.txt")).toBe(
      'attachment; filename="r_sum_.txt"; filename*=UTF-8\'\'r%C3%A9sum%C3%A9.txt',
    );
  });
});
