import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { MAX_UPLOAD_FILES } from "@/lib/upload-validation";
import {
  countUploads,
  deleteUpload,
  getUploadDownload,
  getUploadKindCounts,
  getUploadsPage,
  listUploads,
  saveUploads,
} from "@/lib/uploads";
import type { AuthUser } from "@/lib/types";
import {
  closeTestPool,
  getSeededUser,
  resetUploadsTable,
} from "./helpers/database";

let admin: AuthUser;

beforeEach(async () => {
  await resetUploadsTable();
  admin = await getSeededUser("admin");
});

afterAll(async () => {
  await closeTestPool();
});

describe("uploads data layer", () => {
  it("stores files, lists newest-first metadata without bytes, and counts rows", async () => {
    const first = await saveUploads(admin.id, [
      {
        filename: "first.txt",
        mimeType: "text/plain",
        data: Buffer.from("first"),
        size: 5,
      },
    ]);
    const second = await saveUploads(admin.id, [
      {
        filename: "second.pdf",
        mimeType: "application/pdf",
        data: Buffer.from("%PDF-1.4 test"),
        size: 13,
      },
      {
        filename: "third.json",
        mimeType: "application/json",
        data: Buffer.from("{}"),
        size: 2,
      },
    ]);

    expect(first).toHaveLength(1);
    expect(second).toHaveLength(2);
    await expect(countUploads()).resolves.toBe(3);

    const rows = await listUploads();
    expect(rows.map((row) => row.filename)).toEqual([
      "third.json",
      "second.pdf",
      "first.txt",
    ]);
    expect(rows[0]).toMatchObject({
      filename: "third.json",
      mimeType: "application/json",
      size: 2,
    });
    expect(rows[0]).not.toHaveProperty("data");
    expect(Number.isNaN(Date.parse(rows[0]?.createdAt ?? ""))).toBe(false);

    const limited = await listUploads({ limit: 2 });
    expect(limited.map((row) => row.filename)).toEqual(["third.json", "second.pdf"]);
  });

  it("round-trips the BYTEA payload with metadata for downloads", async () => {
    const bytes = Buffer.from([0x00, 0x01, 0x02, 0xff, 0xfe, 0x7f]);
    const [created] = await saveUploads(admin.id, [
      {
        filename: "binary.png",
        mimeType: "image/png",
        data: bytes,
        size: bytes.byteLength,
      },
    ]);
    expect(created).toBeDefined();

    const download = await getUploadDownload(created?.id);
    expect(download).not.toBeNull();
    expect(download?.filename).toBe("binary.png");
    expect(download?.mimeType).toBe("image/png");
    expect(download?.size).toBe(bytes.byteLength);
    expect(download?.data.equals(bytes)).toBe(true);
  });

  it("skips invalid candidates and normalizes the stored media type", async () => {
    const created = await saveUploads(admin.id, [
      {
        filename: "bad.exe",
        mimeType: "application/octet-stream",
        data: Buffer.from("nope"),
        size: 4,
      },
      {
        filename: "../escape.txt",
        mimeType: "text/plain",
        data: Buffer.from("nope"),
        size: 4,
      },
      {
        filename: "mismatch.txt",
        mimeType: "text/plain",
        data: Buffer.from("ab"),
        size: 10,
      },
      {
        filename: "note.txt",
        mimeType: "Text/Plain; charset=utf-8",
        data: Buffer.from("hello"),
        size: 5,
      },
    ]);

    expect(created).toHaveLength(1);
    expect(created[0]?.filename).toBe("note.txt");
    expect(created[0]?.mimeType).toBe("text/plain");
    await expect(saveUploads(admin.id, [])).resolves.toEqual([]);
    await expect(countUploads()).resolves.toBe(1);
  });

  it("filters by filename/type search, escaped wildcards, numeric id, and kind", async () => {
    const created = await saveUploads(admin.id, [
      { filename: "alpha.pdf", mimeType: "application/pdf", data: Buffer.from("0123456789"), size: 10 },
      { filename: "beta.png", mimeType: "image/png", data: Buffer.from("12345"), size: 5 },
      { filename: "gamma.txt", mimeType: "text/plain", data: Buffer.from("12345678"), size: 8 },
      { filename: "delta.json", mimeType: "application/json", data: Buffer.from("123"), size: 3 },
      { filename: "epsilon.pdf", mimeType: "application/pdf", data: Buffer.from("123456789012"), size: 12 },
    ]);
    expect(created).toHaveLength(5);

    expect((await listUploads({ filter: "ALPHA" })).map((row) => row.filename)).toEqual([
      "alpha.pdf",
    ]);
    expect((await listUploads({ filter: "image" })).map((row) => row.filename)).toEqual([
      "beta.png",
    ]);
    expect((await listUploads({ filter: "pdf" })).map((row) => row.filename).toSorted()).toEqual([
      "alpha.pdf",
      "epsilon.pdf",
    ]);
    expect(await listUploads({ filter: "%" })).toEqual([]);
    expect(await listUploads({ filter: "999999999999999999999" })).toEqual([]);

    const beta = created.find((row) => row.filename === "beta.png");
    expect((await listUploads({ filter: String(beta?.id) })).map((row) => row.filename)).toEqual([
      "beta.png",
    ]);

    expect((await listUploads({ kind: "pdf" })).map((row) => row.filename).toSorted()).toEqual([
      "alpha.pdf",
      "epsilon.pdf",
    ]);
    expect((await listUploads({ kind: "image" })).map((row) => row.filename)).toEqual([
      "beta.png",
    ]);
    expect((await listUploads({ kind: "text" })).map((row) => row.filename).toSorted()).toEqual([
      "delta.json",
      "gamma.txt",
    ]);
    expect(
      (await listUploads({ kind: "pdf", filter: "alpha" })).map((row) => row.filename),
    ).toEqual(["alpha.pdf"]);
    expect(await listUploads({ kind: "bogus" as never })).toHaveLength(5);
    expect(await countUploads({ filter: "pdf" })).toBe(2);
    expect(await countUploads({ kind: "text" })).toBe(2);
  });

  it("computes kind counts scoped by the active search", async () => {
    await saveUploads(admin.id, [
      { filename: "report-alpha.pdf", mimeType: "application/pdf", data: Buffer.from("a"), size: 1 },
      { filename: "report-beta.pdf", mimeType: "application/pdf", data: Buffer.from("b"), size: 1 },
      { filename: "report-image.png", mimeType: "image/png", data: Buffer.from("c"), size: 1 },
      { filename: "report-text.txt", mimeType: "text/plain", data: Buffer.from("d"), size: 1 },
      { filename: "report-data.json", mimeType: "application/json", data: Buffer.from("e"), size: 1 },
    ]);

    await expect(getUploadKindCounts()).resolves.toEqual({
      all: 5,
      pdf: 2,
      image: 1,
      text: 2,
    });
    await expect(getUploadKindCounts({ filter: "report" })).resolves.toEqual({
      all: 5,
      pdf: 2,
      image: 1,
      text: 2,
    });
    await expect(getUploadKindCounts({ filter: "beta" })).resolves.toEqual({
      all: 1,
      pdf: 1,
      image: 0,
      text: 0,
    });
    await expect(getUploadKindCounts({ filter: "missing" })).resolves.toEqual({
      all: 0,
      pdf: 0,
      image: 0,
      text: 0,
    });
  });

  it("sorts by whitelisted columns and directions with a stable id tiebreaker", async () => {
    await saveUploads(admin.id, [
      { filename: "alpha.pdf", mimeType: "application/pdf", data: Buffer.from("0123456789"), size: 10 },
      { filename: "beta.png", mimeType: "image/png", data: Buffer.from("12345"), size: 5 },
      { filename: "gamma.txt", mimeType: "text/plain", data: Buffer.from("12345678"), size: 8 },
      { filename: "delta.json", mimeType: "application/json", data: Buffer.from("123"), size: 3 },
      { filename: "epsilon.pdf", mimeType: "application/pdf", data: Buffer.from("123456789012"), size: 12 },
    ]);

    expect(
      (await listUploads({ sortColumn: "filename", sortDirection: "asc" })).map((row) => row.filename),
    ).toEqual(["alpha.pdf", "beta.png", "delta.json", "epsilon.pdf", "gamma.txt"]);
    expect(
      (await listUploads({ sortColumn: "filename", sortDirection: "desc" })).map((row) => row.filename),
    ).toEqual(["gamma.txt", "epsilon.pdf", "delta.json", "beta.png", "alpha.pdf"]);
    expect(
      (await listUploads({ sortColumn: "size", sortDirection: "asc" })).map((row) => row.filename),
    ).toEqual(["delta.json", "beta.png", "gamma.txt", "alpha.pdf", "epsilon.pdf"]);
    expect(
      (await listUploads({ sortColumn: "size", sortDirection: "desc" })).map((row) => row.filename),
    ).toEqual(["epsilon.pdf", "alpha.pdf", "gamma.txt", "beta.png", "delta.json"]);
    expect(
      (await listUploads({ sortColumn: "mime_type", sortDirection: "asc" })).map((row) => row.mimeType),
    ).toEqual([
      "application/json",
      "application/pdf",
      "application/pdf",
      "image/png",
      "text/plain",
    ]);
    expect(
      (await listUploads({ sortColumn: "bogus" as never, sortDirection: "bogus" as never })).map(
        (row) => row.filename,
      ),
    ).toEqual(["epsilon.pdf", "delta.json", "gamma.txt", "beta.png", "alpha.pdf"]);
  });

  it("paginates sorted/filtered results and clamps out-of-range pages", async () => {
    await saveUploads(admin.id, [
      { filename: "alpha.pdf", mimeType: "application/pdf", data: Buffer.from("a"), size: 1 },
      { filename: "beta.png", mimeType: "image/png", data: Buffer.from("b"), size: 1 },
      { filename: "gamma.txt", mimeType: "text/plain", data: Buffer.from("c"), size: 1 },
      { filename: "delta.json", mimeType: "application/json", data: Buffer.from("d"), size: 1 },
      { filename: "epsilon.pdf", mimeType: "application/pdf", data: Buffer.from("e"), size: 1 },
    ]);

    const page1 = await getUploadsPage({
      page: 1,
      pageSize: 2,
      sort: "filename",
      order: "asc",
    });
    expect(page1).toMatchObject({ total: 5, totalPages: 3, page: 1 });
    expect(page1.rows.map((row) => row.filename)).toEqual(["alpha.pdf", "beta.png"]);

    const page3 = await getUploadsPage({
      page: 3,
      pageSize: 2,
      sort: "filename",
      order: "asc",
    });
    expect(page3).toMatchObject({ total: 5, totalPages: 3, page: 3 });
    expect(page3.rows.map((row) => row.filename)).toEqual(["gamma.txt"]);

    const clamped = await getUploadsPage({
      page: 99,
      pageSize: 2,
      sort: "filename",
      order: "asc",
    });
    expect(clamped).toMatchObject({ total: 5, totalPages: 3, page: 3 });

    const filtered = await getUploadsPage({
      page: 2,
      pageSize: 1,
      sort: "filename",
      order: "asc",
      filter: "pdf",
    });
    expect(filtered).toMatchObject({ total: 2, totalPages: 2, page: 2 });
    expect(filtered.rows.map((row) => row.filename)).toEqual(["epsilon.pdf"]);

    const defaulted = await getUploadsPage({ page: 1, pageSize: 0 });
    expect(defaulted.totalPages).toBe(1);
    expect(defaulted.rows).toHaveLength(5);
  });

  it("rejects batches larger than the per-request file cap", async () => {
    const batch = Array.from({ length: MAX_UPLOAD_FILES + 1 }, (_, index) => ({
      filename: `file-${index}.txt`,
      mimeType: "text/plain",
      data: Buffer.from("x"),
      size: 1,
    }));
    await expect(saveUploads(admin.id, batch)).resolves.toEqual([]);
    await expect(countUploads()).resolves.toBe(0);
  });

  it("deletes an existing row and reports missing ids as false", async () => {
    const [created] = await saveUploads(admin.id, [
      {
        filename: "delete-me.txt",
        mimeType: "text/plain",
        data: Buffer.from("bye"),
        size: 3,
      },
    ]);
    expect(created).toBeDefined();

    await expect(deleteUpload(created?.id)).resolves.toBe(true);
    await expect(deleteUpload(created?.id)).resolves.toBe(false);
    await expect(deleteUpload("invalid")).resolves.toBe(false);
    await expect(getUploadDownload(created?.id)).resolves.toBeNull();
    await expect(countUploads()).resolves.toBe(0);
  });
});
