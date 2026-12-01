// One check, in order: read new mail, read the replies, remind or close each event, send (spec 6.3).
import type { Reader } from "./ai.ts";
import { activeRuns, closeIfDue, queueReminders } from "./close.ts";
import type { Sql } from "./db.ts";
import type { Mailbox, Mailer } from "./gmail.ts";
import { readReplies } from "./inbox.ts";
import { withLock } from "./lock.ts";
import { sendQueue } from "./outbox.ts";
import { readPending } from "./read-pending.ts";

// However many pages are open, and however often the button is pressed, Gmail is signed in to this rarely.
const COOLDOWN_SECONDS = 15;

export type Checked =
  | { busy: true }
  | { busy: false; replies: number; mailboxFailed: boolean; waiting: number };

type Options = {
  /** The event on screen, to report how many of its replies are still unread. */
  runId?: string;
  now?: Date;
  lock?: string;
  readLock?: string;
  /** Narrows the work, for tests. One check normally serves every event. */
  onlyRuns?: string[];
  budgetMs?: number;
};

export async function checkNow(
  sql: Sql, mailer: Mailer, mailbox: Mailbox, reader: Reader,
  { runId, now, lock = "check", readLock = "read", onlyRuns, budgetMs = 50_000 }: Options = {},
): Promise<Checked> {
  const done = await withLock(sql, lock, 180, COOLDOWN_SECONDS, async (): Promise<Checked> => {
    // Taken before the mailbox is read, so a list only closes after mail from past its closing time was looked for.
    const startedAt = now ?? new Date();
    const deadline = Date.now() + budgetMs; // T8: what is left over goes in the next check
    const runs = await activeRuns(sql, onlyRuns);
    let replies = 0;
    let mailboxFailed = false;
    if (runs.length > 0) {
      try {
        ({ replies } = await readReplies(sql, mailbox, mailer.address));
      } catch (error) {
        console.error("mailbox check failed", (error as Error).message); // S6
        mailboxFailed = true;
      }
      await readPending(sql, reader, { runIds: onlyRuns, lock: readLock, budgetMs: budgetMs / 2 });
    }
    for (const id of runs) {
      const state = await closeIfDue(sql, id, { now: startedAt, mailboxFailed });
      // With the mailbox unread, a guest who has said no might still be reminded. So wait.
      if (state === "open" && !mailboxFailed) await queueReminders(sql, id, startedAt);
    }
    for (const id of runs) await sendQueue(sql, mailer, id, Math.max(5_000, deadline - Date.now()));
    const [left] = await sql`
      SELECT count(*)::int AS n FROM messages WHERE run_id = ${runId ?? null} AND kind = 'reply' AND read_at IS NULL`;
    return { busy: false, replies, mailboxFailed, waiting: left.n };
  });
  return done ?? { busy: true };
}
