// Reminders and close with a simulated clock, including live acceptance runs T-01, T-02 and T-16.
// Real database, pretend AI and pretend Gmail: nothing is really sent. Run: npm run test:db.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { neon } from "@neondatabase/serverless";
import { addReply } from "../../src/lib/add-reply.ts";
import { AiUnavailable, type Reader } from "../../src/lib/ai.ts";
import { checkFile } from "../../src/lib/check-file.ts";
import { checkNow } from "../../src/lib/check-now.ts";
import { activeRuns } from "../../src/lib/close.ts";
import type { Sql } from "../../src/lib/db.ts";
import type { Mailbox, Mailer, Outgoing } from "../../src/lib/gmail.ts";
import { readReplies } from "../../src/lib/inbox.ts";
import type { Incoming } from "../../src/lib/mail-text.ts";
import { sendQueue } from "../../src/lib/outbox.ts";
import type { Reading } from "../../src/lib/reading.ts";
import { readPending } from "../../src/lib/read-pending.ts";
import { createRun, findRunId, getRun } from "../../src/lib/runs.ts";
import { stopRun } from "../../src/lib/stop.ts";

const sql: Sql = neon(process.env.DATABASE_URL!);
const tag = `c-${randomBytes(4).toString("hex")}`;
const real = (name: string) => `${name}.${tag}@guests.example`; // reaches the pretend Gmail only

after(async () => {
  await sql`DELETE FROM runs WHERE event_id LIKE ${tag + "%"}`;
  await sql`DELETE FROM messages WHERE message_id LIKE ${"%" + tag + "%"}`;
  await sql`DELETE FROM locks WHERE name LIKE ${tag + "%"}`;
});

function pretend(failWith: (mail: Outgoing) => object | null = () => null) {
  const sent: Outgoing[] = [];
  const mailer: Mailer = {
    address: "events@gmail.com",
    async send(mail) {
      const error = failWith(mail);
      if (error) throw Object.assign(new Error("pretend failure"), error);
      sent.push(mail);
    },
    wasSent: async () => false,
    close() {},
  };
  const subjects = (to: string) => sent.filter((m) => m.to === to).map((m) => m.subject.replace(/^\[[^\]]+\] /, ""));
  return { mailer, sent, subjects };
}
const emptyBox: Mailbox = { fetchNew: async () => [] };
const brokenBox: Mailbox = { fetchNew: async () => { throw new Error("pretend mailbox outage"); } };

const reading = (attendance: Reading["attendance"], extras?: number): Reading => ({
  auto_reply: false, attendance, opt_out: false, note_for_host: "",
  extra_guests: extras === undefined ? { status: "not_mentioned", confirmed: 0, unconfirmed: false }
    : { status: "stated", confirmed: extras, unconfirmed: false },
  dietary: { status: "not_mentioned", items: [] },
});
const reader: Reader = async (text) => text === "yes +1" ? reading("yes", 1) : reading("yes", 0);
const noAi: Reader = async () => { throw new AiUnavailable("pretend"); };

type Input = Parameters<typeof createRun>[1];
async function start(suffix: string, input: Omit<Input, "print" | "mode">, gmail: ReturnType<typeof pretend>) {
  const run = await createRun(sql, {
    ...input, event: { ...input.event, id: `${tag}-${suffix}` }, print: `${tag}-${suffix}`, mode: "new",
  });
  const id = (await findRunId(sql, run.token))!;
  await sendQueue(sql, gmail.mailer, id);
  const view = () => getRun(sql, run.token).then((v) => v!);
  const started = new Date((await view()).startedAt!).getTime();
  /** Runs one check as if this many minutes had passed since the first invitation. */
  const tick = (minutes: number, { box = emptyBox, ai = reader, via = gmail }: {
    box?: Mailbox; ai?: Reader; via?: ReturnType<typeof pretend>;
  } = {}) => checkNow(sql, via.mailer, box, ai, {
    now: new Date(started + minutes * 60_000), lock: `${tag}-${suffix}-lock-${minutes}`,
    readLock: `${tag}-${suffix}-read`, onlyRuns: [id],
  });
  return { id, view, tick };
}

const event = { id: "", name: "Test dinner", capacity: 3, hostEmail: real("host"), reminderGap: 2, window: 8 };
const guest = (n: number, vip = false, email = real(`g${n}`)) =>
  ({ row: n + 1, id: `G00${n}`, name: `Guest ${n}`, email, vip });

test("T-01: the official template unchanged: two reminders, NO_REPLY, total 0 and an escalation", async () => {
  const template = await checkFile("BasilBrass_Input_Template.xlsx", readFileSync("public/BasilBrass_Input_Template.xlsx"));
  assert.ok(template.ok);
  const gmail = pretend();
  // Only the event ID is changed, so this test can never touch a real event.
  const run = await start("t01", template, gmail);
  const kinds = async () => (await run.view()).guests[0].sent.map((e) => `${e.subject!.replace(/^\[[^\]]+\] /, "").split(":")[0]}/${e.status}`);

  await run.tick(10);
  assert.equal((await kinds()).length, 1);
  await run.tick(16);
  await run.tick(31);
  await run.tick(40); // never a third
  assert.deepEqual(await kinds(), ["Invitation/recorded", "Reminder/recorded", "Last reminder/recorded"]);
  assert.equal((await run.view()).report, null);

  await run.tick(46);
  const done = await run.view();
  assert.equal(done.stage, "done");
  assert.equal(done.report!.text, "G001 | NO_REPLY | 0\n\nTotal headcount: 0\n\nDietary requirements: none");
  assert.deepEqual(done.hostEmails.map((e) => [e.subject!.replace(/^\[[^\]]+\] /, ""), e.status]),
    [["ESCALATION [G001]", "recorded"], ["Final headcount", "recorded"]]);
  assert.equal(done.unsent, false);
  assert.deepEqual(await activeRuns(sql, [run.id]), []);
  assert.equal(gmail.sent.length, 0); // every address is a test address
});

test("T-02: capacity 3: the VIP and the first party sit, the other waits and is told", async () => {
  const gmail = pretend();
  const run = await start("t02", { event, guests: [guest(1), guest(2), guest(3, true)] }, gmail);
  for (const [id, text] of [["G001", "yes +1"], ["G002", "yes"], ["G003", "yes"]]) {
    await addReply(sql, run.id, id, text);
    await readPending(sql, reader, { runIds: [run.id], lock: `${tag}-t02-read` });
    await sendQueue(sql, gmail.mailer, run.id);
  }
  await run.tick(8.2); // T9: not until 20 seconds after the closing time
  assert.equal((await run.view()).stage, "collecting");
  await run.tick(9);
  const done = await run.view();
  assert.equal(done.report!.text,
    "G001 | ATTENDING | 2\nG002 | WAITLISTED | 0\nG003 | ATTENDING | 1\n\nTotal headcount: 3\n\nDietary requirements: none");
  assert.deepEqual(done.guests.map((g) => [g.result, g.seats]), [["ATTENDING", 2], ["WAITLISTED", 0], ["ATTENDING", 1]]);
  assert.deepEqual(gmail.subjects(real("g2")), ["Invitation: Test dinner. Please reply", "Confirmation pending: please check your details", "You are on the waitlist"]);
  // The seated guest is told at close that the seat is confirmed. The waitlisted guest is told that instead.
  assert.deepEqual(gmail.subjects(real("g1")), ["Invitation: Test dinner. Please reply", "Confirmation pending: please check your details", "Seat confirmed: Test dinner"]);
  // The report goes first, then the waitlist notice, then the seat confirmations.
  assert.deepEqual(gmail.sent.slice(-4).map((m) => m.to), [real("host"), real("g2"), real("g1"), real("g3")]);
  assert.equal(gmail.sent.at(-4)!.text, done.report!.text);
  assert.equal(gmail.sent.at(-4)!.replyTo, undefined);

  const before = gmail.sent.length;
  await run.tick(30);
  assert.equal(gmail.sent.length, before); // a finished event sends nothing more
});

test("T-16: AI down at close: it waits, then reports INCOMPLETE and shows the host the reply", async () => {
  const gmail = pretend();
  const run = await start("t16", { event, guests: [guest(1, true), guest(2)] }, gmail);
  await addReply(sql, run.id, "G001", "Count me in please");
  await run.tick(9, { ai: noAi });
  assert.equal((await run.view()).stage, "closing");
  assert.equal(gmail.subjects(real("host")).length, 0);
  await run.tick(19, { ai: noAi });
  const done = await run.view();
  assert.match(done.report!.text, /G001 \| DECLINED \| 0[\s\S]*INCOMPLETE: replies from G001 could not be read\. Check before forwarding\./);
  assert.equal(done.report!.incomplete, true);
  assert.deepEqual(gmail.subjects(real("host")), ["ESCALATION [G001]", "Action needed: please check the report", "Final headcount"]);
  assert.match(done.hostEmails[0].body!, /sent a reply that could not be read/);
  assert.match(done.hostEmails[1].body!, /Count me in please/);
});

test("with the mailbox unreadable nobody is reminded, and the close waits, then says so (S6, Q)", async () => {
  const gmail = pretend();
  const run = await start("box", { event, guests: [guest(1)] }, gmail);
  await run.tick(3, { box: brokenBox });
  assert.deepEqual(gmail.subjects(real("g1")), ["Invitation: Test dinner. Please reply"]);
  await run.tick(4);
  assert.equal(gmail.subjects(real("g1")).length, 2); // the mailbox is back, so the reminder goes
  await run.tick(9, { box: brokenBox });
  assert.equal((await run.view()).stage, "closing");
  await run.tick(19, { box: brokenBox });
  assert.match((await run.view()).report!.text, /INCOMPLETE: the mailbox could not be read/);
});

test("the report is retried until it goes, and is never shown as sent before then (S4)", async () => {
  const failing = pretend((m) => m.subject.endsWith("Final headcount") ? { responseCode: 421, command: "DATA" } : null);
  const run = await start("s4", { event, guests: [guest(1)] }, failing);
  for (let i = 0; i < 6; i++) await run.tick(9 + i / 10);
  const stuck = await run.view();
  assert.deepEqual([stuck.stage, stuck.unsent, stuck.hostEmails.at(-1)!.status], ["done", true, "queued"]);
  const fixed = pretend();
  await run.tick(20, { via: fixed });
  assert.deepEqual(fixed.subjects(real("host")), ["Final headcount"]);
  assert.equal((await run.view()).unsent, false);
});

test("the host replying to an escalation is not read as the VIP's reply (M1)", async () => {
  const gmail = pretend();
  const run = await start("host", { event, guests: [guest(1, true)] }, gmail);
  const live = await start("host2", { event, guests: [guest(2)] }, gmail); // the mailbox is read while an event is live
  await run.tick(9);
  const [escalation] = await sql`SELECT message_id FROM outbox WHERE run_id = ${run.id} AND kind = 'E7'`;
  const mail: Incoming = {
    messageId: `<host-reply-${tag}@acme>`, from: real("host"), recipients: ["events@gmail.com"], subject: "Re: escalation",
    refs: [escalation.message_id], receivedAt: new Date(), contentType: "text/plain", text: "yes",
    failedRecipients: [], delayed: false, calendar: false,
  };
  let opened = 0;
  await readReplies(sql, { fetchNew: async (_since, wanted) => (wanted(mail) ? (opened++, [mail]) : []) }, "events@gmail.com");
  assert.equal(opened, 0);
  assert.ok(live.id);
});

test("a stopped event sends nothing more and cannot be stopped twice (W10)", async () => {
  const gmail = pretend();
  const run = await start("stop", { event, guests: [guest(1)] }, gmail);
  await addReply(sql, run.id, "G001", "yes");
  await readPending(sql, reader, { runIds: [run.id], lock: `${tag}-stop-read` }); // a thank-you is now waiting
  assert.equal(await stopRun(sql, run.id), true);
  assert.equal(await stopRun(sql, run.id), false);
  await sendQueue(sql, gmail.mailer, run.id);
  await run.tick(30);
  const view = await run.view();
  assert.deepEqual([view.stage, view.unsent, view.report, view.canAddReply], ["stopped", false, null, false]);
  assert.deepEqual(gmail.subjects(real("g1")), ["Invitation: Test dinner. Please reply"]);
});

test("a late reply is answered once that replies have closed; a late no gets nothing", async () => {
  const gmail = pretend();
  const run = await start("late", { event, guests: [guest(1), guest(2), guest(3)] }, gmail);
  await addReply(sql, run.id, "G003", "yes");
  await readPending(sql, reader, { runIds: [run.id], lock: `${tag}-late-read` });
  await run.tick(9);
  assert.deepEqual(await activeRuns(sql, [run.id]), [run.id]); // still watched for late replies

  const after = (id: string, n: number, text: string): Incoming => ({
    messageId: `<${id}-${tag}@acme>`, from: real(`g${n}`), recipients: ["events@gmail.com"], subject: "Re: late",
    refs: [], receivedAt: new Date(Date.now() + 20 * 60_000), contentType: "text/plain", text,
    failedRecipients: [], delayed: false, calendar: false,
  });
  const mail = [after("one", 1, "yes"), after("two", 2, "no"), after("three", 3, "yes")];
  const box: Mailbox = { fetchNew: async (_since, wanted) => mail.filter(wanted) };
  const late: Reader = async (text) => reading(text === "no" ? "no" : "yes", 0);
  const before = gmail.sent.length;
  await run.tick(21, { box, ai: late });
  mail.push(after("again", 1, "yes"));
  await run.tick(22, { box, ai: late });

  assert.deepEqual(gmail.sent.slice(before).map((m) => [m.to, m.subject.replace(/^\[[^\]]+\] /, "")]),
    [[real("g1"), "Replies have closed"]]);
  const view = await run.view();
  assert.match(view.report!.text, /G001 \| NO_REPLY \| 0\nG002 \| NO_REPLY \| 0\nG003 \| ATTENDING \| 1/);
  assert.deepEqual(view.guests.map((g) => g.result), ["NO_REPLY", "NO_REPLY", "ATTENDING"]);
  assert.match(view.guests[0].received[0].outcome!, /Told that replies have closed/);
  // Someone with a seat who cancels late changes nothing in the report, but the host must see it.
  mail.push(after("cancel", 3, "no"));
  await run.tick(23, { box, ai: late });
  const cancelled = (await run.view()).guests[2];
  assert.equal(cancelled.result, "ATTENDING");
  assert.match(cancelled.received.at(-1)!.outcome!, /\nCheck: This came after the report/);
  assert.equal(view.watchingLate, true);

  await sql`UPDATE runs SET closed_at = now() - interval '3 hours' WHERE id = ${run.id}`;
  assert.deepEqual(await activeRuns(sql, [run.id]), []); // after two hours it is left alone
});
