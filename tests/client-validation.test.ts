import { describe, expect, it } from "vitest";
import {
  CLIENTS_SERVICE_PATH,
  buildClientsHref,
  buildClientsHrefForPath,
  clientsOffsetToPage,
  clientsPageToOffset,
  gridStateFormEntries,
  parseClientsGridStateFromFormData,
  parseClientsGridStateFromRecord,
  type ClientsGridState,
} from "@/lib/client-params";
import {
  ClientValidationError,
  formatIsoDateUtc,
  isClientRegisteredDate,
  parseClientId,
  parseIsoDateUtc,
  validateClientCreate,
  validateClientUpdate,
} from "@/lib/client-validation";

describe("parseClientId", () => {
  it("accepts positive int32 ids as numbers or decimal strings", () => {
    expect(parseClientId(1)).toBe(1);
    expect(parseClientId("615598")).toBe(615598);
    expect(parseClientId(" 42 ")).toBe(42);
  });

  it("rejects zero, fractional, negative, oversized, and malformed ids", () => {
    expect(parseClientId(0)).toBeNull();
    expect(parseClientId(-1)).toBeNull();
    expect(parseClientId(1.5)).toBeNull();
    expect(parseClientId("01")).toBeNull();
    expect(parseClientId("1e3")).toBeNull();
    expect(parseClientId("abc")).toBeNull();
    expect(parseClientId(2_147_483_648)).toBeNull();
    expect(parseClientId(null)).toBeNull();
  });
});

describe("date helpers", () => {
  it("parses strict YYYY-MM-DD dates as UTC midnight", () => {
    expect(parseIsoDateUtc("2026-05-01")).toBe(Date.UTC(2026, 4, 1));
    expect(parseIsoDateUtc("2026-02-30")).toBeNull();
    expect(parseIsoDateUtc("2026-2-1")).toBeNull();
    expect(parseIsoDateUtc("not-a-date")).toBeNull();
  });

  it("requires registration dates to fall in 2026", () => {
    expect(isClientRegisteredDate("2026-01-01")).toBe(true);
    expect(isClientRegisteredDate("2026-12-31")).toBe(true);
    expect(isClientRegisteredDate("2025-12-31")).toBe(false);
    expect(isClientRegisteredDate("2027-01-01")).toBe(false);
  });

  it("formats UTC dates without local timezone drift", () => {
    expect(formatIsoDateUtc(Date.UTC(2026, 4, 1))).toBe("2026-05-01");
    expect(formatIsoDateUtc(Number.NaN)).toBe("");
  });
});

describe("validateClientCreate", () => {
  it("trims the name, lowercases the email, and applies defaults", () => {
    const before = Date.now();
    const result = validateClientCreate({
      name: "  Ada Lovelace  ",
      email: "  ADA@Example.COM ",
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.name).toBe("Ada Lovelace");
    expect(result.value.email).toBe("ada@example.com");
    expect(result.value.role).toBe("Viewer");
    expect(result.value.status).toBe("Active");
    expect(result.value.registered).toBeGreaterThanOrEqual(before);
    expect(result.value.registered).toBeLessThanOrEqual(Date.now());
  });

  it("accepts explicit role, status, and 2026 registration date", () => {
    const result = validateClientCreate({
      name: "Grace Hopper",
      email: "grace@example.com",
      role: "Admin",
      status: "Inactive",
      registered: "2026-07-04",
    });

    expect(result).toEqual({
      ok: true,
      value: {
        name: "Grace Hopper",
        email: "grace@example.com",
        role: "Admin",
        status: "Inactive",
        registered: Date.UTC(2026, 6, 4),
      },
    });
  });

  it("returns per-field messages for invalid values", () => {
    const result = validateClientCreate({
      name: "   Ed   ",
      email: "not-an-email",
      role: "Superuser",
      status: "Pending",
      registered: "2025-06-01",
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.fieldErrors).toEqual({
      name: "Name must be at least 8 characters.",
      email: "Enter a valid email address.",
      role: "Invalid role.",
      status: "Invalid status.",
      registered: "Enter a valid date in 2026.",
    });
  });

  it("enforces name and email length limits with distinct messages", () => {
    const result = validateClientCreate({
      name: "N".repeat(101),
      email: `${"a".repeat(89)}@example.com`,
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.fieldErrors.name).toBe("Name must be 100 characters or fewer.");
    expect(result.fieldErrors.email).toBe("Email must be 100 characters or fewer.");
  });

  it("rejects impossible calendar dates", () => {
    const result = validateClientCreate({
      name: "Valid Name Here",
      email: "valid@example.com",
      registered: "2026-02-30",
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.fieldErrors.registered).toBe("Enter a valid date in 2026.");
  });
});

describe("validateClientUpdate", () => {
  it("keeps optional fields undefined when they are omitted", () => {
    const result = validateClientUpdate({
      name: "  Updated Name  ",
      email: "UPDATED@example.com",
    });

    expect(result).toEqual({
      ok: true,
      value: { name: "Updated Name", email: "updated@example.com" },
    });
  });

  it("normalizes supplied optional fields", () => {
    const result = validateClientUpdate({
      name: "Updated Name",
      email: "updated@example.com",
      role: "Editor",
      status: "Inactive",
      registered: "2026-03-15",
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.role).toBe("Editor");
    expect(result.value.status).toBe("Inactive");
    expect(result.value.registered).toBe(Date.UTC(2026, 2, 15));
  });
});

describe("grid state and URL helpers", () => {
  it("parses defaults from an empty query", () => {
    expect(parseClientsGridStateFromRecord({})).toEqual({
      offset: 0,
      sort: "registered",
      order: "desc",
      filter: "",
      status: undefined,
    });
  });

  it("whitelists sortable columns, order, offset, and status", () => {
    const state = parseClientsGridStateFromRecord({
      offset: "30",
      sort: "name",
      order: "asc",
      filter: "  Ada  ",
      status: "active",
    });
    expect(state).toEqual({
      offset: 30,
      sort: "name",
      order: "asc",
      filter: "Ada",
      status: "active",
    });

    const invalid = parseClientsGridStateFromRecord({
      offset: "1e30",
      sort: "password_hash",
      order: "sideways",
      filter: "   ",
      status: "deleted",
    });
    expect(invalid).toEqual({
      offset: 0,
      sort: "registered",
      order: "desc",
      filter: "",
      status: undefined,
    });
  });

  it("parses hidden form grid state", () => {
    const formData = new FormData();
    formData.set("_offset", "15");
    formData.set("_sort", "email");
    formData.set("_order", "desc");
    formData.set("_filter", "example");
    formData.set("_status", "inactive");

    expect(parseClientsGridStateFromFormData(formData)).toEqual({
      offset: 15,
      sort: "email",
      order: "desc",
      filter: "example",
      status: "inactive",
    });
  });

  it("serializes only non-default grid state into form hidden entries", () => {
    expect(gridStateFormEntries(parseClientsGridStateFromRecord({}))).toEqual([]);
    expect(
      gridStateFormEntries({
        offset: 30,
        sort: "email",
        order: "asc",
        filter: "Ada",
        status: "inactive",
      }),
    ).toEqual([
      { name: "_offset", value: "30" },
      { name: "_sort", value: "email" },
      { name: "_order", value: "asc" },
      { name: "_filter", value: "Ada" },
      { name: "_status", value: "inactive" },
    ]);
  });

  it("builds URLs with overrides and extras, including clearing the status tab", () => {
    const state: ClientsGridState = {
      offset: 30,
      sort: "name",
      order: "asc",
      filter: "Ada",
      status: "active",
    };

    expect(buildClientsHref(state, { offset: 0, status: undefined })).toBe(
      "/clients?offset=0&sort=name&order=asc&filter=Ada",
    );
    expect(
      buildClientsHref(state, {}, { editing: 42, flash: "updated" }),
    ).toBe(
      "/clients?offset=30&sort=name&order=asc&filter=Ada&status=active&editing=42&flash=updated",
    );
    expect(buildClientsHref(state, {}, { creating: true, undo: 7 })).toBe(
      "/clients?offset=30&sort=name&order=asc&filter=Ada&status=active&creating=true&undo=7",
    );
    expect(buildClientsHrefForPath(CLIENTS_SERVICE_PATH, state, { offset: 0 })).toBe(
      "/clients-service?offset=0&sort=name&order=asc&filter=Ada&status=active",
    );
  });

  it("converts between offset pages and the webservice 1-based pages", () => {
    expect(clientsOffsetToPage(0, 15)).toBe(1);
    expect(clientsOffsetToPage(15, 15)).toBe(2);
    expect(clientsOffsetToPage(31, 15)).toBe(3);
    expect(clientsOffsetToPage(-10, 0)).toBe(1);
    expect(clientsPageToOffset(1, 15)).toBe(0);
    expect(clientsPageToOffset(3, 5)).toBe(10);
    expect(clientsPageToOffset(0, 15)).toBe(0);
  });
});

describe("ClientValidationError", () => {
  it("exposes field errors and uses the first error as its message", () => {
    const error = new ClientValidationError({ name: "Bad name", email: "Bad email" });
    expect(error).toBeInstanceOf(Error);
    expect(error.message).toBe("Bad name");
    expect(error.fieldErrors).toEqual({ name: "Bad name", email: "Bad email" });
  });
});
