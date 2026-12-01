// Queues reminders, and closes a list: seats, results, report and closing emails (build spec 6.3 step 6).
import { randomUUID } from "node:crypto";
import { isTestAddress } from "./check-file.ts";
import type { Sql } from "./db.ts";
import { closeEvent, dueReminder, type Party, type Reminder } from "./rules.ts";

const SETTLE_MS = 20_000; // T9: replies still on their way get time to arrive
/** After close the mailbox is still read this long, so a late reply can be answered. */
export const LATE_HOURS = 2;
const WAIT_MS = 10 * 60_000; // Q: how long to wait for the AI or the mailbox
const newId = () => `<${randomUUID()}@basil-brass.mail>`;
const date = (value: unknown) => (value ? new Date(value as string) : null);

export async function queueReminders(sql: Sql, runId: string, now: Date) {
  const [run] = await sql`
    SELECT reminder_gap_minutes AS gap, closes_at FROM runs WHERE id = ${runId} AND stage IN ('sending', 'collecting')`;
  if (!run?.closes_at) return 0;
  const [guests, emails] = await Promise.all([
    sql`
      SELECT g.file_row, g.email, g.held_back, g.bounced, g.opted_out,
        g.answer IS NOT NULL OR EXISTS (
          SELECT 1 FROM messages m WHERE m.run_id = g.run_id AND m.file_row = g.file_row AND m.kind = 'reply') AS replied
      FROM guests g WHERE g.run_id = ${runId}`,
    sql`
      SELECT file_row, kind, status, coalesce(sent_at, claimed_at) AS at FROM outbox
      WHERE run_id = ${runId} AND kind IN ('E1', 'E2', 'E3')`,
  ]);
  let queued = 0;
  for (const g of guests) {
    const own = emails.filter((e) => e.file_row === g.file_row);
    const invitation = own.find((e) => e.kind === "E1" && (e.status === "sent" || e.status === "recorded"));
    const reminders: Reminder[] = own.filter((e) => e.kind !== "E1")
      .map((e) => ({ kind: e.kind, status: e.status, at: date(e.at) }));
    const kind = dueReminder(
      { invitedAt: date(invitation?.at), reminders, replied: g.replied, heldBack: g.held_back, bounced: g.bounced, optedOut: g.opted_out },
      { now, gapMinutes: run.gap, closesAt: new Date(run.closes_at) },
    );
    if (!kind) continue;
    const added = await sql`
      INSERT INTO outbox (run_id, file_row, kind, dedupe, to_address, message_id)
      VALUES (${runId}, ${g.file_row}, ${kind}, ${`${runId}:${g.file_row}:${kind}`}, ${g.email}, ${newId()})
      ON CONFLICT (dedupe) DO NOTHING RETURNING 1`;
    queued += added.length;
  }
  return queued;
}

/** "open": not time yet. "waiting": time, but a reply may still be unread. "closed": done just now. */
export async function closeIfDue(
  sql: Sql, runId: string, { now, mailboxFailed }: { now: Date; mailboxFailed: boolean },
): Promise<"open" | "waiting" | "closed"> {
  const [run] = await sql`
    SELECT event_id, event_name, capacity, host_email, closes_at FROM runs
    WHERE id = ${runId} AND stage IN ('sending', 'collecting', 'closing')`;
  if (!run?.closes_at) return "open";
  const closes = new Date(run.closes_at);
  if (now.getTime() < closes.getTime() + SETTLE_MS) return "open"; // T5: closing, not reminding, from here

  // Unread replies are looked for first: if there are none, no reader can still be changing a guest.
  const unread = await sql`
    SELECT file_row, body FROM messages
    WHERE run_id = ${runId} AND kind = 'reply' AND read_at IS NULL AND received_at <= ${closes.toISOString()}
    ORDER BY received_at`;
  const [guests, emails, replies] = await Promise.all([
    sql`SELECT * FROM guests WHERE run_id = ${runId} ORDER BY file_row`,
    sql`SELECT file_row, kind, status FROM outbox WHERE run_id = ${runId}`,
    sql`
      SELECT DISTINCT file_row FROM messages
      WHERE run_id = ${runId} AND kind = 'reply' AND received_at <= ${closes.toISOString()}`,
  ]);
  // Only an event that really emailed someone can have replies in the mailbox.
  const mailboxDown = mailboxFailed && emails.some((e) => e.kind === "E1" && e.status === "sent");
  if ((unread.length > 0 || mailboxDown) && now.getTime() < closes.getTime() + WAIT_MS) {
    await sql`UPDATE runs SET stage = 'closing' WHERE id = ${runId} AND stage IN ('sending', 'collecting')`;
    return "waiting";
  }

  const replied = new Set(replies.map((r) => r.file_row));
  const parties: Party[] = guests.map((g) => {
    const own = emails.filter((e) => e.file_row === g.file_row);
    return {
      fileRow: g.file_row, id: g.guest_id, name: g.name, email: g.email, vip: g.vip, testAddress: isTestAddress(g.email),
      heldBack: g.held_back, optedOut: g.opted_out, answer: g.answer, extras: g.extra_confirmed,
      unconfirmed: g.extra_unconfirmed, dietary: g.dietary,
      firstYesAt: g.first_yes_at ? new Date(g.first_yes_at).toISOString() : null,
      undelivered: g.bounced || own.some((e) => e.kind === "E1" && e.status === "failed"),
      goodbye: own.some((e) => e.kind === "E12"),
      replied: replied.has(g.file_row),
      unread: unread.filter((m) => m.file_row === g.file_row).map((m) => m.body as string),
    };
  });
  const result = closeEvent(parties, {
    eventId: run.event_id, eventName: run.event_name, capacity: run.capacity, mailboxDown,
  });

  const outcomes = JSON.stringify(result.results.map((r) => ({ file_row: r.party.fileRow, result: r.status, seats: r.seats })));
  const closing = JSON.stringify(result.emails.map((e, position) => ({
    position, file_row: e.fileRow, kind: e.kind, subject: e.email.subject, body: e.email.text, message_id: newId(),
    to_address: e.to === "host" ? run.host_email : guests.find((g) => g.file_row === e.fileRow)!.email,
  })));
  // One transaction: seats, report and emails appear together or not at all.
  await sql.transaction([
    sql`
      UPDATE guests g SET result = o.result, seats = o.seats
      FROM jsonb_to_recordset(${outcomes}::jsonb) AS o (file_row int, result text, seats int)
      WHERE g.run_id = ${runId} AND g.file_row = o.file_row`,
    // Nothing waiting from before the close goes out now, except a goodbye.
    sql`DELETE FROM outbox WHERE run_id = ${runId} AND status = 'queued' AND kind <> 'E12'`,
    sql`
      INSERT INTO outbox (run_id, file_row, kind, dedupe, to_address, subject, body, message_id)
      SELECT ${runId}, c.file_row, c.kind, ${runId} || ':' || c.file_row || ':' || c.kind, c.to_address,
        c.subject, c.body, c.message_id
      FROM jsonb_to_recordset(${closing}::jsonb)
        AS c (position int, file_row int, kind text, to_address text, subject text, body text, message_id text)
      ORDER BY c.position
      ON CONFLICT (dedupe) DO NOTHING`,
    sql`
      UPDATE runs SET stage = 'done', report = ${result.report}, incomplete = ${result.incomplete}, closed_at = now()
      WHERE id = ${runId} AND stage IN ('sending', 'collecting', 'closing')`,
  ]);
  return "closed";
}

/**
 * Events with something left to do: still open, closed with an email not yet gone (S4), or closed
 * recently after really emailing someone, so that a late reply may still arrive.
 */
export async function activeRuns(sql: Sql, only?: string[]) {
  const ids = only ?? null;
  const rows = await sql`
    SELECT r.id FROM runs r
    WHERE (${ids}::bigint[] IS NULL OR r.id = ANY(${ids}::bigint[])) AND (
      r.stage IN ('sending', 'collecting', 'closing')
      OR (r.stage = 'done' AND EXISTS (SELECT 1 FROM outbox o WHERE o.run_id = r.id AND o.status IN ('queued', 'sending')))
      OR (r.stage = 'done' AND r.closed_at > now() - ${LATE_HOURS}::int * interval '1 hour'
        AND EXISTS (SELECT 1 FROM outbox o WHERE o.run_id = r.id AND o.kind = 'E1' AND o.status = 'sent')))
    ORDER BY r.id`;
  return rows.map((r) => r.id as string);
}
