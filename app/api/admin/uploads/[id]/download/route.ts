import { getUserFromRequest } from "@/lib/auth";
import { AUTH_REQUIRED_ERROR, apiErrorResponse, jsonError } from "@/lib/http";
import { attachmentDisposition } from "@/lib/upload-http";
import { normalizeMimeType, parseUploadId } from "@/lib/upload-validation";
import { getUploadDownload } from "@/lib/uploads";

const ADMIN_REQUIRED_ERROR = "Admin access required.";

interface UploadDownloadContext {
  params: Promise<{ id: string }>;
}

function noStoreText(message: string, status: number): Response {
  return new Response(message, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "Content-Type": "text/plain; charset=utf-8",
    },
  });
}

export async function GET(
  request: Request,
  context: UploadDownloadContext,
): Promise<Response> {
  try {
    const user = await getUserFromRequest(request);
    if (!user) {
      return jsonError(AUTH_REQUIRED_ERROR, 401);
    }
    if (user.role !== "admin") {
      return jsonError(ADMIN_REQUIRED_ERROR, 403);
    }

    const { id: rawId } = await context.params;
    const id = parseUploadId(rawId);
    if (id === null) {
      return noStoreText("Invalid ID", 400);
    }

    const upload = await getUploadDownload(id);
    if (upload === null) {
      return noStoreText("Not found", 404);
    }

    const body = new Uint8Array(
      upload.data.buffer as ArrayBuffer,
      upload.data.byteOffset,
      upload.data.byteLength,
    );
    const contentType = normalizeMimeType(upload.mimeType) || "application/octet-stream";
    return new Response(body, {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Content-Length": String(upload.data.byteLength),
        "Content-Disposition": attachmentDisposition(upload.filename),
        "Cache-Control": "private, no-cache",
        "Content-Security-Policy": "sandbox",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    return apiErrorResponse(error, "GET /api/admin/uploads/[id]/download");
  }
}
