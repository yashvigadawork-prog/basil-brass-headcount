// Sending and reading against the real database, with a pretend Gmail: nothing is ever really sent.
// Run: npm run test:db. Creates its own rows and removes only those.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { neon } from "@neondatabase/serverless";
import { checkNow } from "../../src/lib/check-now.ts";
import type { Sql } from "../../src/lib/db.ts";
import { formatTime } from "../../src/lib/emails.ts";
import { emailFileErrors } from "../../src/lib/file-errors.ts";
import type { Mailbox, Mailer, Outgoing } from "../../src/lib/gmail.ts";
import { readReplies } from "../../src/lib/inbox.ts";
import type { Incoming } from "../../src/lib/mail-text.ts";
import { PROBLEMS, sendQueue } from "../../src/lib/outbox.ts";
import { createRun, findRunId, getRun } from "../../src/lib/runs.ts";

const sql: Sql = neon(process.env.DATABASE_URL!);
const tag = `m-${randomBytes(4).toString("hex")}`;
const US = "events@gmail.com";
// ".example" can never be delivered, and the app does not treat it as a test address, so it reaches the pretend Gmail.
const real = (name: string) => `${name}.${tag}@guests.example`;
const visitor = `visitor-${tag}`;

after(async () => {
  await sql`UPDATE runs SET replaced_by = NULL WHERE event_id LIKE ${tag + "%"}`;
  await sql`DELETE FROM runs WHERE event_id LIKE ${tag + "%"}`;
  await sql`DELETE FROM outbox WHERE dedupe = ${"file:" + tag}`;
  await sql`DELETE FROM messages WHERE message_id LIKE ${"%" + tag + "%"}`;
  await sql`DELETE FROM locks WHERE name LIKE ${tag + "%"}`;
  await sql`DELETE FROM upload_log WHERE visitor = encode(sha256(convert_to(${visitor}, 'UTF8')), 'hex')`;
});

function pretend(failWith: (mail: Outgoing) => object | null = () => null, inSentFolder = false) {
  const sent: Outgoing[] = [];
  const mailer: Mailer = {
    address: US,
    async send(mail) {
      const error = failWith(mail);
      if (error) throw Object.assign(new Error("pretend failure"), error);
      sent.push(mail);
    },
    wasSent: async () => inSentFolder,
    close() {},
  };
  return { mailer, sent };
}

async function newRun(suffix: string, emails: string[]) {
  const id = `${tag}-${suffix}`;
  const run = await createRun(sql, {
    event: { id, name: "Test dinner", capacity: 3, hostEmail: "host@example.com", reminderGap: 2, window: 8 },
    guests: emails.map((email, i) => ({ row: i + 2, id: `G00${i + 1}`, name: `Guest ${i + 1}`, email, vip: i === 0 })),
    print: `${tag}-${suffix}`,
  });
  return { ...run, id: (await findRunId(sql, run.token))!, eventId: id };
}
const rows = (runId: string) => sql`SELECT * FROM outbox WHERE run_id = ${runId} ORDER BY file_row`;
const age = (runId: string) =>
  sql`UPDATE outbox SET claimed_at = now() - interval '5 minutes' WHERE run_id = ${runId} AND status = 'sending'`;

test("each guest is invited exactly once, even by two senders at once; test addresses are only recorded", async () => {
  const run = await newRun("a", [real("one"), "two@example.com"]);
  assert.equal((await rows(run.id)).length, 2); // saved with the run, before anything is sent
  const gmail = pretend();
  await Promise.all([sendQueue(sql, gmail.mailer, run.id), sendQueue(sql, gmail.mailer, run.id)]);
  await sendQueue(sql, gmail.mailer, run.id);

  assert.deepEqual(gmail.sent.map((m) => m.to), [real("one")]);
  assert.match(gmail.sent[0].replyTo!, /^events\+[0-9a-f]{16}@gmail\.com$/);
  assert.deepEqual((await rows(run.id)).map((r) => r.status), ["sent", "recorded"]);
  const view = (await getRun(sql, run.token))!;
  assert.equal(view.stage, "collecting");
  assert.equal(Date.parse(view.closesAt!) - Date.parse(view.startedAt!), 8 * 60_000);
  assert.ok(gmail.sent[0].text.includes(formatTime(new Date(view.closesAt!))));
  assert.match(view.guests[1].sent[0].body!, /^Hi Guest 2,/); // F18: readable on screen
});

test("a failed sign-in keeps everything waiting and does not start the clock (S1)", async () => {
  const run = await newRun("b", [real("b1"), real("b2")]);
  await sendQueue(sql, pretend(() => ({ code: "EAUTH" })).mailer, run.id);
  const waiting = (await getRun(sql, run.token))!;
  assert.equal(waiting.stage, "sending");
  assert.equal(waiting.startedAt, null);
  assert.equal(waiting.emailProblem, PROBLEMS.auth);
  assert.deepEqual((await rows(run.id)).map((r) => [r.status, r.attempts]), [["queued", 0], ["queued", 0]]);

  const fixed = pretend();
  await sendQueue(sql, fixed.mailer, run.id);
  assert.equal(fixed.sent.length, 2);
  assert.equal((await getRun(sql, run.token))!.emailProblem, null);
});

test("one rejected address does not stop the others (S2); a passing error is retried (S3)", async () => {
  const run = await newRun("c", [real("bad"), real("slow"), real("fine")]);
  const gmail = pretend((m) =>
    m.to === real("bad") ? { responseCode: 550, command: "RCPT TO" }
      : m.to === real("slow") ? { responseCode: 421, command: "DATA" } : null);
  await sendQueue(sql, gmail.mailer, run.id);
  assert.deepEqual((await rows(run.id)).map((r) => r.status), ["failed", "queued", "sent"]);
  for (let i = 0; i < 3; i++) await sendQueue(sql, gmail.mailer, run.id);
  assert.deepEqual((await rows(run.id)).map((r) => [r.status, r.attempts]), [["failed", 1], ["failed", 4], ["sent", 1]]);
  assert.equal((await getRun(sql, run.token))!.stage, "collecting"); // all sent or failed
});

test("after a dropped connection the Sent folder decides, so nobody is emailed twice (S5)", async () => {
  const run = await newRun("d", [real("d1")]);
  await sendQueue(sql, pretend(() => ({ code: "ETIMEDOUT" })).mailer, run.id);
  assert.equal((await rows(run.id))[0].status, "sending");
  const early = pretend();
  await sendQueue(sql, early.mailer, run.id); // too soon to look, and not to be sent again
  assert.equal(early.sent.length, 0);
  await age(run.id);
  const found = pretend(() => null, true);
  await sendQueue(sql, found.mailer, run.id);
  assert.equal(found.sent.length, 0);
  assert.equal((await rows(run.id))[0].status, "sent");

  const lost = await newRun("e", [real("e1")]);
  await sendQueue(sql, pretend(() => ({ code: "ETIMEDOUT" })).mailer, lost.id);
  await age(lost.id);
  const retry = pretend();
  await sendQueue(sql, retry.mailer, lost.id);
  assert.equal(retry.sent.length, 1);
});

test("a stopped run sends nothing", async () => {
  const run = await newRun("f", [real("f1")]);
  await sql`UPDATE runs SET stage = 'stopped' WHERE id = ${run.id}`;
  const gmail = pretend();
  await sendQueue(sql, gmail.mailer, run.id);
  assert.equal(gmail.sent.length, 0);
});

const incoming = (id: string, over: Partial<Incoming>): Incoming => ({
  messageId: `<${id}-${tag}@acme>`, from: real("r1"), recipients: [US], subject: "Re", refs: [],
  receivedAt: new Date(Date.now() + 5_000), contentType: "text/plain", text: "Yes", failedRecipients: [],
  delayed: false, calendar: false, ...over,
});
function mailbox(mail: Incoming[]) {
  const opened: string[] = [];
  const box: Mailbox = {
    async fetchNew(_since, wanted) {
      const chosen = mail.filter(wanted);
      opened.push(...chosen.map((m) => m.messageId));
      return chosen;
    },
  };
  return { box, opened };
}

test("replies are matched, saved once and shown; other mail is never opened; a bounce marks the guest", async () => {
  const run = await newRun("g", [real("r1"), real("r2")]);
  const gmail = pretend();
  await sendQueue(sql, gmail.mailer, run.id);

  const reply = incoming("reply", { recipients: [gmail.sent[0].replyTo!], text: "Yes, with my wife\n> Are you coming?" });
  const bounce = incoming("bounce", {
    from: "mailer-daemon@googlemail.com", refs: [gmail.sent[1].messageId], text: "Address not found",
  });
  const stranger = incoming("stranger", { from: "news@shop.com" });
  const ours = incoming("ours", { from: US, refs: [gmail.sent[0].messageId] });
  const first = mailbox([reply, bounce, stranger, ours]);
  assert.deepEqual(await readReplies(sql, first.box, US), { replies: 1 });
  assert.deepEqual(first.opened, [reply.messageId, bounce.messageId]); // M1, M2

  const again = mailbox([reply, bounce]);
  assert.deepEqual(await readReplies(sql, again.box, US), { replies: 0 }); // M4
  assert.deepEqual(again.opened, []);

  const [one, two] = (await getRun(sql, run.token))!.guests;
  assert.deepEqual(one.received.map((m) => [m.kind, m.text]), [["reply", "Yes, with my wife"]]);
  assert.equal(one.bounced, false);
  assert.equal(two.bounced, true);
});

test("only one check runs at a time, and a broken mailbox is reported (W7, S6)", async () => {
  const run = await newRun("h", [real("h1")]);
  const gmail = pretend();
  const broken: Mailbox = { fetchNew: async () => { throw new Error("pretend IMAP outage"); } };
  const noAi = async () => { throw new Error("no reply should need reading here"); };
  const results = await Promise.all([1, 2].map(() =>
    checkNow(sql, gmail.mailer, broken, noAi, { lock: tag, readLock: `${tag}-read`, onlyRuns: [run.id] })));
  assert.equal(results.filter((r) => r.busy).length, 1);
  assert.ok(results.some((r) => !r.busy && r.mailboxFailed));
  assert.equal(gmail.sent.length, 1);
});

test("the host is told about a broken file once per file (E8)", async () => {
  const gmail = pretend();
  const input = {
    print: tag, visitor, host: { eventId: "EV-01", email: real("host") },
    errors: [{ sheet: "Guests", row: 4, column: "email", message: "Email is missing" }],
  };
  const first = await emailFileErrors(sql, gmail.mailer, input);
  const second = await emailFileErrors(sql, gmail.mailer, input);
  assert.equal(gmail.sent.length, 1);
  assert.equal(first?.status, "sent");
  assert.deepEqual(second, first);
});

test("mail about the event from an unknown address is flagged to the host, but never opened", async () => {
  const run = await newRun("strange", [real("known")]);
  await sendQueue(sql, pretend().mailer, run.id);
  const unknown = incoming("stranger-about", { from: "assistant@else.com", subject: `Re: [${run.eventId}] Invitation: Test dinner` });
  const unrelated = incoming("stranger-news", { from: "news@shop.com", subject: "Sale" });
  const namesake = incoming("stranger-name", { from: "other@else.com", fromName: "Guest 1", subject: "Hi" });
  const box = mailbox([unknown, unrelated, namesake]);
  await readReplies(sql, box.box, US);
  assert.deepEqual(box.opened, []);
  const view = (await getRun(sql, run.token))!;
  assert.deepEqual(view.strangers.map((s) => [s.from, s.maybe]).sort(),
    [["assistant@else.com", null], ["other@else.com", "G001 Guest 1"]]);
  assert.equal(view.guests[0].received.length, 0);
});

test("Gmail is not signed in to when no event has really emailed anyone", async () => {
  const [other] = await sql`
    SELECT count(*)::int AS n FROM runs r
    WHERE (r.stage IN ('sending', 'collecting', 'closing') OR (r.stage = 'done' AND r.closed_at > now() - interval '2 hours'))
      AND r.event_id NOT LIKE ${tag + "%"}
      AND EXISTS (SELECT 1 FROM outbox o WHERE o.run_id = r.id AND o.kind = 'E1' AND o.status IN ('sent', 'sending'))`;
  if (other.n > 0) return; // someone else's event is live, so the mailbox is rightly read
  await sql`UPDATE runs SET stage = 'stopped' WHERE event_id LIKE ${tag + "%"}`;
  await newRun("quiet", ["only@example.com"]);
  let signIns = 0;
  await readReplies(sql, { fetchNew: async () => (signIns++, []) }, US);
  assert.equal(signIns, 0);
});
