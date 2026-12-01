import { after } from "next/server";
import { ADDED_REPLIES_PER_HOUR, addReply } from "@/lib/add-reply";
import { aiKey, geminiReader } from "@/lib/ai";
import { db } from "@/lib/db";
import { gmailCredentials, gmailMailer } from "@/lib/gmail";
import { sendQueue } from "@/lib/outbox";
import { readPending } from "@/lib/read-pending";
import { findRunId, takeUploadSlot } from "@/lib/runs";
import { failure, visitorAddress, wrongMethod, type Failure } from "@/lib/upload-request";

export type ReplyResponse = { ok: true } | Failure;

export const maxDuration = 120;

export async function POST(request: Request, context: RouteContext<"/api/runs/[token]/reply">) {
  const { token } = await context.params;
  try {
    const body = await request.json().catch(() => null);
    const guest = typeof body?.guest === "string" ? body.guest : "";
    const text = typeof body?.text === "string" ? body.text.trim() : "";
    if (!guest) return failure(400, 'Send JSON with "guest" (the guest ID) and "text".');
    if (!text) return failure(400, "Type what the guest said.");

    const sql = db();
    if (!sql) return failure(503, "Setup is incomplete: the database is not connected. See /api/health.");
    const key = aiKey();
    const credentials = gmailCredentials();
    if (!key || !credentials) return failure(503, "Setup is incomplete. See /api/health.");
    const runId = await findRunId(sql, token);
    if (!runId) return failure(404, "Event not found.");
    // This page is public and every added reply is read by a paid service.
    const slot = await takeUploadSlot(sql, `reply:${visitorAddress(request)}`, ADDED_REPLIES_PER_HOUR);
    if (!slot.ok) return failure(429, `Too many added replies. Try again in ${slot.retryMinutes} min.`);
    if (!await addReply(sql, runId, guest, text)) {
      return failure(409, "That reply could not be added: the guest is not on this list, or the list has closed.");
    }

    // The reply is saved. If reading fails now, the next check reads it.
    const result = await readPending(sql, geminiReader(key)).catch((error) => {
      console.error("reading failed", error);
      return null;
    });
    after(async () => {
      const mailer = gmailMailer(credentials);
      try {
        for (const id of new Set([runId, ...(result?.runs ?? [])])) await sendQueue(sql, mailer, id);
      } catch (error) {
        console.error("sending after an added reply failed", error);
      } finally {
        mailer.close();
      }
    });
    return Response.json({ ok: true } satisfies ReplyResponse, { status: 201 });
  } catch (error) {
    console.error("adding a reply failed", error);
    return failure(500, "The reply could not be added. Try again.");
  }
}

const reject = wrongMethod("POST", "Use POST to add a reply.");
export { reject as GET, reject as PUT, reject as PATCH, reject as DELETE };
