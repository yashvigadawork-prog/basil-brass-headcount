// Reads new mail, works out whose it is and saves it. Reading what a reply says comes in step 5.
import type { Sql } from "./db.ts";
import type { Mailbox } from "./gmail.ts";
import { HOST_KINDS } from "./outbox.ts";
import { isDaemon, kindOf, matcher, newText, type Invited, type MailHead } from "./mail-text.ts";

export async function readReplies(sql: Sql, mailbox: Mailbox, sendingAddress: string) {
  // Only an event that really emailed someone can have replies, so Gmail is not signed in to otherwise.
  const live = await sql`
    SELECT r.id, r.event_id, r.host_email, r.created_at FROM runs r
    WHERE r.stage IN ('sending', 'collecting', 'closing') AND EXISTS (
      SELECT 1 FROM outbox o WHERE o.run_id = r.id AND o.kind = 'E1' AND o.status IN ('sent', 'sending'))
    ORDER BY r.created_at`;
  if (live.length === 0) return { replies: 0 };

  // Runs of the last 8 days: the longest window is 7.
  const rows = await sql`
    SELECT g.run_id, g.file_row, g.email, g.reply_token, r.event_id, r.replaced_by, o.sent_at AS invited_at
    FROM guests g
    JOIN runs r ON r.id = g.run_id
    LEFT JOIN outbox o ON o.run_id = g.run_id AND o.file_row = g.file_row AND o.kind = 'E1' AND o.status = 'sent'
    WHERE r.created_at > now() - interval '8 days'`;
  const guests: Invited[] = rows.map((r) => ({
    runId: r.run_id, fileRow: r.file_row, email: r.email, replyToken: r.reply_token, eventId: r.event_id,
    replacedBy: r.replaced_by, invitedAt: r.invited_at ? new Date(r.invited_at) : null,
  }));
  const sent = await sql`
    SELECT message_id, run_id, file_row, kind FROM outbox WHERE created_at > now() - interval '8 days'`;
  const ownIds = new Set(sent.map((s) => s.message_id as string));
  const ours = new Map(sent.filter((s) => s.file_row > 0 && !HOST_KINDS.includes(s.kind)) // M1: the host writing back
    .map((s) => [s.message_id as string, `${s.run_id}:${s.file_row}`]));
  const seen = new Set((await sql`
    SELECT message_id FROM messages WHERE created_at > now() - interval '10 days'`).map((m) => m.message_id as string));

  const hostMail = new Set(sent.filter((s) => HOST_KINDS.includes(s.kind)).map((s) => s.message_id as string));
  const match = matcher(guests, ours, sendingAddress, hostMail);
  const self = sendingAddress.toLowerCase();
  const strangers: { head: MailHead; runId: string }[] = [];
  const mail = await mailbox.fetchNew(new Date(live[0].created_at), (head) => {
    const from = head.from.toLowerCase();
    if (seen.has(head.messageId) || ownIds.has(head.messageId) || from === self) return false; // M2, M4
    if (isDaemon(from) || match(head) !== null) return true;
    // M1: never opened. But if it names a running event, the host should know it was not counted.
    const about = live.findLast((r) => head.subject.toLowerCase().includes(`[${r.event_id.toLowerCase()}]`));
    if (about && head.receivedAt >= new Date(about.created_at) && from !== about.host_email.toLowerCase()) {
      strangers.push({ head, runId: about.id });
    }
    return false;
  });
  for (const { head, runId } of strangers) {
    await sql`
      INSERT INTO messages (message_id, run_id, kind, from_address, subject, received_at)
      VALUES (${head.messageId}, ${runId}, 'unmatched', ${head.from}, ${head.subject.slice(0, 300)},
        ${head.receivedAt.toISOString()})
      ON CONFLICT DO NOTHING`;
  }

  let replies = 0;
  for (const message of mail) {
    const found = match(message);
    if (!found) { // a bounce notice about someone else: remember the ID only
      await sql`INSERT INTO messages (message_id, kind) VALUES (${message.messageId}, 'unmatched') ON CONFLICT DO NOTHING`;
      continue;
    }
    const kind = kindOf(message);
    const { runId, fileRow } = found.guest;
    const [added] = await sql`
      WITH added AS (
        INSERT INTO messages (message_id, run_id, file_row, kind, from_address, subject, body, note, received_at)
        VALUES (${message.messageId}, ${runId}, ${fileRow}, ${kind}, ${message.from}, ${message.subject.slice(0, 300)},
          ${newText(message.text)}, ${found.note}, ${message.receivedAt.toISOString()})
        ON CONFLICT DO NOTHING
        RETURNING 1
      ), marked AS (
        UPDATE guests SET bounced = true
        WHERE ${kind}::text = 'bounce' AND run_id = ${runId} AND file_row = ${fileRow} AND EXISTS (SELECT 1 FROM added)
      )
      SELECT count(*)::int AS n FROM added`;
    if (kind === "reply") replies += added.n;
  }
  return { replies };
}
