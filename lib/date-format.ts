const shortDateFormatter = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

/** Format an ISO timestamp or epoch-ms value as a short UTC date ("Dec 30, 2026"). */
export function formatShortDate(value: string | number): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return "\u2014";
  }
  return shortDateFormatter.format(date);
}
