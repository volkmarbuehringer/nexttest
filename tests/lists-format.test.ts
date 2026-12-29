import { describe, expect, it } from "vitest";
import { formatRelativeTimeDE } from "@/lib/lists-format";

const NOW = Date.UTC(2026, 0, 15, 12, 0, 0);

describe("formatRelativeTimeDE", () => {
  it("returns an em dash for missing or invalid timestamps", () => {
    expect(formatRelativeTimeDE(null, NOW)).toBe("\u2014");
    expect(formatRelativeTimeDE(undefined, NOW)).toBe("\u2014");
    expect(formatRelativeTimeDE(Number.NaN, NOW)).toBe("\u2014");
  });

  it("formats recent times relative to now and clamps future values", () => {
    expect(formatRelativeTimeDE(NOW - 59_000, NOW)).toBe("gerade eben");
    expect(formatRelativeTimeDE(NOW + 60_000, NOW)).toBe("gerade eben");
    expect(formatRelativeTimeDE(NOW - 60_000, NOW)).toBe("vor 1 Min.");
    expect(formatRelativeTimeDE(NOW - 59 * 60_000, NOW)).toBe("vor 59 Min.");
    expect(formatRelativeTimeDE(NOW - 60 * 60_000, NOW)).toBe("vor 1 Std.");
    expect(formatRelativeTimeDE(NOW - 23 * 3_600_000, NOW)).toBe("vor 23 Std.");
  });

  it("formats days and falls back to a UTC date after a week", () => {
    expect(formatRelativeTimeDE(NOW - 24 * 3_600_000, NOW)).toBe("vor 1 Tag");
    expect(formatRelativeTimeDE(NOW - 6 * 86_400_000, NOW)).toBe("vor 6 Tagen");
    expect(formatRelativeTimeDE(Date.UTC(2026, 0, 1, 23, 59), NOW)).toBe("01.01.2026");
    expect(formatRelativeTimeDE(Date.UTC(2025, 9, 18, 0, 0), NOW)).toContain("18.10.2025");
  });
});
