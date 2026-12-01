import { isTestAddress } from "@/lib/check-file";
import { db } from "@/lib/db";
import { INVITE_CAP, sentToday } from "@/lib/outbox";
import { findPrevious, fingerprint, type Previous } from "@/lib/runs";
import { failure, readUpload, wrongMethod, type Failure } from "@/lib/upload-request";

export type Preview = {
  eventId: string; eventName: string; guests: number; vips: number; capacity: number;
  reminderMinutes: number[]; windowMinutes: number; testGuests: number; hostIsTest: boolean;
};
export type CheckResponse =
  | { ok: true; warnings: string[]; preview: Preview; previous: Previous | null }
  | Failure;

export async function POST(request: Request) {
  try {
    const upload = await readUpload(request);
    if (upload.response) return upload.response;
    const { event, guests, warnings } = upload.result;

    // Checking still works if the database is unavailable (S10). Upload decides again anyway.
    const sql = db();
    const previous = sql
      ? await findPrevious(sql, event.id, guests, fingerprint(upload.bytes)).catch((error) => {
          console.error("previous run lookup failed", error);
          return null;
        })
      : null;

    const testGuests = guests.filter((g) => isTestAddress(g.email)).length;
    const used = sql ? await sentToday(sql).catch(() => 0) : 0;
    if (used + guests.length - testGuests > INVITE_CAP) { // W12
      warnings.push(`This list could pass the daily limit of ${INVITE_CAP} invitations. ${used} emails were sent in the last 24 hours, so some invitations may wait.`);
    }

    return Response.json({
      ok: true,
      warnings,
      previous,
      preview: {
        eventId: event.id,
        eventName: event.name,
        guests: guests.length,
        vips: guests.filter((g) => g.vip).length,
        capacity: event.capacity,
        // At most 2 reminders, and none at or after close.
        reminderMinutes: [1, 2].map((n) => n * event.reminderGap).filter((m) => m < event.window),
        windowMinutes: event.window,
        testGuests,
        hostIsTest: isTestAddress(event.hostEmail),
      },
    } satisfies CheckResponse);
  } catch (error) {
    console.error("check failed", error);
    return failure(500, "Something went wrong while checking the file. Try again.");
  }
}

const reject = wrongMethod("POST", "Use POST to check a file.");
export { reject as GET, reject as PUT, reject as PATCH, reject as DELETE };
