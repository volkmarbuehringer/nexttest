import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  redirect: vi.fn((url: string): never => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
  revalidatePath: vi.fn(),
  requireAdmin: vi.fn(async () => ({
    id: 1,
    email: "admin@example.com",
    role: "admin" as const,
  })),
  deleteUpload: vi.fn(),
}));

vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/lib/auth", () => ({ requireAdmin: mocks.requireAdmin }));
vi.mock("@/lib/uploads", () => ({ deleteUpload: mocks.deleteUpload }));

import { deleteUploadAction } from "@/app/admin/upload/actions";

function deleteForm(fields: Record<string, string>): FormData {
  const formData = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    formData.append(key, value);
  }
  return formData;
}

async function expectRedirect(promise: Promise<void>, url: string): Promise<void> {
  await expect(promise).rejects.toThrow(`NEXT_REDIRECT:${url}`);
  expect(mocks.redirect).toHaveBeenCalledWith(url);
}

let consoleErrorSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.clearAllMocks();
  consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  consoleErrorSpy.mockRestore();
});

describe("deleteUploadAction", () => {
  it("deletes a row and redirects back to the preserved grid view", async () => {
    mocks.deleteUpload.mockResolvedValue(true);
    const form = deleteForm({
      id: "7",
      _page: "2",
      _sort: "filename",
      _order: "asc",
      _filter: "report",
      _kind: "pdf",
    });

    await expectRedirect(
      deleteUploadAction(form),
      "/admin/upload?page=2&sort=filename&order=asc&filter=report&kind=pdf&deleted=1",
    );
    expect(mocks.deleteUpload).toHaveBeenCalledWith(7);
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/admin/upload");
  });

  it("rejects a missing or invalid id without calling the data layer", async () => {
    await expectRedirect(
      deleteUploadAction(
        deleteForm({ id: "not-a-number", _page: "3", _sort: "size", _order: "desc" }),
      ),
      "/admin/upload?page=3&sort=size&order=desc&uploadError=not_found",
    );
    expect(mocks.deleteUpload).not.toHaveBeenCalled();

    await expectRedirect(
      deleteUploadAction(deleteForm({})),
      "/admin/upload?page=1&sort=created_at&order=desc&uploadError=not_found",
    );
    expect(mocks.deleteUpload).not.toHaveBeenCalled();
  });

  it("reports an already-deleted row as not found", async () => {
    mocks.deleteUpload.mockResolvedValue(false);
    await expectRedirect(
      deleteUploadAction(deleteForm({ id: "99", _filter: "gone" })),
      "/admin/upload?page=1&sort=created_at&order=desc&filter=gone&uploadError=not_found",
    );
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/admin/upload");
  });

  it("redirects with delete_failed and preserves state when the delete throws", async () => {
    mocks.deleteUpload.mockRejectedValue(new Error("db down"));
    await expectRedirect(
      deleteUploadAction(deleteForm({ id: "5", _page: "2", _filter: "doc", _kind: "text" })),
      "/admin/upload?page=2&sort=created_at&order=desc&filter=doc&kind=text&uploadError=delete_failed",
    );
    expect(consoleErrorSpy).toHaveBeenCalled();
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/admin/upload");
  });
});
