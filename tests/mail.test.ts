// Email wording and incoming-mail rules. No network, no database.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ASK_LINE, fileErrors, formatTime, invitation, replyAddress } from "../src/lib/emails.ts";
import { sendFailure } from "../src/lib/outbox.ts";
import { kindOf, matcher, newText, possibleReply, readSource, type Invited, type MailHead, type Watched } from "../src/lib/mail-text.ts";

const US = "events@gmail.com";
const at = (minute: number) => new Date(Date.UTC(2026, 11, 1, 10, minute));

test("times are IST with the date, including noon and midnight", () => {
  assert.equal(formatTime(new Date("2026-12-01T11:02:00Z")), "1 Dec, 4:32 pm IST");
  assert.equal(formatTime(new Date("2026-12-01T06:30:00Z")), "1 Dec, 12:00 pm IST");
  assert.equal(formatTime(new Date("2026-12-01T18:35:00Z")), "2 Dec, 12:05 am IST");
});

test("the invitation greets by name, asks all three questions and starts with the event ID", () => {
  const email = invitation({ eventId: "EV-01", eventName: "Annual Client Dinner", guestName: "Neha Joshi", closes: at(32) });
  assert.equal(email.subject, "[EV-01] Invitation: Annual Client Dinner. Please reply");
  assert.match(email.text, /^Hi Neha Joshi,/);
  assert.match(email.text, /Warm regards,\nThe Basil & Brass team$/);
  for (const asked of ["Are you coming?", "bringing anyone?", "Non-vegetarian", "food allergy", "Please reply by 1 Dec, 4:02 pm IST."]) {
    assert.ok(email.text.includes(asked), asked);
  }
});

test("each guest gets a private reply address on the sending inbox", () => {
  assert.equal(replyAddress("events@gmail.com", "abc"), "events+abc@gmail.com");
  assert.equal(replyAddress("events+send@gmail.com", "abc"), "events+abc@gmail.com");
});

test("the file-error email names each sheet, row and column", () => {
  const email = fileErrors("EV-01", [
    { sheet: "Guests", row: 4, column: "email", message: "Email is missing" },
    { sheet: "Event", row: null, column: null, message: "Sheet \"Event\" is missing" },
  ]);
  assert.equal(email.subject, "[EV-01] Action needed: file could not be used");
  assert.match(email.text, /No emails were sent to guests/);
  assert.match(email.text, /- Guests sheet, row 4, email: Email is missing/);
  assert.match(email.text, /- Event sheet: Sheet "Event" is missing/);
});

test("quoted copies of our email are removed (M10)", () => {
  assert.equal(newText("Yes, see you\r\n\r\nOn Tue, 1 Dec 2026 at 4:21 pm Basil & Brass <e@gmail.com> wrote:\r\n> Are you coming?"), "Yes, see you");
  assert.equal(newText("No sorry\n\nOn Tue, 1 Dec 2026 at 4:21 pm Basil & Brass\n<events+0123456789abcdef@gmail.com>\nwrote:\n> hi"), "No sorry");
  assert.equal(newText("Yes\n\nFrom: Basil & Brass\nSent: Tuesday\nTo: Neha\n\nAre you coming?"), "Yes");
  assert.equal(newText("Yes\n> Are you coming?"), "Yes");
  assert.equal(newText("a".repeat(5000)).length, 4000); // M13
});

test("answers typed inside the quoted text are not lost (M11)", () => {
  const inline = "On Tue, 1 Dec Basil & Brass wrote:\n> Are you coming?\nYes\n> Anyone with you?\nMy wife";
  assert.match(newText(inline), /Yes[\s\S]*My wife/);
});

test("only obvious automatic mail is set aside (M6, M6a, M7, M8)", () => {
  const mail = { from: "neha@acme.com", subject: "Re: [EV-01] Invitation", contentType: "text/plain", delayed: false, calendar: false, text: "I am out of the office until Monday." };
  assert.equal(kindOf(mail), "reply");
  assert.equal(kindOf({ ...mail, subject: "Automatic reply: [EV-01] Invitation" }), "auto");
  assert.equal(kindOf({ ...mail, subject: "Out of office" }), "auto");
  // An automated answer under an "automatic" subject still reaches the AI (M6a).
  assert.equal(kindOf({ ...mail, subject: "Automatic reply: [EV-01]", text: "Yes, I will attend." }), "reply");
  assert.equal(kindOf({ ...mail, subject: "Auto: RSVP", text: "I cannot attend." }), "reply");
  assert.equal(kindOf({ ...mail, from: "mailer-daemon@googlemail.com" }), "bounce");
  assert.equal(kindOf({ ...mail, from: "mailer-daemon@googlemail.com", delayed: true }), "notice");
  assert.equal(kindOf({ ...mail, contentType: 'multipart/report; report-type="disposition-notification"' }), "notice");
  assert.equal(kindOf({ ...mail, subject: "Accepted: Dinner", calendar: true }), "notice");
});

const head = (over: Partial<MailHead> = {}): MailHead => ({
  messageId: "<m1@acme.com>", from: "neha@acme.com", recipients: [US], subject: "Hello", refs: [],
  receivedAt: at(30), contentType: "text/plain", ...over,
});

test("HTML-only mail becomes text (M12) and a bounce names the failed address", async () => {
  const html = await readSource(head(), Buffer.from(
    "From: neha@acme.com\r\nSubject: Re\r\nContent-Type: text/html; charset=utf-8\r\n\r\n<p>Yes, <b>coming</b></p>"));
  assert.match(html.text, /Yes, coming/);
  const bounce = await readSource(head({ from: "mailer-daemon@googlemail.com", subject: "Delivery Status Notification (Failure)" }),
    Buffer.from("From: mailer-daemon@googlemail.com\r\nX-Failed-Recipients: Gone@Acme.com\r\nSubject: x\r\n\r\nAddress not found"));
  assert.deepEqual(bounce.failedRecipients, ["gone@acme.com"]);
  assert.equal(bounce.delayed, false);
});

const guest = (over: Partial<Invited>): Invited => ({
  runId: "1", fileRow: 2, eventId: "EV-01", email: "neha@acme.com", replyToken: "0123456789abcdef",
  replacedBy: null, invitedAt: at(0), ...over,
});

test("matching: private address, then reply headers, then sender (3.3 step 1)", () => {
  const neha = guest({});
  const ravi = guest({ fileRow: 3, email: "ravi@acme.com", replyToken: "fedcba9876543210" });
  const match = matcher([neha, ravi], new Map([["<e1@bb>", "1:3"]]), US);

  const byToken = match(head({ recipients: ["events+0123456789abcdef@gmail.com"], from: "assistant@acme.com" }));
  assert.equal(byToken?.guest.fileRow, 2);
  assert.equal(byToken?.note, "Sent from a different address: assistant@acme.com"); // M3
  assert.equal(match(head({ refs: ["<e1@bb>"], from: "ravi@acme.com" }))?.guest.fileRow, 3);
  // A new email with no event ID and no Reply: the sender's address (Mihirr's automation).
  assert.equal(match(head({ from: "Ravi@Acme.com" }))?.guest.fileRow, 3);
  assert.equal(match(head({ from: "stranger@else.com" })), null); // M1
  assert.equal(match(head({ recipients: ["someone+0123456789abcdef@else.com"], from: "x@else.com" })), null);
});

test("sender matching: newest invitation, the event ID narrows it, older mail never counts", () => {
  const first = guest({ runId: "1", invitedAt: at(0) });
  const second = guest({ runId: "2", eventId: "EV-02", replyToken: "b".repeat(16), invitedAt: at(10) });
  const match = matcher([first, second], new Map(), US);
  assert.equal(match(head())?.guest.runId, "2");
  assert.equal(match(head({ subject: "about [ev-01]" }))?.guest.runId, "1");
  assert.equal(match(head({ receivedAt: at(-30) })), null);
  assert.equal(matcher([guest({ invitedAt: null })], new Map(), US)(head()), null); // never really invited
});

test("a reply to a replaced run counts in the new run (M9)", () => {
  const old = guest({ runId: "1", replacedBy: "2" });
  const fresh = guest({ runId: "2", replyToken: "c".repeat(16), invitedAt: at(5) });
  const match = matcher([old, fresh], new Map(), US);
  assert.equal(match(head({ recipients: ["events+0123456789abcdef@gmail.com"] }))?.guest.runId, "2");
});

test("a bounce is matched to the address that failed (M7)", () => {
  const match = matcher([guest({})], new Map(), US);
  const bounce = { ...head({ from: "mailer-daemon@googlemail.com" }), failedRecipients: ["neha@acme.com"] };
  assert.deepEqual(match(bounce), { guest: guest({}), note: null });
});

test("send errors: only a refused recipient or message is permanent (S1 to S4)", () => {
  assert.equal(sendFailure({ code: "EAUTH", responseCode: 535 }), "auth");
  assert.equal(sendFailure({ responseCode: 550, response: "550 5.4.5 Daily user sending limit exceeded" }), "limit");
  assert.equal(sendFailure({ responseCode: 550, command: "RCPT TO", response: "550 bad address" }), "rejected");
  assert.equal(sendFailure({ responseCode: 550, command: "MAIL FROM", response: "550 sender" }), "temporary");
  assert.equal(sendFailure({ responseCode: 421, command: "DATA", response: "421 later" }), "temporary");
  assert.equal(sendFailure({ code: "ETIMEDOUT", command: "CONN" }), "unknown");
});

test("our own email pasted back is cut, but answers typed between quoted lines are kept", () => {
  const pasted = `Yes please\n\nHi Neha,\n\nYou're invited to Dinner, and we would love to have you with us.\n\n${ASK_LINE}\n1. Are you coming?`;
  assert.equal(newText(pasted), "Yes please\n\nHi Neha,");
  const inline = newText(`See below\n> ${ASK_LINE}\n> 1. Are you coming?\nYes\n> 2. Anyone with you?\nMy wife`);
  assert.match(inline, /See below[\s\S]*Yes[\s\S]*My wife/);
  assert.doesNotMatch(inline, /Are you coming/);
});

test("a host who is also a guest, replying to the report, is not read as a guest reply (M1)", () => {
  const match = matcher([guest({})], new Map(), US, new Set(["<report@bb>"]));
  assert.equal(match(head({ refs: ["<report@bb>"] })), null);
  assert.equal(match(head({ refs: ["<report@bb>"], recipients: ["events+0123456789abcdef@gmail.com"] }))?.guest.fileRow, 2);
});

test("when Gmail says slow down, no guest loses a try", () => {
  assert.equal(sendFailure({ responseCode: 421, command: "DATA", response: "421-4.7.0 Try again later" }), "limit");
  assert.equal(sendFailure({ responseCode: 454, command: "AUTH", response: "454 4.7.0 Too many login attempts" }), "limit");
  assert.equal(sendFailure({ responseCode: 451, command: "DATA", response: "451 4.3.0 Mail server temporarily unavailable" }), "temporary");
});

test("a possible reply from an unknown address is spotted by guest name or event name, nothing looser", () => {
  const events: Watched[] = [{
    runId: "7", eventId: "EV-01", eventName: "Annual Client Dinner", hostEmail: "host@acme.com", since: at(0),
    guests: [{ id: "G001", name: "Neha Joshi" }, { id: "G002", name: "Ravi" }],
  }];
  const find = (over: Partial<MailHead>) => possibleReply(head({ from: "x@else.com", ...over }), events);
  assert.deepEqual(find({ fromName: "NEHA  JOSHI" }), { runId: "7", maybe: "G001 Neha Joshi" });
  assert.deepEqual(find({ subject: "About the annual client dinner" }), { runId: "7", maybe: null });
  assert.deepEqual(find({ subject: "Re: [ev-01] hello" }), { runId: "7", maybe: null });
  assert.equal(find({ fromName: "Ravi" }), null); // a first name alone is too little
  assert.equal(find({ subject: "Dinner tonight?" }), null);
  assert.equal(find({ fromName: "Neha Joshi", receivedAt: at(-5) }), null); // older than the event
  assert.equal(find({ from: "host@acme.com", subject: "Annual Client Dinner" }), null);
});
