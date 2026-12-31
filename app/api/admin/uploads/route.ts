import { getUserFromRequest } from "@/lib/auth";
import { AUTH_REQUIRED_ERROR, apiErrorResponse, jsonError } from "@/lib/http";
import { isSameOriginRequest, ORIGIN_REJECTED_ERROR } from "@/lib/list-http";
import {
  MAX_UPLOAD_BYTES,
  MAX_UPLOAD_FILES,
  MAX_UPLOAD_REQUEST_BYTES,
  normalizeMimeType,
  validateUploadMetadata,
  type UploadErrorCode,
} from "@/lib/upload-validation";
import { saveUploads, type NewUpload } from "@/lib/uploads";

const ADMIN_REQUIRED_ERROR = "Admin access required.";
const UPLOAD_PAGE_PATH = "/admin/upload";

function uploadRedirect(params: { uploaded?: number; error?: UploadErrorCode }): Response {
  const search = new URLSearchParams();
  if (params.uploaded !== undefined && params.uploaded > 0) {
    search.set("uploaded", String(params.uploaded));
  }
  if (params.error !== undefined) {
    search.set("uploadError", params.error);
  }
  const location = search.size > 0 ? `${UPLOAD_PAGE_PATH}?${search.toString()}` : UPLOAD_PAGE_PATH;
  return new Response(null, { status: 303, headers: { Location: location } });
}

function isMultipartRequest(request: Request): boolean {
  const mediaType = request.headers.get("Content-Type")?.split(";")[0]?.trim().toLowerCase();
  return mediaType?.startsWith("multipart/") === true;
}

function isUploadedFile(value: FormDataEntryValue): value is File {
  return typeof value !== "string";
}

export async function POST(request: Request): Promise<Response> {
  try {
    const user = await getUserFromRequest(request);
    if (!user) {
      return jsonError(AUTH_REQUIRED_ERROR, 401);
    }
    if (user.role !== "admin") {
      return jsonError(ADMIN_REQUIRED_ERROR, 403);
    }
    if (!isSameOriginRequest(request)) {
      return jsonError(ORIGIN_REJECTED_ERROR, 403);
    }
    if (!isMultipartRequest(request)) {
      return jsonError("Content-Type must be multipart/form-data.", 400);
    }

    // request.formData() buffers the whole multipart body before per-file
    // validation runs, so require a valid declared length to keep a chunked
    // request from bypassing the request budget entirely.
    const rawContentLength = request.headers.get("Content-Length")?.trim();
    if (rawContentLength === undefined || !/^\d+$/.test(rawContentLength)) {
      return jsonError("A valid Content-Length header is required.", 411);
    }
    const declaredLength = Number(rawContentLength);
    if (!Number.isSafeInteger(declaredLength)) {
      return jsonError("A valid Content-Length header is required.", 411);
    }
    if (declaredLength > MAX_UPLOAD_REQUEST_BYTES) {
      return jsonError("The upload request is too large.", 413);
    }

    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      return uploadRedirect({ error: "invalid_request" });
    }

    const submittedFiles = form.getAll("file").filter(isUploadedFile);
    const nonEmptyFiles = submittedFiles.filter((file) => file.name !== "");
    if (nonEmptyFiles.length === 0) {
      return uploadRedirect({ error: "no_file" });
    }
    if (nonEmptyFiles.length > MAX_UPLOAD_FILES) {
      return uploadRedirect({ error: "too_many_files" });
    }

    let errorCode: UploadErrorCode | null = null;
    const candidates: NewUpload[] = [];

    for (const file of nonEmptyFiles) {
      const metadataError = validateUploadMetadata({ name: file.name, type: file.type });
      if (metadataError !== null) {
        errorCode ??= metadataError;
        continue;
      }
      if (file.size > MAX_UPLOAD_BYTES) {
        errorCode ??= "file_too_large";
        continue;
      }
      let data: Buffer;
      try {
        data = Buffer.from(await file.arrayBuffer());
      } catch {
        return uploadRedirect({ error: "invalid_request" });
      }
      if (data.byteLength > MAX_UPLOAD_BYTES) {
        errorCode ??= "file_too_large";
        continue;
      }
      candidates.push({
        filename: file.name,
        mimeType: normalizeMimeType(file.type),
        data,
        size: data.byteLength,
      });
    }

    if (candidates.length === 0) {
      return uploadRedirect({ error: errorCode ?? "no_file" });
    }

    let uploaded: Awaited<ReturnType<typeof saveUploads>>;
    try {
      uploaded = await saveUploads(user.id, candidates);
    } catch (error) {
      console.error("POST /api/admin/uploads failed:", error);
      return uploadRedirect({ error: "store_failed" });
    }

    if (uploaded.length === 0) {
      return uploadRedirect({ error: errorCode ?? "store_failed" });
    }
    return uploadRedirect({
      uploaded: uploaded.length,
      ...(errorCode !== null ? { error: errorCode } : {}),
    });
  } catch (error) {
    return apiErrorResponse(error, "POST /api/admin/uploads");
  }
}
