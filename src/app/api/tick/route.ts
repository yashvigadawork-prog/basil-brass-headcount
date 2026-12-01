import { timingSafeEqual } from "node:crypto";
import { after } from "next/server";
import { anyEventActive, forgetActive } from "@/lib/active";
import { aiKey, geminiReader } from "@/lib/ai";
import { checkNow } from "@/lib/check-now";
import { activeRuns } from "@/lib/close";
import { db } from "@/lib/db";
import { gmailCredentials, gmailMailbox, gmailMailer } from "@/lib/gmail";
import { failure, wrongMethod } from "@/lib/upload-request";

export const maxDuration = 300;

/** T1. Compared in constant time, so the secret cannot be guessed from how long a refusal takes. */
function allowed(header: string | null, secret: string) {
  const given = Buffer.from(header ?? "");
  const wanted = Buffer.from(`Bearer ${secret}`);
  return given.length === wanted.length && timingSafeEqual(given, wanted);
}

export async function GET(request: Request) {
  const header = request.headers.get("authorization");
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return failure(503, "Setup is incomplete: CRON_SECRET is missing.");
  if (!allowed(header, secret)) return failure(401, "Not allowed.");
  try {
    if (!await anyEventActive()) return Response.json({ ok: true, checking: false });
    const sql = db();
    const credentials = gmailCredentials();
    const key = aiKey();
    if (!sql || !credentials || !key) return failure(503, "Setup is incomplete. See /api/health.");
    // The timer service waits only 30 seconds, so answer now and work afterwards (6.2).
    after(async () => {
      const mailer = gmailMailer(credentials);
      try {
        await checkNow(sql, mailer, gmailMailbox(credentials), geminiReader(key));
        if ((await activeRuns(sql)).length === 0) forgetActive();
      } catch (error) {
        console.error("timer check failed", error);
      } finally {
        mailer.close();
      }
    });
    return Response.json({ ok: true, checking: true });
  } catch (error) {
    console.error("timer call failed", error);
    return failure(500, "The check could not start.");
  }
}

const reject = wrongMethod("GET", "Use GET for the timer.");
export { reject as POST, reject as PUT, reject as PATCH, reject as DELETE };
