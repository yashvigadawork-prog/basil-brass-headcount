// Build spec 7, acceptance runs T-03 to T-15 and T-17 to T-21, from reply to final report.
// Real AI and real database. The clock is simulated and Gmail is pretend, so nothing is really sent.
// Run: npm run test:accept. It uses the AI key in .env and removes the rows it creates.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { neon } from "@neondatabase/serverless";
import { addReply } from "../../src/lib/add-reply.ts";
import { aiKey, geminiReader } from "../../src/lib/ai.ts";
import { checkNow } from "../../src/lib/check-now.ts";
import type { Sql } from "../../src/lib/db.ts";
import type { Mailbox, Mailer, Outgoing } from "../../src/lib/gmail.ts";
import type { Incoming } from "../../src/lib/mail-text.ts";
import { sendQueue } from "../../src/lib/outbox.ts";
import { createRun, findRunId, getRun, type Mode } from "../../src/lib/runs.ts";

const sql: Sql = neon(process.env.DATABASE_URL!);
const reader = geminiReader(aiKey()!);
const tag = `a-${randomBytes(4).toString("hex")}`;
const US = "events@gmail.com";
const real = (name: string) => `${name}.${tag}@guests.example`; // reaches the pretend Gmail only

after(async () => {
  await sql`UPDATE runs SET replaced_by = NULL WHERE event_id LIKE ${tag + "%"}`;
  await sql`DELETE FROM runs WHERE event_id LIKE ${tag + "%"}`;
  await sql`DELETE FROM messages WHERE message_id LIKE ${"%" + tag + "%"}`;
  await sql`DELETE FROM locks WHERE name LIKE ${tag + "%"}`;
});

type Options = { guests?: number; vips?: number[]; capacity?: number; print?: string; event?: string; mode?: Mode };
let locks = 0;

async function start(name: string, { guests = 1, vips = [], capacity = 10, print, event, mode = "new" }: Options = {}) {
  const sent: Outgoing[] = [];
  const mailer: Mailer = { address: US, send: async (m) => { sent.push(m); }, wasSent: async () => false, close() {} };
  const people = Array.from({ length: guests }, (_, i) =>
    ({ row: i + 2, id: `G00${i + 1}`, name: `Guest ${i + 1}`, email: real(`${event ?? name}-g${i + 1}`), vip: vips.includes(i + 1) }));
  const input = {
    event: { id: `${tag}-${event ?? name}`, name: "Test dinner", capacity, hostEmail: real(`${name}-host`), reminderGap: 2, window: 8 },
    guests: people, print: print ?? `${tag}-${name}`, mode,
  };
  const created = await createRun(sql, input);
  const id = (await findRunId(sql, created.token))!;
  await sendQueue(sql, mailer, id);
  const view = () => getRun(sql, created.token).then((v) => v!);
  const startedAt = new Date((await view()).startedAt!).getTime();

  /** One check, as if this many minutes had passed since the first invitation, with this mail waiting. */
  const tick = async (minutes: number, mail: Incoming[] = []) => {
    const box: Mailbox = { fetchNew: async (_since, wanted) => mail.filter(wanted) };
    const n = ++locks;
    return checkNow(sql, mailer, box, reader, {
      now: new Date(startedAt + minutes * 60_000), lock: `${tag}-${n}`, readLock: `${tag}-read-${n}`, onlyRuns: [id],
    });
  };
  const say = async (n: number, text: string) => {
    assert.equal(await addReply(sql, id, `G00${n}`, text), true);
    await tick(0.5);
  };
  /** Subjects sent to guest n, without the event ID. */
  const to = (n: number) => sent.filter((m) => m.to === people[n - 1].email)
    .map((m) => m.subject.replace(/^\[[^\]]+\] /, "").replace(": Test dinner", ""));
  const close = async () => { await tick(9); return view(); };
  const lines = async () => (await close()).report!.text.split("\n\n")[0].split("\n");
  return { id, token: created.token, input, existing: created.existing, sent, people, view, tick, say, to, close, lines };
}

const reply = (id: string, from: string, over: Partial<Incoming> = {}): Incoming => ({
  messageId: `<${id}-${tag}@acme>`, from, recipients: [US], subject: "Re: your invitation", refs: [],
  receivedAt: new Date(Date.now() + 2_000), contentType: "text/plain", text: "Yes", failedRecipients: [],
  delayed: false, calendar: false, ...over,
});

const CLARIFY = "Action needed: are you coming?";
const HOW_MANY = "Action needed: how many guests?";
const THANKS = "Confirmation pending: please check your details";
const GOODBYE = "We have noted your reply";
const INVITE = "Invitation. Please reply";
const CONFIRMED = "Seat confirmed";
const WAITLIST = "You are on the waitlist";
const EXTRA = "Your extra guest is not confirmed";

test("T-03: capacity 3: VIP with one extra is seated, the party of 2 waits, the single sits", async () => {
  const run = await start("t03", { guests: 3, vips: [1], capacity: 3 });
  await run.say(2, "Yes, I'm coming with my husband");
  await run.say(3, "Yes, just me");
  await run.say(1, "Yes, bringing one guest");
  assert.deepEqual(await run.lines(), ["G001 | ATTENDING | 2", "G002 | WAITLISTED | 0", "G003 | ATTENDING | 1"]);
  assert.equal(run.to(2).at(-1), WAITLIST);
});

test("T-04: maybe, then maybe: one question only, then DECLINED", async () => {
  const run = await start("t04");
  await run.say(1, "Maybe, let me check");
  await run.say(1, "Still not sure, sorry");
  assert.deepEqual(await run.lines(), ["G001 | DECLINED | 0"]);
  assert.deepEqual(run.to(1), [INVITE, CLARIFY]);
});

test("T-05: maybe, then yes: ATTENDING", async () => {
  const run = await start("t05");
  await run.say(1, "Maybe, let me check");
  await run.say(1, "Yes, I can make it. Just me.");
  assert.deepEqual(await run.lines(), ["G001 | ATTENDING | 1"]);
  assert.deepEqual(run.to(1), [INVITE, CLARIFY, THANKS, CONFIRMED]);
});

test("T-06: stop emailing me: one last email, then nothing", async () => {
  const run = await start("t06");
  await run.say(1, "Stop emailing me");
  await run.tick(3);
  await run.tick(5);
  await run.say(1, "Hello again");
  assert.deepEqual(await run.lines(), ["G001 | DECLINED | 0"]);
  assert.deepEqual(run.to(1), [INVITE, GOODBYE]);
});

test("T-07: an out-of-office reply does not stop the reminders", async () => {
  const run = await start("t07", { guests: 2 });
  const away = "I am out of the office until Monday with limited access to email.";
  await run.tick(0.5, [
    reply("ooo-subject", run.people[0].email, { subject: "Automatic reply: your invitation", text: away }),
    reply("ooo-text", run.people[1].email, { text: away }),
  ]);
  await run.tick(2.5);
  assert.equal(run.to(1).length, 2, "reminder to guest 1");
  assert.equal(run.to(2).length, 2, "reminder to guest 2");
  assert.deepEqual(await run.lines(), ["G001 | NO_REPLY | 0", "G002 | NO_REPLY | 0"]);
});

test("T-08: a reply after close is not counted", async () => {
  const run = await start("t08", { guests: 2 });
  await run.tick(9);
  const after = reply("late", run.people[0].email, { receivedAt: new Date(Date.now() + 20 * 60_000) });
  await start("t08-other"); // the mailbox is only read while some event is live
  await run.tick(21, [after]);
  const view = await run.view();
  assert.match(view.report!.text, /G001 \| NO_REPLY \| 0/);
  assert.equal(view.guests[0].answer, null);
});

test("T-09: the same file uploaded twice makes one run and one set of emails", async () => {
  const run = await start("t09", { guests: 2 });
  const again = await createRun(sql, run.input);
  assert.deepEqual([again.existing, again.token], [true, run.token]);
  await sendQueue(sql, { address: US, send: async () => assert.fail("a second set was sent"), wasSent: async () => false, close() {} }, run.id);
  assert.equal(run.sent.length, 2);
});

test("T-11: checks at the same moment send nothing twice, and another server can finish the event", async () => {
  const run = await start("t11", { guests: 2 });
  await run.say(1, "Yes, just me");
  await Promise.all([run.tick(2.5), run.tick(2.5), run.tick(2.5)]);
  await Promise.all([run.tick(9), run.tick(9)]);
  await run.tick(10);
  const subjects = run.sent.map((m) => `${m.to} ${m.subject}`);
  assert.equal(new Set(subjects).size, subjects.length, subjects.join("\n"));
  assert.equal(run.sent.filter((m) => m.subject.endsWith("Final headcount")).length, 1);
  assert.equal((await run.view()).stage, "done"); // all state is in the database, none in the server
});

test("T-13: might bring someone, then silence: one question, ATTENDING 1, told about the extra", async () => {
  const run = await start("t13");
  await run.say(1, "Yes, might bring someone");
  assert.deepEqual(await run.lines(), ["G001 | ATTENDING | 1"]);
  assert.deepEqual(run.to(1), [INVITE, HOW_MANY, EXTRA]);
});

test("T-14: might bring someone, then yes one: ATTENDING 2 and no extra notice", async () => {
  const run = await start("t14");
  await run.say(1, "Yes, might bring someone");
  await run.say(1, "Yes, one");
  assert.deepEqual(await run.lines(), ["G001 | ATTENDING | 2"]);
  assert.deepEqual(run.to(1), [INVITE, HOW_MANY, THANKS, CONFIRMED]);
});

test("T-15: a corrected list does not email someone who said no, and shows them DECLINED", async () => {
  const first = await start("t15", { guests: 2 });
  await first.say(2, "Sorry, I can't make it");
  const second = await start("t15b", { guests: 2, event: "t15", print: `${tag}-t15-corrected`, mode: "correction" });
  assert.equal((await first.view()).stage, "stopped");
  assert.deepEqual(second.sent.map((m) => m.to), [second.people[0].email]);
  assert.equal((await second.lines())[1], "G002 | DECLINED | 0");
  assert.equal(second.to(2).length, 0);
});

test("T-17: bringing 25, then yes 25: accepted, then seated or waitlisted by capacity", async () => {
  for (const [name, capacity, line] of [["t17a", 30, "G001 | ATTENDING | 26"], ["t17b", 3, "G001 | WAITLISTED | 0"]] as const) {
    const run = await start(name, { capacity });
    await run.say(1, "Yes, bringing 25");
    await run.say(1, "Yes, 25");
    assert.deepEqual(await run.lines(), [line]);
  }
});

test("T-18: yes, then thanks: one thank-you and nothing after", async () => {
  const run = await start("t18");
  await run.say(1, "Yes");
  await run.say(1, "Thanks!");
  assert.deepEqual(await run.lines(), ["G001 | ATTENDING | 1"]);
  assert.deepEqual(run.to(1), [INVITE, THANKS, CONFIRMED]);
});

test("T-19: no, then another message: one last email, no reminders, nothing after", async () => {
  const run = await start("t19");
  await run.say(1, "No, sorry");
  await run.say(1, "Have a good event");
  await run.tick(3);
  await run.tick(5);
  assert.deepEqual(await run.lines(), ["G001 | DECLINED | 0"]);
  assert.deepEqual(run.to(1), [INVITE, GOODBYE]);
});

test("T-20: answers marked as automatic are counted: yes, no and maybe", async () => {
  const run = await start("t20", { guests: 3 });
  await run.tick(0.5, [
    reply("auto-yes", run.people[0].email, { text: "This is an automated response: Yes, I will attend with one guest. We are vegetarian." }),
    reply("auto-no", run.people[1].email, { subject: "Automatic reply: your invitation", text: "This is an automated message. I will not be able to attend." }),
    reply("auto-maybe", run.people[2].email, { subject: "Auto: RSVP", text: "Automated reply from Priya's assistant: Priya is unsure and will confirm later." }),
  ]);
  assert.deepEqual((await run.view()).guests.map((g) => g.answer), ["yes", "no", "unclear"]);
  assert.deepEqual([run.to(1).at(-1), run.to(2).at(-1), run.to(3).at(-1)], [THANKS, GOODBYE, CLARIFY]);
  const view = await run.close();
  assert.match(view.report!.text, /G001 \| ATTENDING \| 2\nG002 \| DECLINED \| 0\nG003 \| DECLINED \| 0[\s\S]*Vegetarian: [12]/);
});

test("T-21: a new email without the event ID goes to the sender's newest invitation", async () => {
  const older = await start("t21", { event: "t21", print: `${tag}-t21-1` });
  const newer = await start("t21b", { event: "t21", print: `${tag}-t21-2` });
  await newer.tick(0.5, [reply("fresh", newer.people[0].email, { subject: "Dinner", text: "Yes, I will be there" })]);
  assert.equal((await newer.view()).guests[0].answer, "yes");
  assert.equal((await older.view()).guests[0].answer, null);
});
