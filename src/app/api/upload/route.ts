import { db } from "@/lib/db";
import { createRun, fingerprint, takeUploadSlot, UPLOADS_PER_HOUR } from "@/lib/runs";
import { failure, readUpload, wrongMethod, type Failure } from "@/lib/upload-request";

export type UploadResponse = { ok: true; token: string; url: string; existing: boolean } | Failure;

export async function POST(request: Request) {
  try {
    const upload = await readUpload(request);
    if (upload.response) return upload.response;

    const mode = upload.form.get("mode") ?? new URL(request.url).searchParams.get("mode") ?? undefined;
    if (mode !== undefined && mode !== "correction" && mode !== "new") {
      return failure(400, 'mode must be "correction" or "new".');
    }

    const sql = db();
    if (!sql) return failure(503, "Setup is incomplete: the database is not connected. See /api/health.");

    // Vercel sets this header itself, so a visitor cannot fake it there.
    const address = request.headers.get("x-forwarded-for")?.split(",")[0].trim() || "local";
    const slot = await takeUploadSlot(sql, address);
    if (!slot.ok) {
      return failure(429, `Upload limit reached (${UPLOADS_PER_HOUR} an hour). Try again in ${slot.retryMinutes} min.`);
    }

    const { event, guests } = upload.result;
    const run = await createRun(sql, { event, guests, print: fingerprint(upload.bytes), mode });
    return Response.json({ ok: true, ...run, url: `/e/${run.token}` } satisfies UploadResponse,
      { status: run.existing ? 200 : 201 });
  } catch (error) {
    console.error("upload failed", error);
    return failure(500, "The event could not be created. Try again.");
  }
}

const reject = wrongMethod("POST", "Use POST to upload a file.");
export { reject as GET, reject as PUT, reject as PATCH, reject as DELETE };
