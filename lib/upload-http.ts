/**
 * Pure helpers for safe upload download response headers. Untrusted filenames
 * are kept ASCII-only in the plain `filename` parameter and carried verbatim in
 * the RFC 8187 `filename*` parameter so non-ASCII names survive without header
 * injection.
 */

function escapeQuotedFilename(filename: string): string {
  return filename.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

/** Percent-encode the characters RFC 8187 allows in an `ext-value`. */
function encodeRfc8187(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

/**
 * Builds `Content-Disposition: attachment` for a user-supplied filename. CR/LF
 * are stripped so the name cannot inject a header.
 */
export function attachmentDisposition(filename: string): string {
  const cleanFilename = filename.replace(/[\r\n]/g, "");
  const asciiFilename = cleanFilename.replace(/[^\x20-\x7E]/g, "_");
  const asciiPart = escapeQuotedFilename(asciiFilename);

  if (asciiFilename === cleanFilename) {
    return `attachment; filename="${asciiPart}"`;
  }
  return `attachment; filename="${asciiPart}"; filename*=UTF-8''${encodeRfc8187(cleanFilename)}`;
}
