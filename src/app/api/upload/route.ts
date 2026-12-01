import { after } from "next/server";
import { forgetActive } from "@/lib/active";
import { aiKey } from "@/lib/ai";
import { db } from "@/lib/db";
import { gmailCredentials, gmailMailer } from "@/lib/gmail";
import { sendQueue } from "@/lib/outbox";
import { createRun, findRunId, fingerprint, takeUploadSlot, UPLOADS_PER_HOUR } from "@/lib/runs";
import { failure, readUpload, visitorAddress, wrongMethod, type Failure } from "@/lib/upload-request";

export type UploadResponse = { ok: true; token: string; url: string; existing: boolean } | Failure;

export const maxDuration = 300;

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

    const credentials = gmailCredentials();
    if (!credentials) return failure(503, "Setup is incomplete: email is not connected. See /api/health."); // C1
    if (!aiKey()) return failure(503, "Setup is incomplete: the AI key is missing. See /api/health.");

    const slot = await takeUploadSlot(sql, visitorAddress(request));
    if (!slot.ok) {
      return failure(429, `Upload limit reached (${UPLOADS_PER_HOUR} an hour). Try again in ${slot.retryMinutes} min.`);
    }

    const { event, guests } = upload.result;
    const run = await createRun(sql, { event, guests, print: fingerprint(upload.bytes), mode });
    // W5: invitations go out after the answer, so closing the page does not stop them.
    if (!run.existing) {
      forgetActive(); // the next timer call must see this event
      after(async () => {
        const mailer = gmailMailer(credentials);
        try {
          await sendQueue(sql, mailer, (await findRunId(sql, run.token))!);
        } catch (error) {
          console.error("sending invitations failed", error);
        } finally {
          mailer.close();
        }
      });
    }
    return Response.json({ ok: true, ...run, url: `/e/${run.token}` } satisfies UploadResponse,
      { status: run.existing ? 200 : 201 });
  } catch (error) {
    console.error("upload failed", error);
    return failure(500, "The event could not be created. Try again.");
  }
}

const reject = wrongMethod("POST", "Use POST to upload a file.");
export { reject as GET, reject as PUT, reject as PATCH, reject as DELETE };
