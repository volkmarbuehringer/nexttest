"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import {
  buildUploadsHref,
  parseUploadsGridStateFromFormData,
} from "@/lib/upload-params";
import { parseUploadId } from "@/lib/upload-validation";
import { deleteUpload } from "@/lib/uploads";

export async function deleteUploadAction(formData: FormData): Promise<void> {
  await requireAdmin();
  const state = parseUploadsGridStateFromFormData(formData);
  const rawId = formData.get("id");
  const id = parseUploadId(typeof rawId === "string" ? rawId : null);
  if (id === null) {
    redirect(buildUploadsHref(state, {}, { uploadError: "not_found" }));
  }

  let deleted = false;
  let failed = false;
  try {
    deleted = await deleteUpload(id);
  } catch (error) {
    console.error("Delete upload action failed:", error);
    failed = true;
  }

  revalidatePath("/admin/upload");
  if (failed) {
    redirect(buildUploadsHref(state, {}, { uploadError: "delete_failed" }));
  }
  redirect(
    deleted
      ? buildUploadsHref(state, {}, { deleted: 1 })
      : buildUploadsHref(state, {}, { uploadError: "not_found" }),
  );
}
