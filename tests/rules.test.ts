// Reminders, seats, results, report and closing emails. No network, no database.
import { test } from "node:test";
import assert from "node:assert/strict";
import { allocate, closeEvent, dueReminder, type Party, type Reminder } from "../src/lib/rules.ts";

const at = (minute: number) => new Date(Date.UTC(2026, 11, 1, 10, minute));

test("two reminders at most, one gap apart, never after a reply or at close (K, T4, T5)", () => {
  const guest: Parameters<typeof dueReminder>[0] =
    { invitedAt: at(0), reminders: [] as Reminder[], replied: false, heldBack: false, bounced: false, optedOut: false };
  const due = (minute: number, over: Partial<typeof guest> = {}) =>
    dueReminder({ ...guest, ...over }, { now: at(minute), gapMinutes: 15, closesAt: at(45) });
  assert.equal(due(14), null);
  assert.equal(due(15), "E2");
  const one = [{ kind: "E2", status: "sent", at: at(18) }]; // a late check
  assert.equal(due(32, { reminders: one }), null); // the gap runs from the last email
  assert.equal(due(33, { reminders: one }), "E3");
  assert.equal(due(44, { reminders: [...one, { kind: "E3", status: "sent", at: at(33) }] }), null);
  assert.equal(due(40, { reminders: [{ kind: "E2", status: "queued", at: null }] }), null);
  assert.equal(due(45), null);
  const stops: Partial<typeof guest>[] =
    [{ replied: true }, { heldBack: true }, { bounced: true }, { optedOut: true }, { invitedAt: null }];
  for (const stop of stops) {
    assert.equal(due(20, stop), null, JSON.stringify(stop));
  }
});

const party = (n: number, over: Partial<Party> = {}): Party => ({
  fileRow: n + 1, id: `G00${n}`, name: `Guest ${n}`, email: `g${n}@acme.com`, vip: false, testAddress: false,
  heldBack: false, undelivered: false, optedOut: false, goodbye: false, answer: null, extras: 0, unconfirmed: false,
  dietary: [], firstYesAt: null, replied: false, unread: [], ...over,
});
const yes = (minute: number, over: Partial<Party> = {}): Partial<Party> =>
  ({ answer: "yes", replied: true, firstYesAt: at(minute).toISOString(), ...over });
const event = { eventId: "EV-01", eventName: "Dinner", capacity: 3, mailboxDown: false };
const kinds = (emails: { kind: string; fileRow: number }[]) => emails.map((e) => `${e.kind}:${e.fileRow}`);

test("the capacity example: the VIP and the first party sit, the other waits (2.4, T-02)", () => {
  const result = closeEvent([
    party(1, yes(1, { extras: 1 })), party(2, yes(2)), party(3, yes(3, { vip: true })),
  ], event);
  assert.equal(result.report,
    "G001 | ATTENDING | 2\nG002 | WAITLISTED | 0\nG003 | ATTENDING | 1\n\nTotal headcount: 3\n\nDietary requirements: none");
  assert.deepEqual(kinds(result.emails), ["E6:0", "E5:3", "E15:2", "E15:4"]); // the confirmations go last
  assert.equal(result.emails[0].email.subject, "[EV-01] Final headcount");
  assert.equal(result.emails[0].email.text, result.report);
});

test("a party that does not fit waits whole, and a later smaller one may sit (A, T-03)", () => {
  const result = closeEvent([
    party(1, yes(3, { vip: true, extras: 1 })), party(2, yes(1, { extras: 1 })), party(3, yes(2)),
  ], event);
  assert.deepEqual(result.results.map((r) => r.status), ["ATTENDING", "WAITLISTED", "ATTENDING"]);
  const seats = allocate([{ vip: false, size: 5, firstYesAt: "a", fileRow: 1 }], 3);
  assert.equal(seats.size, 0);
});

test("silent, declined, held back and unclear get the right result and only a silent VIP is escalated (F, T-01)", () => {
  const result = closeEvent([
    party(1, { vip: true, testAddress: true }),
    party(2, { answer: "no", replied: true, goodbye: true }),
    party(3, { vip: true, answer: "unclear", replied: true }),
    party(4, { heldBack: true, vip: true }),
    party(5, { vip: true, undelivered: true }),
    party(6, { vip: true }),
  ], event);
  assert.deepEqual(result.results.map((r) => r.status), ["NO_REPLY", "DECLINED", "DECLINED", "DECLINED", "NO_REPLY", "NO_REPLY"]);
  assert.match(result.report, /Total headcount: 0/);
  assert.deepEqual(kinds(result.emails), ["E7:2", "E7:6", "E7:7", "E6:0"]);
  assert.equal(result.emails[0].email.subject, "[EV-01] ESCALATION [G001]");
  assert.match(result.emails[0].email.text, /This is a test address[\s\S]*They are not counted/);
  assert.match(result.emails[1].email.text, /could not be delivered/);
  assert.match(result.emails[2].email.text, /did not reply before the window closed/);
});

test("food counts attending people only, highest first then A to Z (M, 4.2)", () => {
  const food = (label: string, people = 1, forUnconfirmed = false) => ({ label, people, forUnconfirmed });
  const result = closeEvent([
    party(1, yes(1, { extras: 1, dietary: [food("Vegan", 5), food("Nut allergy")] })),
    party(2, yes(2, { unconfirmed: true, dietary: [food("vegan", 1, true), food("Jain")] })),
    party(3, yes(3, { extras: 4, dietary: [food("Halal", 5)] })),
  ], { ...event, capacity: 3 });
  assert.match(result.report, /Dietary requirements:\nVegan: 2\nJain: 1\nNut allergy: 1$/);
});

test("unconfirmed extras get E10 when seated; nobody who asked us to stop hears anything (C, E)", () => {
  const result = closeEvent([
    party(1, yes(1, { unconfirmed: true })),
    party(2, yes(2, { unconfirmed: true, optedOut: true, goodbye: true })),
    party(3, yes(3, { extras: 3, optedOut: true })),
  ], event);
  assert.deepEqual(kinds(result.emails), ["E6:0", "E10:2"]);
  assert.match(result.emails[1].email.text, /^Hi Guest 1,[\s\S]*Seats confirmed for you: 1\./);
});

test("unread replies and a dead mailbox are flagged, never hidden (Q, T-16)", () => {
  const result = closeEvent([
    party(1, { vip: true, replied: true, unread: ["Yes I am coming"] }),
    party(2, yes(1, { unread: ["actually..."] })),
  ], { ...event, mailboxDown: true });
  assert.deepEqual(result.results.map((r) => r.status), ["DECLINED", "ATTENDING"]);
  assert.match(result.report, /\n\nINCOMPLETE: replies from G001, G002 could not be read\. Check before forwarding\.\nINCOMPLETE: the mailbox/);
  assert.deepEqual(kinds(result.emails), ["E7:2", "E9:0", "E6:0", "E15:3"]);
  assert.match(result.emails[0].email.text, /sent a reply that could not be read/);
  assert.match(result.emails[1].email.text, /Yes I am coming[\s\S]*Check them before you forward[\s\S]*could not read the mailbox/);
});

test("every seated guest is told their seat is confirmed, last, and nobody else is", () => {
  const food = [{ label: "Vegetarian", people: 1, forUnconfirmed: false }, { label: "Nut allergy", people: 1, forUnconfirmed: false }];
  const result = closeEvent([
    party(1, yes(1, { extras: 1, dietary: food })),           // seated: confirmed
    party(2, yes(2, { unconfirmed: true })),                   // seated, extra not confirmed: has E10 already
    party(3, yes(3, { optedOut: true })),                      // asked us to stop
    party(4, yes(4, { goodbye: true })),                       // got the last email
    party(5, yes(5, { heldBack: true })),                      // held back
    party(6, yes(6, { undelivered: true })),                   // the invitation never arrived
    party(7, { answer: "no", replied: true }),                 // declined
    party(8),                                                  // silent
    party(9, yes(9, { extras: 3 })),                           // does not fit: waitlist
  ], { ...event, capacity: 10 });
  assert.deepEqual(result.results.map((r) => r.status),
    ["ATTENDING", "ATTENDING", "ATTENDING", "ATTENDING", "ATTENDING", "ATTENDING", "DECLINED", "NO_REPLY", "WAITLISTED"]);
  const mail = kinds(result.emails.filter((e) => e.to === "guest"));
  assert.deepEqual(mail, ["E5:10", "E10:3", "E15:2"]); // waitlist notice, extra not confirmed, then the confirmation
  const confirmed = result.emails.find((e) => e.kind === "E15")!;
  assert.equal(confirmed.email.subject, "[EV-01] Seat confirmed: Dinner");
  assert.equal(confirmed.email.text, `Hi Guest 1,

Your seat is confirmed. We look forward to seeing you at Dinner.

Seats confirmed for you: 2 (you and 1 guest)
Food preference: Vegetarian (1)
Allergies: Nut allergy (1)

Replies have closed. If anything is wrong or changes, please let the host know directly.

Warm regards,
The Basil & Brass team`);
  // The report itself is unchanged by any of this.
  assert.equal(result.emails.find((e) => e.kind === "E6")!.email.text, result.report);
});
