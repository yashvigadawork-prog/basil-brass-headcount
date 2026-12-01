// W8, W9: a reply typed in by the host, for testing or when a guest phones. Same path as an email reply.
import { randomUUID } from "node:crypto";
import type { Sql } from "./db.ts";
import { MAX_REPLY } from "./mail-text.ts";

export const ADDED_REPLIES_PER_HOUR = 120;

/** false when the guest is unknown, or the list has closed or stopped. */
export async function addReply(sql: Sql, runId: string, guestId: string, text: string) {
  const added = await sql`
    INSERT INTO messages (message_id, run_id, file_row, kind, body, received_at, added_by_host)
    SELECT ${`added-${randomUUID()}`}, g.run_id, g.file_row, 'reply', ${text.trim().slice(0, MAX_REPLY)}, now(), true
    FROM guests g JOIN runs r ON r.id = g.run_id
    WHERE g.run_id = ${runId} AND g.guest_id = ${guestId}
      AND r.stage IN ('sending', 'collecting') AND (r.closes_at IS NULL OR now() < r.closes_at)
    RETURNING 1`;
  return added.length > 0;
}
