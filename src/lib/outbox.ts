// Sends saved emails. A row is claimed before sending, so two workers cannot send it twice (spec 6.4).
import { isTestAddress } from "./check-file.ts";
import type { Sql } from "./db.ts";
import { guestEmail, replyAddress, type Email, type GuestKind } from "./emails.ts";
import type { Mailer } from "./gmail.ts";

export const DAILY_CAP = 450; // W11
/** New invitations stop here, so running events can still send replies, reminders and reports. */
export const INVITE_CAP = 400;
/** Emails to the host. Some carry a guest's file row, but a reply to them is never that guest's. */
export const HOST_KINDS = ["E6", "E7", "E8", "E9"];
const CLOSING_KINDS = ["E5", "E6", "E7", "E9", "E10", "E15"];
const MAX_ATTEMPTS = 4; // S3: the first try and 3 retries

export type Failure = "auth" | "limit" | "rejected" | "temporary" | "unknown";

export const PROBLEMS = {
  auth: "Gmail did not accept the sign-in. Check the app password.",
  limit: "Gmail is limiting how much can be sent right now. It will be tried again.",
  rejected: "Gmail rejected this address.",
  temporary: "Gmail could not send just now.",
  unknown: "The connection dropped while sending. Gmail’s Sent folder is checked before any second try.",
  cap: `The daily limit of ${DAILY_CAP} emails is reached. Try again later.`,
};

export function sendFailure(error: unknown): Failure {
  const e = error as { code?: string; responseCode?: number; response?: string; command?: string };
  if (e.code === "EAUTH" || e.responseCode === 534 || e.responseCode === 535) return "auth";
  if (/5\.4\.5|daily user sending (limit|quota)/i.test(e.response ?? "")) return "limit";
  // Slow down, say: stop this pass and use up none of the guest's tries.
  if (e.responseCode === 454 || (e.responseCode && e.responseCode < 500 && /4\.7\.0|too many|rate limit/i.test(e.response ?? ""))) {
    return "limit";
  }
  if (!e.responseCode) return "unknown"; // no answer from Gmail, so it may or may not have gone
  // S2: only a refusal of the recipient or the message is permanent.
  return e.responseCode >= 500 && /^(RCPT TO|DATA)/.test(e.command ?? "") ? "rejected" : "temporary";
}

export async function sentToday(sql: Sql) {
  const [row] = await sql`
    SELECT count(*)::int AS n FROM outbox WHERE status = 'sent' AND sent_at > now() - interval '24 hours'`;
  return row.n as number;
}

type Row = { id: string; kind: string; to_address: string; message_id: string; attempts: number };

// S4: the host must get the report, so a passing fault never makes us give up on it.
const givesUp = (row: { kind: string; attempts: number }) => row.attempts >= MAX_ATTEMPTS && row.kind !== "E6";

/**
 * Records a test address, or really sends. The text is saved first, so a crash leaves a record.
 * Returns the reason when it did not go.
 */
export async function deliver(sql: Sql, mailer: Mailer, row: Row, email: Email, replyTo?: string): Promise<Failure | null> {
  await sql`UPDATE outbox SET subject = ${email.subject}, body = ${email.text} WHERE id = ${row.id}`;
  if (isTestAddress(row.to_address)) { // F18
    await sql`UPDATE outbox SET status = 'recorded', sent_at = now(), problem = NULL WHERE id = ${row.id}`;
    return null;
  }
  try {
    await mailer.send({ to: row.to_address, subject: email.subject, text: email.text, replyTo, messageId: row.message_id });
  } catch (error) {
    const why = sendFailure(error);
    console.error(`email ${row.id} not sent: ${why}`, (error as Error).message);
    const givenUp = why === "rejected" || (why === "temporary" && givesUp(row));
    // "unknown" stays "sending" until recover() has looked in the Sent folder.
    const status = givenUp ? "failed" : why === "unknown" ? "sending" : "queued";
    // A bad password or a daily limit says nothing about this email, so it does not use up a try.
    const refund = why === "auth" || why === "limit" ? 1 : 0;
    await sql`
      UPDATE outbox SET status = ${status}, problem = ${PROBLEMS[why]}, attempts = attempts - ${refund}::int
      WHERE id = ${row.id}`;
    return why;
  }
  await sql`UPDATE outbox SET status = 'sent', sent_at = now(), problem = NULL WHERE id = ${row.id}`;
  return null;
}

/** S5: settles rows a dropped connection or a crash left half done. */
async function recover(sql: Sql, mailer: Mailer, runId: string) {
  const stuck = await sql`
    SELECT id, kind, message_id, attempts FROM outbox
    WHERE run_id = ${runId} AND status = 'sending' AND claimed_at < now() - interval '2 minutes'`;
  for (const row of stuck) {
    let sent: boolean;
    try {
      sent = await mailer.wasSent(row.message_id);
    } catch (error) {
      console.error("sent folder check failed", (error as Error).message);
      return; // not knowing is safer than sending twice
    }
    const status = sent ? "sent" : givesUp(row as Row) ? "failed" : "queued";
    await sql`
      UPDATE outbox SET status = ${status}, sent_at = CASE WHEN ${sent}::boolean THEN claimed_at END,
        problem = CASE WHEN ${sent}::boolean THEN NULL ELSE problem END
      WHERE id = ${row.id} AND status = 'sending'`;
  }
}

/** The clock starts at the first invitation sent or recorded (2.1). */
async function startClock(sql: Sql, runId: string, at: Date) {
  await sql`
    UPDATE runs SET started_at = ${at.toISOString()}::timestamptz,
      closes_at = ${at.toISOString()}::timestamptz + window_minutes * interval '1 minute'
    WHERE id = ${runId} AND started_at IS NULL`;
}

/** Sends what one run has waiting, until it is all gone, something stops it, or time runs short (T8). */
export async function sendQueue(sql: Sql, mailer: Mailer, runId: string, budgetMs = 240_000) {
  const deadline = Date.now() + budgetMs;
  await recover(sql, mailer, runId);
  let after = "0"; // each row is tried once per pass, and retries wait for the next check
  while (Date.now() < deadline) {
    const used = await sentToday(sql);
    const invitations = used < INVITE_CAP;
    if (!invitations) {
      await sql`
        UPDATE outbox SET problem = ${PROBLEMS.cap}
        WHERE run_id = ${runId} AND status = 'queued' AND (kind = 'E1' OR ${used >= DAILY_CAP}::boolean)`;
    }
    if (used >= DAILY_CAP) break;
    const [row] = await sql`
      UPDATE outbox SET status = 'sending', claimed_at = now(), attempts = attempts + 1
      WHERE status = 'queued' AND id = (
        SELECT o.id FROM outbox o JOIN runs r ON r.id = o.run_id
        WHERE o.run_id = ${runId} AND o.status = 'queued' AND o.id > ${after}
          AND (r.stage IN ('sending', 'collecting', 'closing')
            OR (r.stage = 'done' AND o.kind IN ('E5', 'E6', 'E7', 'E9', 'E10', 'E12', 'E13', 'E15')))
          -- No reminder at or after close, or once the guest has replied.
          AND (o.kind NOT IN ('E2', 'E3') OR (now() < r.closes_at AND NOT EXISTS (
            SELECT 1 FROM messages m WHERE m.run_id = o.run_id AND m.file_row = o.file_row AND m.kind = 'reply')))
          AND (o.kind <> 'E1' OR ${invitations}::boolean)
          -- A last stop against any fault or mail loop: never more than 7 emails to one guest in one event (4.1).
          AND (o.kind IN ('E6', 'E7', 'E8', 'E9') OR (
            SELECT count(*) FROM outbox p WHERE p.run_id = o.run_id AND p.file_row = o.file_row
              AND p.kind NOT IN ('E6', 'E7', 'E8', 'E9') AND p.status IN ('sent', 'recorded', 'sending')) < 7)
        ORDER BY o.id LIMIT 1 FOR UPDATE OF o SKIP LOCKED)
      RETURNING *`;
    if (!row) break;
    after = row.id;
    const now = new Date();
    const toHost = HOST_KINDS.includes(row.kind);
    const [info] = await sql`
      SELECT r.event_id, r.event_name, r.window_minutes, r.closes_at, g.name, g.reply_token,
        g.answer, g.opted_out, g.extra_confirmed, g.extra_unconfirmed, g.dietary
      FROM runs r LEFT JOIN guests g ON g.run_id = r.id AND g.file_row = ${row.file_row}
      WHERE r.id = ${runId}`;
    const closes = info.closes_at ? new Date(info.closes_at) : new Date(now.getTime() + info.window_minutes * 60_000);
    // Closing emails were written when the list closed. The rest are written now, from what is true now,
    // so a retried invitation gets a fresh reply time (2.1).
    const email = CLOSING_KINDS.includes(row.kind) ? { subject: row.subject as string, text: row.body as string }
      : guestEmail(row.kind as GuestKind, {
        eventId: info.event_id, eventName: info.event_name, guestName: info.name, closes,
        extras: info.extra_confirmed, unconfirmed: info.extra_unconfirmed, dietary: info.dietary ?? [],
        coming: info.answer === "yes", optedOut: info.opted_out,
      });
    const why = await deliver(sql, mailer, row as Row, email,
      toHost ? undefined : replyAddress(mailer.address, info.reply_token));
    if (!why) await startClock(sql, runId, now);
    else if (why === "auth" || why === "limit") {
      await sql`UPDATE outbox SET problem = ${PROBLEMS[why]} WHERE run_id = ${runId} AND status = 'queued'`;
      break;
    }
  }
  // "All sent or failed" moves the event on, even if nothing could be delivered.
  await sql`
    UPDATE runs SET stage = 'collecting', started_at = coalesce(started_at, now()),
      closes_at = coalesce(closes_at, now() + window_minutes * interval '1 minute')
    WHERE id = ${runId} AND stage = 'sending' AND NOT EXISTS (
      SELECT 1 FROM outbox WHERE run_id = ${runId} AND kind = 'E1' AND status IN ('queued', 'sending'))`;
}
