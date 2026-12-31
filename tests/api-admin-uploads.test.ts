import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { GET as downloadRoute } from "@/app/api/admin/uploads/[id]/download/route";
import { POST as uploadRoute } from "@/app/api/admin/uploads/route";
import {
  MAX_UPLOAD_FILES,
  MAX_UPLOAD_REQUEST_BYTES,
} from "@/lib/upload-validation";
import { listUploads, saveUploads } from "@/lib/uploads";
import type { AuthUser, UserRole } from "@/lib/types";
import {
  closeTestPool,
  createSessionCookie,
  getSeededUser,
  resetUploadsTable,
} from "./helpers/database";

const UPLOAD_URL = "http://localhost/api/admin/uploads";
const ORIGIN = "http://localhost";

interface Actor {
  user: AuthUser;
  cookie: string;
}

interface UploadFileInput {
  name: string;
  type: string;
  content: string | Uint8Array;
}

let adminActor: Actor;
let userActor: Actor;

async function createActor(role: UserRole): Promise<Actor> {
  const user = await getSeededUser(role);
  return { user, cookie: await createSessionCookie(user.id) };
}

async function multipartRequest(
  files: UploadFileInput[],
  options: {
    cookie?: string;
    origin?: string;
    extraFields?: Record<string, string>;
  } = {},
): Promise<Request> {
  const form = new FormData();
  for (const file of files) {
    const content =
      typeof file.content === "string" ? file.content : Uint8Array.from(file.content);
    form.append("file", new File([content], file.name, { type: file.type }));
  }
  for (const [key, value] of Object.entries(options.extraFields ?? {})) {
    form.append(key, value);
  }

  const serialized = new Response(form);
  const body = await serialized.arrayBuffer();
  const headers: Record<string, string> = {
    "Content-Type": serialized.headers.get("Content-Type") ?? "multipart/form-data",
    "Content-Length": String(body.byteLength),
  };
  if (options.cookie) headers.Cookie = options.cookie;
  if (options.origin !== undefined) headers.Origin = options.origin;
  return new Request(UPLOAD_URL, { method: "POST", headers, body });
}

function downloadRequest(
  id: string | number,
  cookie?: string,
): { request: Request; context: { params: Promise<{ id: string }> } } {
  return {
    request: new Request(`http://localhost/api/admin/uploads/${id}/download`, {
      headers: cookie ? { Cookie: cookie } : {},
    }),
    context: { params: Promise.resolve({ id: String(id) }) },
  };
}

async function readRedirect(response: Response): Promise<URL> {
  expect(response.status).toBe(303);
  const location = response.headers.get("Location");
  expect(location).toBeTruthy();
  return new URL(location ?? "", "http://localhost");
}

beforeEach(async () => {
  await resetUploadsTable();
  adminActor = await createActor("admin");
  userActor = await createActor("user");
});

afterAll(async () => {
  await closeTestPool();
});

describe("POST /api/admin/uploads", () => {
  it("rejects unauthenticated and non-admin requests", async () => {
    const anonymous = await uploadRoute(
      await multipartRequest([{ name: "a.txt", type: "text/plain", content: "a" }]),
    );
    expect(anonymous.status).toBe(401);
    expect(await anonymous.json()).toEqual({ error: "Authentication required." });

    const nonAdmin = await uploadRoute(
      await multipartRequest([{ name: "a.txt", type: "text/plain", content: "a" }], {
        cookie: userActor.cookie,
        origin: ORIGIN,
      }),
    );
    expect(nonAdmin.status).toBe(403);
    expect(await nonAdmin.json()).toEqual({ error: "Admin access required." });
  });

  it("rejects cross-origin uploads before reading files", async () => {
    const response = await uploadRoute(
      await multipartRequest([{ name: "a.txt", type: "text/plain", content: "a" }], {
        cookie: adminActor.cookie,
        origin: "https://evil.example",
      }),
    );
    expect(response.status).toBe(403);
    expect(await listUploads()).toEqual([]);
  });

  it("requires a multipart content type and caps the declared request size", async () => {
    const notMultipart = await uploadRoute(
      new Request(UPLOAD_URL, {
        method: "POST",
        headers: {
          Cookie: adminActor.cookie,
          Origin: ORIGIN,
          "Content-Type": "application/json",
        },
        body: "{}",
      }),
    );
    expect(notMultipart.status).toBe(400);

    const tooBig = await uploadRoute(
      new Request(UPLOAD_URL, {
        method: "POST",
        headers: {
          Cookie: adminActor.cookie,
          Origin: ORIGIN,
          "Content-Type": "multipart/form-data; boundary=x",
          "Content-Length": String(MAX_UPLOAD_REQUEST_BYTES + 1),
        },
        body: "small-body",
      }),
    );
    expect(tooBig.status).toBe(413);
  });

  it("requires a valid Content-Length and reports malformed multipart bodies", async () => {
    const missingLength = await uploadRoute(
      new Request(UPLOAD_URL, {
        method: "POST",
        headers: {
          Cookie: adminActor.cookie,
          Origin: ORIGIN,
          "Content-Type": "multipart/form-data; boundary=x",
        },
        body: "x",
      }),
    );
    expect(missingLength.status).toBe(411);

    const malformedBody = "not a multipart body";
    const malformed = await uploadRoute(
      new Request(UPLOAD_URL, {
        method: "POST",
        headers: {
          Cookie: adminActor.cookie,
          Origin: ORIGIN,
          "Content-Type": "multipart/form-data; boundary=missing",
          "Content-Length": String(Buffer.byteLength(malformedBody)),
        },
        body: malformedBody,
      }),
    );
    const location = await readRedirect(malformed);
    expect(location.searchParams.get("uploadError")).toBe("invalid_request");
    expect(await listUploads()).toEqual([]);
  });

  it("stores valid files and redirects with the uploaded count", async () => {
    const response = await uploadRoute(
      await multipartRequest(
        [
          { name: "note.txt", type: "text/plain", content: "hello" },
          { name: "data.json", type: "application/json", content: "{}" },
        ],
        { cookie: adminActor.cookie, origin: ORIGIN },
      ),
    );

    const location = await readRedirect(response);
    expect(location.pathname).toBe("/admin/upload");
    expect(location.searchParams.get("uploaded")).toBe("2");
    expect(location.searchParams.get("uploadError")).toBeNull();

    const rows = await listUploads();
    expect(rows.map((row) => row.filename)).toEqual(["data.json", "note.txt"]);
  });

  it("ignores empty file inputs and reports an upload failure when nothing is stored", async () => {
    const emptyInput = await multipartRequest([], {
      cookie: adminActor.cookie,
      origin: ORIGIN,
      extraFields: { note: "no file" },
    });
    const noFile = await readRedirect(await uploadRoute(emptyInput));
    expect(noFile.searchParams.get("uploadError")).toBe("no_file");

    const emptyNamedResponse = await uploadRoute(
      await multipartRequest([{ name: "", type: "", content: "ignored" }], {
        cookie: adminActor.cookie,
        origin: ORIGIN,
      }),
    );
    const emptyNamedLocation = await readRedirect(emptyNamedResponse);
    expect(emptyNamedLocation.searchParams.get("uploadError")).toBe("no_file");
    expect(await listUploads()).toEqual([]);
  });

  it("rejects too many files and disallowed types", async () => {
    const tooManyResponse = await uploadRoute(
      await multipartRequest(
        Array.from({ length: MAX_UPLOAD_FILES + 1 }, (_, index) => ({
          name: `file-${index}.txt`,
          type: "text/plain",
          content: "x",
        })),
        { cookie: adminActor.cookie, origin: ORIGIN },
      ),
    );
    const tooManyLocation = await readRedirect(tooManyResponse);
    expect(tooManyLocation.searchParams.get("uploadError")).toBe("too_many_files");
    expect(await listUploads()).toEqual([]);

    const invalidResponse = await uploadRoute(
      await multipartRequest(
        [{ name: "run.exe", type: "application/octet-stream", content: "x" }],
        { cookie: adminActor.cookie, origin: ORIGIN },
      ),
    );
    const invalidLocation = await readRedirect(invalidResponse);
    expect(invalidLocation.searchParams.get("uploadError")).toBe("invalid_type");
    expect(await listUploads()).toEqual([]);
  });

  it("accepts valid files from a partially rejected batch and reports the rejection", async () => {
    const response = await uploadRoute(
      await multipartRequest(
        [
          { name: "good.txt", type: "text/plain", content: "ok" },
          { name: "bad.png", type: "text/plain", content: "wrong type" },
        ],
        { cookie: adminActor.cookie, origin: ORIGIN },
      ),
    );
    const location = await readRedirect(response);
    expect(location.searchParams.get("uploaded")).toBe("1");
    expect(location.searchParams.get("uploadError")).toBe("invalid_type");

    const rows = await listUploads();
    expect(rows.map((row) => row.filename)).toEqual(["good.txt"]);
  });
});

describe("GET /api/admin/uploads/[id]/download", () => {
  it("serves an attachment with the stored MIME type and payload", async () => {
    const bytes = Buffer.from("hello download");
    const [created] = await saveUploads(adminActor.user.id, [
      {
        filename: "note.txt",
        mimeType: "text/plain",
        data: bytes,
        size: bytes.byteLength,
      },
    ]);
    expect(created).toBeDefined();

    const { request, context } = downloadRequest(created?.id ?? 0, adminActor.cookie);
    const response = await downloadRoute(request, context);
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("text/plain");
    expect(response.headers.get("Content-Disposition")).toBe('attachment; filename="note.txt"');
    expect(response.headers.get("Cache-Control")).toBe("private, no-cache");
    expect(response.headers.get("Content-Security-Policy")).toBe("sandbox");
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(response.headers.get("Content-Length")).toBe(String(bytes.byteLength));
    expect(Buffer.from(await response.arrayBuffer()).equals(bytes)).toBe(true);
  });

  it("enforces admin access, valid ids, and existing rows", async () => {
    const [created] = await saveUploads(adminActor.user.id, [
      {
        filename: "note.txt",
        mimeType: "text/plain",
        data: Buffer.from("x"),
        size: 1,
      },
    ]);
    const id = created?.id ?? 0;

    const anonymous = downloadRequest(id);
    expect((await downloadRoute(anonymous.request, anonymous.context)).status).toBe(401);

    const nonAdmin = downloadRequest(id, userActor.cookie);
    const forbidden = await downloadRoute(nonAdmin.request, nonAdmin.context);
    expect(forbidden.status).toBe(403);
    expect(await forbidden.json()).toEqual({ error: "Admin access required." });

    const invalid = downloadRequest("abc", adminActor.cookie);
    expect((await downloadRoute(invalid.request, invalid.context)).status).toBe(400);

    const missing = downloadRequest(999_999, adminActor.cookie);
    expect((await downloadRoute(missing.request, missing.context)).status).toBe(404);
  });
});
