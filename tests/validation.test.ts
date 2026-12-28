import { describe, expect, it } from "vitest";
import {
  isTodoFilter,
  MAX_EMAIL_LENGTH,
  MAX_TITLE_LENGTH,
  MAX_TODO_ID,
  normalizeEmail,
  normalizeTitle,
  parseTodoId,
  ValidationError,
} from "@/lib/validation";

describe("normalizeTitle", () => {
  it("trims surrounding whitespace", () => {
    expect(normalizeTitle("  Buy milk  ")).toBe("Buy milk");
  });

  it("keeps inner whitespace and accepts an exact 200-character title", () => {
    const title = "a".repeat(MAX_TITLE_LENGTH);
    expect(normalizeTitle(title)).toBe(title);
  });

  it("rejects empty and whitespace-only titles", () => {
    expect(() => normalizeTitle("")).toThrow(ValidationError);
    expect(() => normalizeTitle("")).toThrow("Title cannot be empty.");
    expect(() => normalizeTitle("   \t\n ")).toThrow("Title cannot be empty.");
  });

  it("rejects titles longer than 200 characters after trimming", () => {
    expect(() => normalizeTitle("a".repeat(MAX_TITLE_LENGTH + 1))).toThrow(
      `Title must be ${MAX_TITLE_LENGTH} characters or fewer.`,
    );
    expect(() => normalizeTitle(`  ${"a".repeat(MAX_TITLE_LENGTH + 1)}  `)).toThrow(
      ValidationError,
    );
  });

  it("rejects non-string values", () => {
    expect(() => normalizeTitle(undefined)).toThrow("Title is required.");
    expect(() => normalizeTitle(null)).toThrow("Title is required.");
    expect(() => normalizeTitle(42)).toThrow("Title is required.");
    expect(() => normalizeTitle({ title: "Buy milk" })).toThrow("Title is required.");
  });
});

describe("parseTodoId", () => {
  it("accepts positive integer numbers and decimal strings", () => {
    expect(parseTodoId(1)).toBe(1);
    expect(parseTodoId(42)).toBe(42);
    expect(parseTodoId("7")).toBe(7);
    expect(parseTodoId(" 15 ")).toBe(15);
    expect(parseTodoId(MAX_TODO_ID)).toBe(MAX_TODO_ID);
    expect(parseTodoId(String(MAX_TODO_ID))).toBe(MAX_TODO_ID);
  });

  it("rejects invalid values without throwing", () => {
    const invalidValues: unknown[] = [
      0,
      -1,
      1.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      MAX_TODO_ID + 1,
      "0",
      "-1",
      "1.5",
      "01",
      "1e3",
      "abc",
      "",
      "   ",
      "2147483648",
      "999999999999999999999999",
      null,
      undefined,
      true,
      {},
      [],
    ];

    for (const value of invalidValues) {
      expect(parseTodoId(value)).toBeNull();
    }
  });
});

describe("isTodoFilter", () => {
  it("recognizes only the three supported filters", () => {
    expect(isTodoFilter("all")).toBe(true);
    expect(isTodoFilter("active")).toBe(true);
    expect(isTodoFilter("completed")).toBe(true);
    expect(isTodoFilter("archived")).toBe(false);
    expect(isTodoFilter("")).toBe(false);
    expect(isTodoFilter(undefined)).toBe(false);
    expect(isTodoFilter(["active"])).toBe(false);
  });
});

describe("normalizeEmail", () => {
  it("trims and lowercases valid email addresses", () => {
    expect(normalizeEmail("  User@Example.COM ")).toBe("user@example.com");
    expect(normalizeEmail("admin+test@sub.example.org")).toBe("admin+test@sub.example.org");
  });

  it("rejects missing, malformed, and overly long values", () => {
    const invalidValues: unknown[] = [
      "",
      "   ",
      "not-an-email",
      "missing@domain",
      "@example.com",
      "user@",
      "user name@example.com",
      "user@@example.com",
      `${"a".repeat(MAX_EMAIL_LENGTH)}@example.com`,
      null,
      undefined,
      42,
      ["user@example.com"],
    ];

    for (const value of invalidValues) {
      expect(normalizeEmail(value)).toBeNull();
    }
  });
});
