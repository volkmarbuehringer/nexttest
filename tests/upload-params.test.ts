import { describe, expect, it } from "vitest";
import {
  DEFAULT_UPLOADS_GRID_STATE,
  UPLOAD_KIND_LABELS,
  UPLOAD_PAGE_SIZE,
  UPLOAD_SORT_FIELDS,
  buildUploadsHref,
  normalizeUploadOrder,
  normalizeUploadSort,
  parseUploadFilter,
  parseUploadKind,
  parseUploadPage,
  parseUploadsGridState,
  parseUploadsGridStateFromFormData,
  parseUploadsGridStateFromRecord,
  uploadGridStateFormEntries,
  uploadKindHref,
  uploadSortHref,
  type UploadsGridState,
} from "@/lib/upload-params";

function state(overrides: Partial<UploadsGridState> = {}): UploadsGridState {
  return { ...DEFAULT_UPLOADS_GRID_STATE, ...overrides };
}

describe("upload grid param parsing", () => {
  it("defaults to page 1, newest-first, no filter or kind", () => {
    expect(parseUploadsGridState(new URLSearchParams())).toEqual(DEFAULT_UPLOADS_GRID_STATE);
    expect(parseUploadsGridStateFromRecord({})).toEqual(DEFAULT_UPLOADS_GRID_STATE);
    expect(UPLOAD_PAGE_SIZE).toBe(15);
    expect(UPLOAD_SORT_FIELDS).toEqual(["id", "filename", "mime_type", "size", "created_at"]);
    expect(UPLOAD_KIND_LABELS).toEqual({ pdf: "PDF", image: "Images", text: "Text" });
  });

  it("parses valid values and ignores unknown whitelist entries", () => {
    const parsed = parseUploadsGridState(
      new URLSearchParams({
        page: "3",
        sort: "size",
        order: "asc",
        filter: "  report  ",
        kind: "pdf",
      }),
    );
    expect(parsed).toEqual({
      page: 3,
      sort: "size",
      order: "asc",
      filter: "report",
      kind: "pdf",
    });

    expect(
      parseUploadsGridState(
        new URLSearchParams({
          page: "0",
          sort: "password",
          order: "sideways",
          filter: "   ",
          kind: "video",
        }),
      ),
    ).toEqual(DEFAULT_UPLOADS_GRID_STATE);

    expect(
      parseUploadsGridState(
        new URLSearchParams({ page: "abc", kind: "toString", filter: "x" }),
      ),
    ).toMatchObject({ page: 1, kind: undefined, filter: "x" });
  });

  it("handles individual normalizers defensively", () => {
    expect(normalizeUploadSort("filename")).toBe("filename");
    expect(normalizeUploadSort("nope")).toBe("created_at");
    expect(normalizeUploadOrder("asc")).toBe("asc");
    expect(normalizeUploadOrder("desc")).toBe("desc");
    expect(normalizeUploadOrder("ASC")).toBe("desc");
    expect(parseUploadKind("image")).toBe("image");
    expect(parseUploadKind("text")).toBe("text");
    expect(parseUploadKind("Image")).toBeUndefined();
    expect(parseUploadPage("12")).toBe(12);
    expect(parseUploadPage(4)).toBe(4);
    expect(parseUploadPage("0")).toBe(1);
    expect(parseUploadPage("-2")).toBe(1);
    expect(parseUploadPage("1.5")).toBe(1);
    expect(parseUploadPage("999999999999999999999")).toBe(1);
    expect(parseUploadFilter("  hello  ")).toBe("hello");
    expect(parseUploadFilter(undefined)).toBe("");
  });

  it("reads search params from Next records and keeps the first array value", () => {
    expect(
      parseUploadsGridStateFromRecord({
        page: undefined,
        sort: "filename",
        order: "asc",
        filter: ["one", "two"],
        kind: "text",
      }),
    ).toEqual({
      page: 1,
      sort: "filename",
      order: "asc",
      filter: "one",
      kind: "text",
    });
  });

  it("round-trips grid state through form hidden inputs", () => {
    const current = state({
      page: 2,
      sort: "filename",
      order: "asc",
      filter: "note",
      kind: "text",
    });
    const formData = new FormData();
    formData.append("id", "7");
    for (const entry of uploadGridStateFormEntries(current)) {
      formData.append(entry.name, entry.value);
    }
    expect(parseUploadsGridStateFromFormData(formData)).toEqual(current);
    expect(parseUploadsGridStateFromFormData(new FormData())).toEqual(DEFAULT_UPLOADS_GRID_STATE);
  });
});

describe("upload grid href builders", () => {
  it("builds clean links that include only meaningful state", () => {
    expect(buildUploadsHref(state())).toBe("/admin/upload?page=1&sort=created_at&order=desc");
    expect(
      buildUploadsHref(state({ page: 2, filter: "a b", kind: "pdf" })),
    ).toBe("/admin/upload?page=2&sort=created_at&order=desc&filter=a+b&kind=pdf");
    expect(buildUploadsHref(state(), {}, { uploaded: 2, deleted: 1 })).toBe(
      "/admin/upload?page=1&sort=created_at&order=desc&uploaded=2&deleted=1",
    );
    expect(
      buildUploadsHref(state(), {}, { uploadError: "invalid_type", uploaded: 0, deleted: 0 }),
    ).toBe("/admin/upload?page=1&sort=created_at&order=desc&uploadError=invalid_type");
  });

  it("resets to page 1 when changing kind or sorting", () => {
    const current = state({ page: 3, sort: "created_at", order: "desc", filter: "doc" });
    expect(uploadKindHref(current, "pdf")).toBe(
      "/admin/upload?page=1&sort=created_at&order=desc&filter=doc&kind=pdf",
    );
    expect(uploadKindHref(state({ kind: "pdf" }), undefined)).toBe(
      "/admin/upload?page=1&sort=created_at&order=desc",
    );
    expect(uploadSortHref(current, "filename")).toBe(
      "/admin/upload?page=1&sort=filename&order=asc&filter=doc",
    );
    expect(uploadSortHref(state({ sort: "size", order: "asc" }), "size")).toBe(
      "/admin/upload?page=1&sort=size&order=desc",
    );
    expect(uploadSortHref(state({ sort: "size", order: "desc" }), "size")).toBe(
      "/admin/upload?page=1&sort=size&order=asc",
    );
  });
});
