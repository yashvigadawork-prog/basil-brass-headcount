// E8: tells the host why a file could not be used. Once per file (build spec 3.1).
import { randomUUID } from "node:crypto";
import type { Issue } from "./check-file.ts";
import type { Sql } from "./db.ts";
import { fileErrors } from "./emails.ts";
import type { Mailer } from "./gmail.ts";
import { DAILY_CAP, deliver, sentToday } from "./outbox.ts";
import { takeUploadSlot } from "./runs.ts";

export type Emailed = { to: string; status: "sent" | "recorded" | "not-sent"; subject: string; body: string };

export async function emailFileErrors(
  sql: Sql,
  mailer: Mailer,
  { print, host, errors, visitor }: { print: string; host: { eventId: string; email: string }; errors: Issue[]; visitor: string },
): Promise<Emailed | null> {
  const dedupe = `file:${print}`;
  const [existing] = await sql`SELECT 1 FROM outbox WHERE dedupe = ${dedupe}`;
  if (!existing) {
    // This page is public, so a new file-error email counts against the upload limit.
    if (!(await takeUploadSlot(sql, visitor)).ok || await sentToday(sql) >= DAILY_CAP) return null;
    await sql`
      INSERT INTO outbox (kind, dedupe, to_address, message_id)
      VALUES ('E8', ${dedupe}, ${host.email}, ${`<${randomUUID()}@basil-brass.mail>`})
      ON CONFLICT (dedupe) DO NOTHING`;
  }
  const [row] = await sql`
    UPDATE outbox SET status = 'sending', claimed_at = now(), attempts = attempts + 1
    WHERE dedupe = ${dedupe} AND status = 'queued'
    RETURNING id, to_address, message_id, attempts`;
  if (row) await deliver(sql, mailer, row as Parameters<typeof deliver>[2], fileErrors(host.eventId, errors));
  const [saved] = await sql`SELECT to_address, status, subject, body FROM outbox WHERE dedupe = ${dedupe}`;
  return {
    to: saved.to_address,
    status: saved.status === "sent" || saved.status === "recorded" ? saved.status : "not-sent",
    subject: saved.subject ?? "",
    body: saved.body ?? "",
  };
}
