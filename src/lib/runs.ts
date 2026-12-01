// Creating and reading event runs. Section 3.7 and W4, W11, W17 of the build spec.
import { createHash, randomBytes } from "node:crypto";
import { isTestAddress, type EventDetails, type Guest } from "./check-file.ts";
import type { Sql } from "./db.ts";

export const UPLOADS_PER_HOUR = 30;

export type Mode = "correction" | "new";
export type Previous =
  | { kind: "same-file"; token: string }
  | { kind: "same-id"; preselect: Mode; active: boolean; saidNo: string[] };

export type Stage = "sending" | "collecting" | "closing" | "done" | "stopped";
export type RunView = {
  eventId: string; eventName: string; capacity: number; windowMinutes: number;
  stage: Stage; startedAt: string | null; closesAt: string | null; replacedBy: string | null;
  guests: { id: string; name: string; email: string; vip: boolean; heldBack: boolean; testAddress: boolean }[];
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
    preselect: active ? "correction" : "new",
    saidNo: guests.filter((g) => refused.has(g.email.toLowerCase())).map((g) => `${g.id} ${g.name}`),
  };
}

export async function createRun(
  sql: Sql,
  { event, guests, print, mode }: { event: EventDetails; guests: Guest[]; print: string; mode?: Mode },
): Promise<{ token: string; existing: boolean }> {
  const previous = await findPrevious(sql, event.id, guests, print);
  if (previous?.kind === "same-file") return { token: previous.token, existing: true };
  const correction = (mode ?? previous?.preselect ?? "new") === "correction";
  const token = randomBytes(16).toString("base64url");
  const rows = JSON.stringify(guests.map((g) => ({
    file_row: g.row, guest_id: g.id, name: g.name, email: g.email, vip: g.vip,
    reply_token: randomBytes(8).toString("hex"),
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
    )
    SELECT id FROM created`;
  if (created.length) return { token, existing: false };
  // W4: another request created the run for this file a moment ago.
  const other = await liveRunOfFile(sql, print);
  if (!other) throw new Error("run was not created");
  return { token: other, existing: true };
}

export async function getRun(sql: Sql, token: string): Promise<RunView | null> {
  const [run] = await sql`
    SELECT r.*, next.token AS replaced_by_token
    FROM runs r LEFT JOIN runs next ON next.id = r.replaced_by
    WHERE r.token = ${token}`;
  if (!run) return null;
  const guests = await sql`
    SELECT guest_id, name, email, vip, held_back FROM guests WHERE run_id = ${run.id} ORDER BY file_row`;
  const iso = (value: unknown) => (value ? new Date(value as string).toISOString() : null);
  return {
    eventId: run.event_id, eventName: run.event_name, capacity: run.capacity, windowMinutes: run.window_minutes,
    stage: run.stage, startedAt: iso(run.started_at), closesAt: iso(run.closes_at), replacedBy: run.replaced_by_token,
    guests: guests.map((g) => ({
      id: g.guest_id, name: g.name, email: g.email, vip: g.vip, heldBack: g.held_back,
      testAddress: isTestAddress(g.email),
    })),
  };
}

/** W11. Records the attempt when allowed. Otherwise says how many minutes to wait. */
export async function takeUploadSlot(sql: Sql, address: string): Promise<{ ok: true } | { ok: false; retryMinutes: number }> {
  const visitor = sha256(address); // the raw network address is not stored
  const taken = await sql`
    INSERT INTO upload_log (visitor)
    SELECT ${visitor}
    WHERE (SELECT count(*) FROM upload_log WHERE visitor = ${visitor} AND at > now() - interval '1 hour') < ${UPLOADS_PER_HOUR}
    RETURNING 1`;
  if (taken.length) return { ok: true };
  const [oldest] = await sql`
    SELECT ceil(extract(epoch FROM min(at) + interval '1 hour' - now()) / 60)::int AS minutes
    FROM upload_log WHERE visitor = ${visitor} AND at > now() - interval '1 hour'`;
  return { ok: false, retryMinutes: Math.max(1, oldest.minutes ?? 1) };
}
