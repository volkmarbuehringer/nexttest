/** Escape LIKE wildcards so user text is matched literally. */
export function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}
