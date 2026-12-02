// Reads saved replies with the AI, updates the guest and queues the email that follows.
import { randomUUID } from "node:crypto";
import { AiUnavailable, type Reader } from "./ai.ts";
import { isNonAnswer, UNREADABLE, type Reading } from "./reading.ts";
import type { Sql } from "./db.ts";
import { changesSomething, checks, decide, describe, keepAllergies, tellClosed, type GuestState } from "./decide.ts";
import { withLock } from "./lock.ts";

const GOING = ["sent", "recorded", "sending", "failed"]; // an email that is no longer merely waiting
const AT_ONCE = 5; // guests read side by side, so a rush before closing does not queue up
/** M24: "👍" or "👎" alone is too little to act on, and a wrong "no" would end all contact. So it is asked about. */
export const hasWords = (body: string) => /[\p{L}\p{N}]/u.test(body);

// So that a later message adds to the food list instead of replacing it.
const KEEP_FOOD = `In dietary, list every requirement the sender and the people they bring now have, keeping each recorded one unless the reply changes or cancels it. "Nothing for her" or "no restrictions for him" is about that one person: keep what is recorded for the others, with status "stated". Use status "none" only when none of them has any requirement. If the reply says nothing about food preferences or allergies, or only thanks us or says it has seen our email, set dietary to not_mentioned.`;

/**
 * What the AI is told we last asked. Whenever food needs are already recorded it gets them too (no names),
 * so "I'm also vegetarian" does not erase an allergy, and "my wife is Jain" adds to the list.
 */
export function lastAsked(
  emails: { kind: string }[], { largePending, extras, dietary }: Pick<GuestState, "largePending" | "extras" | "dietary">,
) {
  const food = dietary
    .map((d) => `${d.label} for ${d.people}${d.forUnconfirmed ? " (a guest not yet confirmed)" : ""}`).join(", ");
  if (emails.some((e) => e.kind === "E11")) {
    return `We told them their seat is not confirmed and asked them to confirm their details: extra guests, and the food preference and allergies of everyone in their group, including themselves.
Already recorded: ${extras} extra ${extras === 1 ? "guest" : "guests"}. Food needs: ${food || "none recorded"}.
A reply about food does not change who is coming: unless it says that attendance or the number of people changes, set attendance and extra_guests to not_mentioned. If it gives a new number, extra_guests still counts only people besides the sender: "3 of us" is 2. ${KEEP_FOOD}`;
  }
  let asked = emails.some((e) => e.kind === "E4b")
    ? "We asked how many people they are bringing in total, besides themselves, with each person's food preference and any food allergies."
    : emails.some((e) => e.kind === "E4a")
      ? "We asked them to answer Yes or No, how many people they are bringing, each person's food preference and any food allergies (or None)."
      : "We invited them and asked four questions: 1. are you coming, 2. are you bringing anyone (how many people), 3. each person's food preference (Vegetarian, Non-vegetarian, Vegan, Jain, Eggetarian or something else), 4. any food allergies, or write None.";
  if (largePending !== null) asked += `\nThey had said ${largePending} extra guests. We asked them to confirm that number.`;
  return food ? `${asked}\nFood needs already recorded: ${food}. ${KEEP_FOOD}` : asked;
}

/**
 * The first thank-you is E11. A later reply that tells us something is confirmed once too (E14);
 * "see you there" changes nothing, so it is not. `waiting` keeps an E14 that has not gone yet.
 */
export function thankYou(
  gone: { kind: string }[], waiting: boolean, before: GuestState, after: GuestState, reading: Reading,
) {
  if (!gone.some((e) => e.kind === "E11")) return "E11" as const;
  const news = reading.dietary.status !== "not_mentioned" || describe(before) !== describe(after);
  return waiting || news ? "E14" as const : null;
}

/** M9: keeps a late reply without counting it. True when a "replies have closed" email was queued. */
type LateRow = {
  message_id: string; run_id: string; file_row: number; stage: string; closes_at: string | null; received_at: string;
  result: string | null; answer: GuestState["answer"]; opted_out: boolean; held_back: boolean; bounced: boolean; email: string;
  extra_confirmed: number;
};

async function finishLate(sql: Sql, m: LateRow, reading: Reading | null) {
  const inTime = m.closes_at !== null && new Date(m.received_at) <= new Date(m.closes_at);
  let outcome = m.stage === "stopped" ? "The event was stopped. Not counted."
    : inTime ? "Read after the report was made. Not counted." : "Arrived after the list closed. Not counted.";
  // A late cancellation or allergy from someone with a seat or a place in the queue must not be buried.
  if (m.stage === "done" && (m.result === "ATTENDING" || m.result === "WAITLISTED") &&
    changesSomething(reading, m.extra_confirmed)) {
    outcome += "\nCheck: This came after the report and may change who is coming, how many, or their food. The report has not changed.";
  }
  if (!reading) {
    await sql`UPDATE messages SET read_at = now(), outcome = ${outcome} WHERE message_id = ${m.message_id}`;
    return false;
  }
  const emails = await sql`SELECT kind FROM outbox WHERE run_id = ${m.run_id} AND file_row = ${m.file_row}`;
  const tell = tellClosed({
    result: m.result, answer: m.answer, optedOut: m.opted_out,
    mayEmail: !m.held_back && !m.bounced && !emails.some((e) => e.kind === "E12" || e.kind === "E13"),
  }, reading);
  if (tell) outcome += " Told that replies have closed.";
  const key = `${m.run_id}:${m.file_row}:E13`;
  const [row] = await sql.transaction([
    sql`
      INSERT INTO outbox (run_id, file_row, kind, dedupe, to_address, message_id)
      SELECT ${m.run_id}, ${m.file_row}, 'E13', ${key}, ${m.email}, ${`<${randomUUID()}@basil-brass.mail>`}
      WHERE ${tell}::boolean
      ON CONFLICT (dedupe) DO NOTHING RETURNING 1`,
    sql`UPDATE messages SET ai = ${JSON.stringify(reading)}::jsonb, read_at = now(), outcome = ${outcome}
      WHERE message_id = ${m.message_id}`,
    // A late "no" or "stop" is still honoured if this list is ever corrected and uploaded again (3.7).
    sql`
      UPDATE guests SET answer = CASE WHEN ${reading.attendance === "no"}::boolean THEN 'no' ELSE answer END,
        opted_out = opted_out OR ${reading.opt_out}::boolean
      WHERE run_id = ${m.run_id} AND file_row = ${m.file_row}`,
  ]);
  return row.length > 0;
}

export type ReadResult = { read: number; runs: string[]; aiFailed: boolean };

/** null when another worker is already reading. `runIds` narrows the work, for one run or for tests. */
export function readPending(
  sql: Sql, reader: Reader, { runIds, lock = "read", budgetMs = 40_000 }: {
    runIds?: string[]; lock?: string; budgetMs?: number;
  } = {},
): Promise<ReadResult | null> {
  return withLock(sql, lock, 120, 0, async () => {
    const deadline = Date.now() + budgetMs;
    const touched = new Set<string>();
    const stuck: string[] = []; // guests whose reply the AI could not read this time
    let read = 0;
    let aiFailed = false;
    while (Date.now() < deadline) {
      const only = runIds ?? null;
      // The oldest unread reply of each guest, so one guest's replies still apply in the order they came.
      const batch = await sql`
        SELECT * FROM (
          SELECT DISTINCT ON (m.run_id, m.file_row)
            m.message_id, m.run_id, m.file_row, m.body, m.received_at,
            r.stage, r.closes_at, now() >= r.closes_at AS closed,
            g.answer, g.opted_out, g.extra_confirmed, g.extra_unconfirmed, g.large_pending, g.dietary,
            g.first_yes_at, g.host_note, g.held_back, g.email, g.bounced, g.result
          FROM messages m
          JOIN runs r ON r.id = m.run_id
          JOIN guests g ON g.run_id = m.run_id AND g.file_row = m.file_row
          WHERE m.kind = 'reply' AND m.read_at IS NULL
            AND (${only}::bigint[] IS NULL OR m.run_id = ANY(${only}::bigint[]))
            -- A late reply waits until the results are out, which decide how it is answered.
            AND NOT (r.stage IN ('sending', 'collecting', 'closing') AND coalesce(m.received_at > r.closes_at, false))
            AND NOT (m.run_id::text || ':' || m.file_row::text = ANY(${stuck}::text[]))
          ORDER BY m.run_id, m.file_row, m.received_at, m.message_id
        ) AS oldest ORDER BY received_at, message_id LIMIT ${AT_ONCE}`;
      if (batch.length === 0) break;

      // Ask the AI about all of them at once, then apply the answers one by one.
      const asked = await Promise.all(batch.map(async (m) => {
        // M9: after close, or once stopped, a reply is kept but not counted.
        const afterClose = m.closes_at !== null && new Date(m.received_at) > new Date(m.closes_at);
        if (!["sending", "collecting", "closing"].includes(m.stage) || afterClose) {
          // After a normal close, the AI is asked what a late reply says, because a late "no" gets no email.
          if (m.stage !== "done" || !afterClose || !hasWords(m.body ?? "")) return { m, late: true as const, reading: null };
          try {
            return { m, late: true as const, reading: await reader(m.body, "Replies have closed.") };
          } catch (error) {
            if (!(error instanceof AiUnavailable)) throw error;
            console.error("AI unavailable", error.message);
            return { m, late: "unread" as const };
          }
        }
        const emails = await sql`
          SELECT kind, status FROM outbox WHERE run_id = ${m.run_id} AND file_row = ${m.file_row}`;
        const gone = emails.filter((e) => GOING.includes(e.status as string)) as { kind: string }[];
        const waiting = emails.some((e) => e.kind === "E14");
        const before: GuestState = {
          answer: m.answer, optedOut: m.opted_out, extras: m.extra_confirmed, unconfirmed: m.extra_unconfirmed,
          largePending: m.large_pending, dietary: m.dietary, hostNote: m.host_note ?? "",
          firstYesAt: m.first_yes_at ? new Date(m.first_yes_at).toISOString() : null,
        };
        try {
          const reading = hasWords(m.body ?? "") ? await reader(m.body, lastAsked(gone, before)) : UNREADABLE;
          return { m, late: false as const, gone, waiting, before, reading };
        } catch (error) {
          if (!(error instanceof AiUnavailable)) throw error;
          console.error("AI unavailable", error.message);
          return { m, late: false as const, gone, waiting, before, reading: null };
        }
      }));

      for (const item of asked) {
        const { m } = item;
        if (item.late === "unread") { // tried again at the next check
          aiFailed = true;
          stuck.push(`${m.run_id}:${m.file_row}`);
          continue;
        }
        if (item.late) {
          if (await finishLate(sql, m as LateRow, item.reading)) touched.add(m.run_id);
          read++;
          continue;
        }
        const { gone, waiting, before } = item;
        if (!item.reading) {
          aiFailed = true;
          stuck.push(`${m.run_id}:${m.file_row}`);
          continue;
        }
        const raw = JSON.stringify(item.reading); // what the AI said, before any rule of ours
        // UNREADABLE is passed on untouched: decide() recognises it.
        const reading = item.reading === UNREADABLE ? item.reading : keepAllergies(item.reading, before, m.body ?? "");
        if (isNonAnswer(reading)) { // M6: not an answer, so reminders continue
          await sql`
            UPDATE messages SET kind = 'auto', ai = ${raw}::jsonb, read_at = now(),
              outcome = 'Automatic message that does not answer. Not counted.'
            WHERE message_id = ${m.message_id}`;
          read++;
          continue;
        }

        const next = decide(before, reading, new Date(m.received_at).toISOString(),
          gone.some((e) => e.kind.startsWith("E4")));
        const s = next.state;
        // After the goodbye nothing more goes (S, U), and nobody held back is ever emailed. After the
        // reply time, seats are being decided, so only a goodbye still goes.
        const silent = m.held_back || gone.some((e) => e.kind === "E12");
        const kind = silent || !next.informative ? null
          : next.goodbye ? "E12" : m.closed ? null
            : next.ask ?? (next.thank ? thankYou(gone, waiting, before, s, reading) : null);
        const key = kind && `${m.run_id}:${m.file_row}:${kind.startsWith("E4") ? "E4" : kind}`;

        const outcome = [next.informative ? describe(s) : "Nothing new. Nothing changed.",
          ...checks(before, s, reading).map((c) => `Check: ${c}`)].join("\n");

        // One transaction: the guest, the reply and the waiting emails change together or not at all.
        await sql.transaction([
          sql`
            UPDATE guests SET answer = ${s.answer}, opted_out = ${s.optedOut}, extra_confirmed = ${s.extras},
              extra_unconfirmed = ${s.unconfirmed}, large_pending = ${s.largePending},
              dietary = ${JSON.stringify(s.dietary)}::jsonb, first_yes_at = ${s.firstYesAt}, host_note = ${s.hostNote}
            WHERE run_id = ${m.run_id} AND file_row = ${m.file_row}`,
          sql`
            UPDATE messages SET ai = ${raw}::jsonb, read_at = now(),
              outcome = ${outcome}
            WHERE message_id = ${m.message_id}`,
          // A newer answer replaces any email still waiting, so nothing out of date is sent.
          sql`
            DELETE FROM outbox WHERE ${next.informative}::boolean AND run_id = ${m.run_id} AND file_row = ${m.file_row}
              AND status = 'queued' AND (kind IN ('E2', 'E3', 'E4a', 'E4b', 'E11', 'E12', 'E14') OR ${next.goodbye}::boolean)`,
          sql`
            INSERT INTO outbox (run_id, file_row, kind, dedupe, to_address, message_id)
            SELECT ${m.run_id}, ${m.file_row}, ${kind}::text, ${key}::text, ${m.email}, ${`<${randomUUID()}@basil-brass.mail>`}
            WHERE ${kind}::text IS NOT NULL
            ON CONFLICT (dedupe) DO NOTHING`,
        ]);
        if (kind) touched.add(m.run_id);
        read++;
      }
      // Nothing in this round could be read: the AI is down, so stop and try at the next check (S7).
      if (asked.every((a) => a.late === "unread" || (!a.late && !a.reading))) break;
    }
    return { read, runs: [...touched], aiFailed };
  });
}
