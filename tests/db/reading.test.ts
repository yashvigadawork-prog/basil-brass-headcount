// Replies from saved message to queued email, with a pretend AI and a pretend Gmail. Run: npm run test:db.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { neon } from "@neondatabase/serverless";
import { addReply } from "../../src/lib/add-reply.ts";
import { AiUnavailable, type Reader } from "../../src/lib/ai.ts";
import type { Sql } from "../../src/lib/db.ts";
import type { Mailer, Outgoing } from "../../src/lib/gmail.ts";
import { sendQueue } from "../../src/lib/outbox.ts";
import type { Reading } from "../../src/lib/reading.ts";
import { readPending } from "../../src/lib/read-pending.ts";
import { createRun, findRunId, getRun } from "../../src/lib/runs.ts";

const sql: Sql = neon(process.env.DATABASE_URL!);
const tag = `r-${randomBytes(4).toString("hex")}`;
const real = (name: string) => `${name}.${tag}@guests.example`; // reaches the pretend Gmail only

after(async () => {
  await sql`DELETE FROM runs WHERE event_id LIKE ${tag + "%"}`;
  await sql`DELETE FROM locks WHERE name LIKE ${tag + "%"}`;
});

const sent: Outgoing[] = [];
const mailer: Mailer = {
  address: "events@gmail.com", send: async (m) => { sent.push(m); }, wasSent: async () => false, close() {},
};

const reading = (attendance: Reading["attendance"], over: Partial<Reading> = {}): Reading => ({
  auto_reply: false, attendance, opt_out: false, note_for_host: "",
  extra_guests: { status: "not_mentioned", confirmed: 0, unconfirmed: false },
  dietary: { status: "not_mentioned", items: [] }, ...over,
});
// The pretend AI answers by the reply's first word.
const ANSWERS: Record<string, Reading> = {
  yes: reading("yes"), no: reading("no"), maybe: reading("unclear"), thanks: reading("not_mentioned"),
  away: reading("not_mentioned", { auto_reply: true }),
};
const asked: string[] = [];
const reader: Reader = async (reply, lastAsked) => {
  asked.push(lastAsked);
  return ANSWERS[reply.split(" ")[0]];
};

async function newRun(suffix: string, emails: string[]) {
  const run = await createRun(sql, {
    event: { id: `${tag}-${suffix}`, name: "Test dinner", capacity: 3, hostEmail: "host@example.com", reminderGap: 2, window: 8 },
    guests: emails.map((email, i) => ({ row: i + 2, id: `G00${i + 1}`, name: `Guest ${i + 1}`, email, vip: false })),
    print: `${tag}-${suffix}`,
  });
  const id = (await findRunId(sql, run.token))!;
  await sendQueue(sql, mailer, id);
  return { id, token: run.token };
}

async function say(run: { id: string }, guest: string, text: string) {
  assert.equal(await addReply(sql, run.id, guest, text), true);
  const result = await readPending(sql, reader, { runIds: [run.id], lock: `${tag}-lock` });
  await sendQueue(sql, mailer, run.id);
  return result!;
}
const emailsTo = (address: string) => sent.filter((m) => m.to === address).map((m) => m.subject.replace(/^\[[^\]]+\] /, ""));

test("yes: one thank-you, and nothing after thanks", async () => {
  const run = await newRun("a", [real("a1")]);
  await say(run, "G001", "yes please");
  await say(run, "G001", "thanks");
  await say(run, "G001", "yes again");
  assert.deepEqual(emailsTo(real("a1")), ["Invitation: Test dinner. Please reply", "Confirmation pending: please check your details"]);
  const [guest] = (await getRun(sql, run.token))!.guests;
  assert.deepEqual([guest.answer, guest.received.length], ["yes", 3]);
  assert.equal(guest.received[1].outcome, "Nothing new. Nothing changed.");
});

test("no: one goodbye, then silence even when the answer changes", async () => {
  const run = await newRun("b", [real("b1")]);
  await say(run, "G001", "no sorry");
  await say(run, "G001", "yes after all");
  assert.deepEqual(emailsTo(real("b1")), ["Invitation: Test dinner. Please reply", "We have noted your reply"]);
  assert.equal((await getRun(sql, run.token))!.guests[0].answer, "yes"); // U: counted, not emailed
});

test("maybe then maybe: one question, and the AI is told what was asked", async () => {
  const run = await newRun("c", [real("c1")]);
  asked.length = 0;
  await say(run, "G001", "maybe");
  await say(run, "G001", "maybe still");
  assert.deepEqual(emailsTo(real("c1")), ["Invitation: Test dinner. Please reply", "Action needed: are you coming?"]);
  assert.match(asked[0], /We invited them/);
  assert.match(asked[1], /answer Yes or No/);
});

test("an automatic message is not an answer; a test address is only recorded", async () => {
  const run = await newRun("d", ["d1@example.com"]);
  await say(run, "G001", "away until Monday");
  const [away] = (await getRun(sql, run.token))!.guests;
  assert.deepEqual([away.answer, away.received[0].kind], [null, "auto"]);
  const before = sent.length;
  await say(run, "G001", "yes");
  assert.equal(sent.length, before);
  assert.equal((await getRun(sql, run.token))!.guests[0].sent.at(-1)!.status, "recorded");
});

test("two readers at once handle each reply once", async () => {
  const run = await newRun("e", [real("e1")]);
  await addReply(sql, run.id, "G001", "yes");
  const results = await Promise.all([1, 2].map(() => readPending(sql, reader, { runIds: [run.id], lock: `${tag}-two` })));
  assert.deepEqual(results.map((r) => r?.read ?? "busy").sort(), [1, "busy"]);
});

test("if the AI cannot answer, the reply waits and is read later (S7)", async () => {
  const run = await newRun("f", [real("f1")]);
  await addReply(sql, run.id, "G001", "yes");
  const down: Reader = async () => { throw new AiUnavailable("pretend"); };
  const failed = await readPending(sql, down, { runIds: [run.id], lock: `${tag}-down` });
  assert.deepEqual([failed?.read, failed?.aiFailed], [0, true]);
  assert.equal((await getRun(sql, run.token))!.guests[0].received[0].pending, true);
  await readPending(sql, reader, { runIds: [run.id], lock: `${tag}-down` });
  assert.equal((await getRun(sql, run.token))!.guests[0].answer, "yes");
});

test("a reply after the reply time is kept but not counted, and cannot be added (M9, W9)", async () => {
  const run = await newRun("g", [real("g1")]);
  await addReply(sql, run.id, "G001", "yes");
  await sql`UPDATE runs SET closes_at = now() - interval '1 minute' WHERE id = ${run.id}`;
  await sql`UPDATE messages SET received_at = now() WHERE run_id = ${run.id}`; // it arrived after close
  await readPending(sql, reader, { runIds: [run.id], lock: `${tag}-late` });
  assert.equal((await getRun(sql, run.token))!.guests[0].received[0].pending, true); // waits for the results
  await sql`UPDATE runs SET stage = 'done', closed_at = now() WHERE id = ${run.id}`;
  await sql`UPDATE guests SET result = 'NO_REPLY' WHERE run_id = ${run.id}`;
  await readPending(sql, reader, { runIds: [run.id], lock: `${tag}-late` });
  await sendQueue(sql, mailer, run.id);
  assert.equal(emailsTo(real("g1")).at(-1), "Replies have closed");
  const view = (await getRun(sql, run.token))!;
  assert.equal(view.guests[0].answer, null);
  assert.match(view.guests[0].received[0].outcome!, /Not counted/);
  assert.equal(view.canAddReply, false);
  assert.equal(await addReply(sql, run.id, "G001", "yes"), false);
});

test("a lone thumbs-down is asked about, never treated as a no (M24)", async () => {
  const run = await newRun("emoji", [real("emoji1")]);
  asked.length = 0;
  await say(run, "G001", "👎");
  assert.equal(asked.length, 0); // the AI is not consulted
  assert.deepEqual(emailsTo(real("emoji1")), ["Invitation: Test dinner. Please reply", "Action needed: are you coming?"]);
  assert.equal((await getRun(sql, run.token))!.guests[0].answer, "unclear");
});

test("an emoji after a yes keeps the yes, sends nothing and asks the host to check", async () => {
  const run = await newRun("keep", [real("keep1")]);
  await say(run, "G001", "yes please");
  await say(run, "G001", "❤️");
  const [guest] = (await getRun(sql, run.token))!.guests;
  assert.equal(guest.answer, "yes");
  assert.match(guest.received[1].outcome!, /\nCheck: This reply could not be read/);
  assert.deepEqual(emailsTo(real("keep1")), ["Invitation: Test dinner. Please reply", "Confirmation pending: please check your details"]);
});

test("a rush of replies is read together, in order for each guest, and one stuck reply holds up nobody", async () => {
  const run = await newRun("rush", Array.from({ length: 8 }, (_, i) => real(`rush${i}`)));
  for (let i = 1; i <= 8; i++) await addReply(sql, run.id, `G00${i}`, i === 2 ? "stuck" : "maybe");
  await addReply(sql, run.id, "G001", "yes");
  const flaky: Reader = async (text, lastAsked) => {
    if (text === "stuck") throw new AiUnavailable("pretend");
    return reader(text, lastAsked);
  };
  const result = await readPending(sql, flaky, { runIds: [run.id], lock: `${tag}-rush` });
  assert.deepEqual([result?.read, result?.aiFailed], [8, true]);
  const guests = (await getRun(sql, run.token))!.guests;
  assert.deepEqual(guests.map((g) => g.answer), ["yes", null, "unclear", "unclear", "unclear", "unclear", "unclear", "unclear"]);
  assert.equal(guests[1].received[0].pending, true);
});

test("a guest never gets more than 7 emails in one event, whatever goes wrong", async () => {
  const run = await newRun("six", [real("six1")]); // 1 invitation sent
  for (let i = 0; i < 9; i++) {
    await sql`
      INSERT INTO outbox (run_id, file_row, kind, dedupe, to_address, message_id)
      VALUES (${run.id}, 2, 'E11', ${`${tag}-six-${i}`}, ${real("six1")}, ${`<${tag}-six-${i}@x>`})`;
  }
  await sendQueue(sql, mailer, run.id);
  await sendQueue(sql, mailer, run.id);
  assert.equal(emailsTo(real("six1")).length, 7);
});
