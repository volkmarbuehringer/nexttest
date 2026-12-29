const MS_PER_MINUTE = 60_000;
const MS_PER_HOUR = 3_600_000;
const MS_PER_DAY = 86_400_000;

const absoluteFormatter = new Intl.DateTimeFormat("de-DE", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  timeZone: "UTC",
});

/**
 * Short German relative timestamp for the sidebar ("gerade eben", "vor 3 Min.",
 * ...). Falls back to a deterministic UTC date after a week.
 */
export function formatRelativeTimeDE(
  epochMs: number | null | undefined,
  nowMs: number = Date.now(),
): string {
  if (epochMs == null) return "\u2014";
  const value = Number(epochMs);
  if (!Number.isFinite(value)) return "\u2014";
  let diff = nowMs - value;
  if (diff < 0) diff = 0;
  if (diff < MS_PER_MINUTE) return "gerade eben";
  if (diff < MS_PER_HOUR) return `vor ${Math.floor(diff / MS_PER_MINUTE)} Min.`;
  if (diff < MS_PER_DAY) return `vor ${Math.floor(diff / MS_PER_HOUR)} Std.`;
  if (diff < 7 * MS_PER_DAY) {
    const days = Math.floor(diff / MS_PER_DAY);
    return days === 1 ? "vor 1 Tag" : `vor ${days} Tagen`;
  }
  return absoluteFormatter.format(new Date(value));
}
