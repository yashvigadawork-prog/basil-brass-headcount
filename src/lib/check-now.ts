// One check at a time: send what is waiting, read new mail, read the replies, send what follows (spec 6.3).
import type { Reader } from "./ai.ts";
import type { Sql } from "./db.ts";
import type { Mailbox, Mailer } from "./gmail.ts";
import { readReplies } from "./inbox.ts";
import { withLock } from "./lock.ts";
import { sendQueue } from "./outbox.ts";
import { readPending } from "./read-pending.ts";

const COOLDOWN_SECONDS = 5; // pressing the button repeatedly must not mean repeated Gmail sign-ins

export type Checked =
  | { busy: true }
  | { busy: false; replies: number; mailboxFailed: boolean; waiting: number };

type Options = { lock?: string; readLock?: string; readRuns?: string[] };

export async function checkNow(
  sql: Sql, mailer: Mailer, mailbox: Mailbox, reader: Reader, runId: string,
  { lock = "check", readLock = "read", readRuns }: Options = {},
): Promise<Checked> {
  const done = await withLock(sql, lock, 180, COOLDOWN_SECONDS, async (): Promise<Checked> => {
    await sendQueue(sql, mailer, runId, 30_000);
    let replies = 0;
    let mailboxFailed = false;
    try {
      ({ replies } = await readReplies(sql, mailbox, mailer.address));
    } catch (error) {
      console.error("mailbox check failed", (error as Error).message); // S6
      mailboxFailed = true;
    }
    // One mailbox serves every event, so replies for other runs are read here too.
    const result = await readPending(sql, reader, { runIds: readRuns, lock: readLock });
    for (const id of new Set([runId, ...(result?.runs ?? [])])) await sendQueue(sql, mailer, id, 30_000);
    const [left] = await sql`
      SELECT count(*)::int AS n FROM messages WHERE run_id = ${runId} AND kind = 'reply' AND read_at IS NULL`;
    return { busy: false, replies, mailboxFailed, waiting: left.n };
  });
  return done ?? { busy: true };
}
