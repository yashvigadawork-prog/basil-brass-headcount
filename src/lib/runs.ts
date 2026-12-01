// Creating and reading event runs. Section 3.7 and W4, W11, W17 of the build spec.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { isTestAddress, type EventDetails, type Guest } from "./check-file.ts";
import type { Sql } from "./db.ts";
import { LATE_HOURS } from "./close.ts";
import { HOST_KINDS } from "./outbox.ts";

export const UPLOADS_PER_HOUR = 30;

export type Mode = "correction" | "new";
export type Previous =
  | { kind: "same-file"; token: string }
  | { kind: "same-id"; active: boolean; saidNo: string[] };

export type Stage = "sending" | "collecting" | "closing" | "done" | "stopped";
export type SendStatus = "queued" | "sending" | "sent" | "recorded" | "failed";
export type SentEmail = { subject: string | null; body: string | null; status: SendStatus; at: string | null };
export type Received = {
  kind: "reply" | "auto" | "bounce" | "notice"; at: string; from: string | null; text: string; note: string | null;
  addedByHost: boolean;
  /** How it was read. null while a reply is still waiting to be read. */
  outcome: string | null; pending: boolean;
};
export type RunView = {
  eventId: string; eventName: string; capacity: number; windowMinutes: number;
  stage: Stage; startedAt: string | null; closesAt: string | null; replacedBy: string | null;
  /** Why something is still waiting to be sent, if anything is. */
  emailProblem: string | null;
  /** Closed a short while ago, so late replies are still being looked for. */
  watchingLate: boolean;
  /** Something is still waiting to be sent. */
  unsent: boolean;
  /** Set once the list has closed. */
  report: { text: string; incomplete: boolean; closedAt: string } | null;
  /** The report, escalations and check notices, with their full text (F18). */
  hostEmails: (SentEmail & { kind: "E6" | "E7" | "E9"; to: string })[];
  /** Mail from addresses not on the list that may be a reply. Not opened and not counted. */
  strangers: { from: string; at: string; maybe: string | null }[];
  /** Another run with the same event ID is still going. Its link is not given out. */
  otherRunActive: boolean;
  /** W9: false once the list has closed or stopped. */
  canAddReply: boolean;
  guests: {
    id: string; name: string; email: string; vip: boolean; heldBack: boolean; testAddress: boolean;
    bounced: boolean; answer: "yes" | "no" | "unclear" | null; optedOut: boolean; extras: number;
    unconfirmed: boolean; hostNote: string | null; sent: SentEmail[]; received: Received[];
    dietary: { label: string; people: number; forUnconfirmed: boolean }[]; firstYesAt: string | null;
    /** The last goodbye has gone or is going, so we will not email them again. */
    goodbye: boolean; invitationFailed: boolean;
    /** The final result, once the list has closed. */
    result: "ATTENDING" | "DECLINED" | "WAITLISTED" | "NO_REPLY" | null; seats: number | null;
  }[];
};

const sha256 = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
export const fingerprint = (bytes: Buffer) => sha256(bytes);

async function liveRunOfFile(sql: Sql, print: string) {
  const [run] = await sql`
    SELECT token FROM runs WHERE fingerprint = ${print} AND stage IN ('sending', 'collecting', 'closing')`;
  return run ? (run.token as string) : null;
}

export async function findPrevious(sql: Sql, eventId: string, guests: Guest[], print: string): Promise<Previous | null> {
  const token = await liveRunOfFile(sql, print);
  if (token) return { kind: "same-file", token };
  const emails = guests.map((g) => g.email.toLowerCase());
  const [found] = await sql`
    SELECT
      count(*) FILTER (WHERE r.stage IN ('sending', 'collecting', 'closing'))::int AS live,
      coalesce(array_agg(lower(g.email)) FILTER (
        WHERE (g.answer = 'no' OR g.opted_out OR g.held_back) AND lower(g.email) = ANY(${emails})
      ), '{}') AS said_no
    FROM runs r JOIN guests g ON g.run_id = r.id
    WHERE lower(r.event_id) = lower(${eventId})`;
  const active = found.live > 0;
  const refused = new Set<string>(found.said_no);
  if (!active && refused.size === 0) return null; // W17: only ask when it matters
  return {
    kind: "same-id",
    active,
    saidNo: guests.filter((g) => refused.has(g.email.toLowerCase())).map((g) => `${g.id} ${g.name}`),
  };
}

export async function createRun(
  sql: Sql,
  { event, guests, print, mode }: { event: EventDetails; guests: Guest[]; print: string; mode?: Mode },
): Promise<{ token: string; existing: boolean }> {
  const previous = await findPrevious(sql, event.id, guests, print);
  if (previous?.kind === "same-file") return { token: previous.token, existing: true };
  // Stopping another event cannot be undone, so it happens only when someone chooses "correction".
  const correction = mode === "correction";
  const token = randomBytes(16).toString("base64url");
  const rows = JSON.stringify(guests.map((g) => ({
    file_row: g.row, guest_id: g.id, name: g.name, email: g.email, vip: g.vip,
    reply_token: randomBytes(8).toString("hex"),
    message_id: `<${randomUUID()}@basil-brass.mail>`,
  })));
  // One statement, so it all happens or none of it does. The old run stops only if the new one was inserted.
  const created = await sql`
    WITH created AS (
      INSERT INTO runs (token, event_id, event_name, capacity, host_email, reminder_gap_minutes, window_minutes, fingerprint)
      VALUES (${token}, ${event.id}, ${event.name}, ${event.capacity}, ${event.hostEmail},
              ${event.reminderGap}, ${event.window}, ${print})
      ON CONFLICT (fingerprint) WHERE stage IN ('sending', 'collecting', 'closing') DO NOTHING
      RETURNING id
    ), replaced AS (
      UPDATE runs SET stage = 'stopped', replaced_by = created.id FROM created
      WHERE ${correction}::boolean AND lower(runs.event_id) = lower(${event.id})
        AND runs.stage IN ('sending', 'collecting', 'closing')
    ), listed AS (
      INSERT INTO guests (run_id, file_row, guest_id, name, email, vip, reply_token, held_back)
      SELECT created.id, n.file_row, n.guest_id, n.name, n.email, n.vip, n.reply_token,
        ${correction}::boolean AND EXISTS (
          SELECT 1 FROM guests o JOIN runs r ON r.id = o.run_id
          WHERE lower(r.event_id) = lower(${event.id}) AND lower(o.email) = lower(n.email)
            AND (o.answer = 'no' OR o.opted_out OR o.held_back))
      FROM created, jsonb_to_recordset(${rows}::jsonb)
        AS n (file_row int, guest_id text, name text, email text, vip boolean, reply_token text)
      RETURNING run_id, file_row, email, held_back
    ), queued AS (
      -- The invitations are saved with the run. Nothing is ever sent without a saved row.
      INSERT INTO outbox (run_id, file_row, kind, dedupe, to_address, message_id)
      SELECT l.run_id, l.file_row, 'E1', l.run_id || ':' || l.file_row || ':E1', l.email, m.message_id
      FROM listed l
      JOIN jsonb_to_recordset(${rows}::jsonb) AS m (file_row int, message_id text) USING (file_row)
      WHERE NOT l.held_back
      ORDER BY l.file_row
    )
    SELECT id FROM created`;
  if (created.length) return { token, existing: false };
  // W4: another request created the run for this file a moment ago.
  const other = await liveRunOfFile(sql, print);
  if (!other) throw new Error("run was not created");
  return { token: other, existing: true };
}

export async function findRunId(sql: Sql, token: string) {
  const [run] = await sql`SELECT id FROM runs WHERE token = ${token}`;
  return run ? (run.id as string) : null;
}

export async function getRun(sql: Sql, token: string): Promise<RunView | null> {
  const [run] = await sql`
    SELECT r.*, next.token AS replaced_by_token
    FROM runs r LEFT JOIN runs next ON next.id = r.replaced_by
    WHERE r.token = ${token}`;
  if (!run) return null;
  const [guests, sent, received, [others]] = await Promise.all([
    sql`
      SELECT file_row, guest_id, name, email, vip, held_back, bounced, answer, opted_out, extra_confirmed,
        extra_unconfirmed, host_note, result, seats, dietary, first_yes_at
      FROM guests WHERE run_id = ${run.id} ORDER BY file_row`,
    sql`
      SELECT file_row, kind, to_address, subject, body, status, sent_at, problem FROM outbox
      WHERE run_id = ${run.id} ORDER BY id`,
    sql`
      SELECT file_row, kind, received_at, from_address, body, note, added_by_host, outcome, read_at FROM messages
      WHERE run_id = ${run.id} ORDER BY received_at`,
    sql`
      SELECT count(*)::int AS n FROM runs
      WHERE lower(event_id) = lower(${run.event_id}) AND id <> ${run.id} AND stage IN ('sending', 'collecting', 'closing')`,
  ]);
  const iso = (value: unknown) => (value ? new Date(value as string).toISOString() : null);
  return {
    eventId: run.event_id, eventName: run.event_name, capacity: run.capacity, windowMinutes: run.window_minutes,
    stage: run.stage, startedAt: iso(run.started_at), closesAt: iso(run.closes_at), replacedBy: run.replaced_by_token,
    emailProblem: sent.find((s) => (s.status === "queued" || s.status === "sending") && s.problem)?.problem ?? null,
    canAddReply: (run.stage === "sending" || run.stage === "collecting") &&
      (!run.closes_at || new Date(run.closes_at) > new Date()),
    unsent: sent.some((s) => s.status === "queued" || s.status === "sending"),
    watchingLate: run.stage === "done" && run.closed_at !== null &&
      Date.now() - new Date(run.closed_at).getTime() < LATE_HOURS * 3_600_000 &&
      sent.some((s) => s.kind === "E1" && s.status === "sent"),
    strangers: received.filter((m) => m.kind === "unmatched")
      .map((m) => ({ from: m.from_address, at: iso(m.received_at)!, maybe: m.note })),
    otherRunActive: others.n > 0 && ["sending", "collecting", "closing"].includes(run.stage),
    report: run.report ? { text: run.report, incomplete: run.incomplete, closedAt: iso(run.closed_at)! } : null,
    hostEmails: sent.filter((s) => HOST_KINDS.includes(s.kind)).map((s) => ({
      kind: s.kind, to: s.to_address, subject: s.subject, body: s.body, status: s.status, at: iso(s.sent_at),
    })),
    guests: guests.map((g) => ({
      id: g.guest_id, name: g.name, email: g.email, vip: g.vip, heldBack: g.held_back,
      testAddress: isTestAddress(g.email), bounced: g.bounced,
      answer: g.answer, optedOut: g.opted_out, extras: g.extra_confirmed, unconfirmed: g.extra_unconfirmed,
      hostNote: g.host_note || null,
      result: g.result, seats: g.seats, dietary: g.dietary, firstYesAt: iso(g.first_yes_at),
      goodbye: sent.some((s) => s.file_row === g.file_row && s.kind === "E12"),
      invitationFailed: sent.some((s) => s.file_row === g.file_row && s.kind === "E1" && s.status === "failed"),
      sent: sent.filter((s) => s.file_row === g.file_row && !HOST_KINDS.includes(s.kind))
        .map((s) => ({ subject: s.subject, body: s.body, status: s.status, at: iso(s.sent_at) })),
      received: received.filter((m) => m.file_row === g.file_row).map((m) => ({
        kind: m.kind, at: iso(m.received_at)!, from: m.from_address, text: m.body, note: m.note,
        addedByHost: m.added_by_host, outcome: m.outcome, pending: m.kind === "reply" && !m.read_at,
      })),
    })),
  };
}

/** W11. Records the attempt when allowed. Otherwise says how many minutes to wait. */
export async function takeUploadSlot(
  sql: Sql, address: string, limit = UPLOADS_PER_HOUR,
): Promise<{ ok: true } | { ok: false; retryMinutes: number }> {
  const visitor = sha256(address); // the raw network address is not stored
  const taken = await sql`
    INSERT INTO upload_log (visitor)
    SELECT ${visitor}
    WHERE (SELECT count(*) FROM upload_log WHERE visitor = ${visitor} AND at > now() - interval '1 hour') < ${limit}
    RETURNING 1`;
  if (taken.length) return { ok: true };
  const [oldest] = await sql`
    SELECT ceil(extract(epoch FROM min(at) + interval '1 hour' - now()) / 60)::int AS minutes
    FROM upload_log WHERE visitor = ${visitor} AND at > now() - interval '1 hour'`;
  return { ok: false, retryMinutes: Math.max(1, oldest.minutes ?? 1) };
}
