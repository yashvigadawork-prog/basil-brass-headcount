import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { checkFile, isTestAddress, type CheckResult } from "../src/lib/check-file.ts";
import { xlsx, type Cell } from "./xlsx.ts";

const G = ["guest_id", "name", "email", "vip"];
const E = ["event_id", "event_name", "venue_capacity", "host_email", "reminder_gap_minutes", "rsvp_window_minutes"];
const GUEST: Cell[] = ["G001", "Asha Rao", "asha@company.in", "Yes"];
const EVENT: Cell[] = ["EV-01", "Dinner", 3, "host@company.in", 2, 8];

const book = (guests: Cell[][] = [GUEST], event: Cell[][] = [EVENT]) => xlsx({ Guests: [G, ...guests], Event: [E, ...event] });
const run = (bytes: Buffer, name = "list.xlsx", sender?: string) => checkFile(name, bytes, sender);
const messages = (r: CheckResult) => (r.ok ? [] : r.errors.map((e) => e.message));
const guestWith = (column: number, value: Cell) => GUEST.map((v, i) => (i === column ? value : v));
const eventWith = (column: number, value: Cell) => EVENT.map((v, i) => (i === column ? value : v));

async function fails(bytes: Buffer, expected: RegExp, name?: string) {
  const result = await run(bytes, name);
  assert.equal(result.ok, false, `expected failure ${expected}`);
  assert.ok(messages(result).some((m) => expected.test(m)), `${expected} not in ${JSON.stringify(messages(result))}`);
}
async function passes(bytes: Buffer, sender?: string) {
  const result = await run(bytes, "list.xlsx", sender);
  assert.ok(result.ok, JSON.stringify(messages(result)));
  return result;
}

test("the official template passes unchanged, empty workbookProtection included", async () => {
  const result = await passes(readFileSync(new URL("../public/BasilBrass_Input_Template.xlsx", import.meta.url)));
  assert.deepEqual(result.event, { id: "EV-01", name: "Annual Client Dinner", capacity: 60, hostEmail: "host@example.com", reminderGap: 15, window: 45 });
  assert.deepEqual(result.guests, [{ row: 2, id: "G001", name: "Neha Joshi", email: "neha.joshi@example.com", vip: true }]);
  assert.deepEqual(result.warnings, []);
});

test("F2 to F4: wrong type, empty, corrupt, protected, too big", async () => {
  await fails(book(), /not an \.xlsx/, "list.csv");
  await fails(Buffer.from("guest_id,name"), /not an \.xlsx/);
  await fails(Buffer.alloc(0), /empty/);
  await fails(book().subarray(0, 200), /damaged/);
  const ole = (extra: string) => Buffer.concat([Buffer.from("d0cf11e0a1b11ae1", "hex"), Buffer.alloc(600), Buffer.from(extra, "utf16le")]);
  await fails(ole("EncryptedPackage"), /password protected/);
  await fails(ole("Workbook"), /old Excel format/);
  await fails(Buffer.alloc(1024 * 1024 + 1, 1), /over 1 MB/);
  await fails(xlsx({ Guests: [[" ".repeat(21 * 1024 * 1024)]] }), /too large once opened/);
});

test("F5 to F10: sheets and columns", async () => {
  await fails(xlsx({ Guests: [G, GUEST] }), /Sheet "Event" is missing/);
  await fails(xlsx({ Event: [E, EVENT] }), /Sheet "Guests" is missing/);
  await fails(xlsx({ Guests: [["guest_id", "name", "vip"], ["G001", "A", "No"]], Event: [E, EVENT] }), /Column "email" is missing/);
  await fails(xlsx({ Guests: [[...G, "EMAIL "], GUEST], Event: [E, EVENT] }), /"email" appears twice/);
  const result = await passes(xlsx({
    " GUESTS ": [["VIP", "Email ", " Name", "Guest_ID", "Notes"], [], ["No", "a@company.in", "A", 7, "x"], []],
    event: [E, EVENT],
    Extra: [["ignore me"]],
  }));
  assert.deepEqual(result.guests, [{ row: 3, id: "7", name: "A", email: "a@company.in", vip: false }]);
  assert.equal(result.warnings.length, 2);
});

test("F11: a formula with no saved value is an error", async () => {
  await fails(book([guestWith(2, { formula: 'A2&"@x.com"' })]), /Email is missing/);
});

test("F13: empty list and more than 200 guests", async () => {
  await fails(book([]), /Guest list is empty/);
  const many = (n: number) => Array.from({ length: n }, (_, i) => [`G${i}`, `Guest ${i}`, `g${i}@company.in`, "No"]);
  await passes(book(many(200)));
  await fails(book(many(201)), /Too many guests: 201/);
});

test("F14 to F19: guest fields", async () => {
  for (const [column, value, expected] of [
    [0, null, /Guest ID is missing/], [0, "G".repeat(31), /longer than 30/], [0, "G|1", /cannot contain/], [0, "[G1]", /cannot contain/],
    [1, null, /Name is missing/], [1, "n".repeat(81), /longer than 80/], [1, "Win at www.spam.com", /web link/], [1, "see spam.in", /web link/],
    [2, null, /Email is missing/], [2, "Asha <a@b.com>", /one email address/], [2, "a@b.com; c@d.com", /one email address/], [2, "asha@company", /one email address/],
    [3, null, /VIP is blank/], [3, "maybe", /Yes or No/], [3, true, /Yes or No/],
  ] as const) await fails(book([guestWith(column, value)]), expected);
  await fails(book([GUEST, ["g001", "B", "b@company.in", "No"]]), /Guest ID is the same as in row 2/);
  await fails(book([GUEST, ["G002", "B", " ASHA@company.in ", "No"]]), /Email is the same as in row 2/);
  await passes(book([["G001", "Dr. A.K. Rao-D'Souza", " asha+x@company.in ", "yEs"]]));
});

test("F17: the sending address and its aliases are rejected", async () => {
  for (const alias of ["basil.sender@gmail.com", "basilsender+g001@gmail.com", "BasilSender@googlemail.com"]) {
    assert.ok(messages(await run(book([guestWith(2, alias)]), "list.xlsx", "basilsender@gmail.com")).some((m) => /sends the invitations/.test(m)), alias);
  }
  await passes(book([guestWith(2, "other+g001@gmail.com")]), "basilsender@gmail.com");
});

test("F18: only test domains count as test addresses", () => {
  for (const a of ["a@example.com", "a@mail.example.com", "a@x.test", "a@x.invalid"]) assert.ok(isTestAddress(a), a);
  for (const a of ["a@notexample.com", "a@gmail.com", "a@contest.com"]) assert.ok(!isTestAddress(a), a);
});

test("F20 to F27: event fields", async () => {
  await fails(book([GUEST], []), /exactly one row/);
  await fails(book([GUEST], [EVENT, EVENT]), /exactly one row/);
  for (const [column, value, expected] of [
    [0, null, /Event ID is missing/], [0, "E".repeat(21), /longer than 20/], [0, "EV[1]", /brackets/],
    [1, null, /Event name is missing/], [1, "n".repeat(121), /longer than 120/], [1, "http://spam", /web link/],
    [2, 0, /Venue capacity must be/], [2, -1, /Venue capacity must be/], [2, 60.5, /Venue capacity must be/], [2, "sixty", /Venue capacity must be/], [2, 10001, /1 to 10,000/],
    [3, null, /Host email is missing/], [3, "host", /one email address/],
    [4, 0, /Reminder gap must be/], [4, 8, /less than the RSVP window/], [4, 9, /less than the RSVP window/],
    [5, 0, /RSVP window must be/], [5, 10081, /1 to 10,080/],
  ] as const) await fails(book([GUEST], [eventWith(column, value)]), expected);
  assert.equal((await passes(book([GUEST], [eventWith(2, "60")]))).event.capacity, 60);
});

test("F24, F25, F28: small venue, host who is a guest, long window", async () => {
  await passes(book([GUEST, ["G002", "B", "b@company.in", "No"]], [eventWith(2, 1)]));
  await passes(book([GUEST], [eventWith(3, "asha@company.in")]));
  assert.match((await passes(book([GUEST], [eventWith(5, 121)]))).warnings[0], /121 minutes/);
});

test("all errors are reported at once, with sheet, row and column", async () => {
  const result = await run(book([["G001", null, "bad", "x"]], [eventWith(2, 0)]));
  assert.ok(!result.ok);
  assert.deepEqual(result.errors.map((e) => `${e.sheet} ${e.row} ${e.column}`),
    ["Guests 2 name", "Guests 2 email", "Guests 2 vip", "Event 2 venue_capacity"]);
});

test("the host can be emailed only when the event ID and host address are both usable (E8)", async () => {
  const hostOf = async (bytes: Buffer) => {
    const result = await run(bytes);
    assert.equal(result.ok, false);
    return result.ok ? undefined : result.host;
  };
  assert.deepEqual(await hostOf(book([guestWith(2, "")])), { eventId: "EV-01", email: "host@company.in" });
  assert.equal(await hostOf(book([GUEST], [eventWith(3, "not an address")])), undefined);
  assert.equal(await hostOf(book([GUEST], [eventWith(0, "[EV]")])), undefined);
  assert.equal(await hostOf(book([GUEST], [eventWith(0, "")])), undefined);
});

test("F11, F12: a saved formula value and a linked email cell are read as their text", async () => {
  const linked = { formula: 'HYPERLINK("mailto:asha@company.in","asha@company.in")', saved: "asha@company.in" };
  assert.equal((await passes(book([guestWith(2, linked)]))).guests[0].email, "asha@company.in");
});

test("a file with shared text and styles, as Excel saves it, reads the same", async () => {
  const bytes = xlsx({ Guests: [G, GUEST, ["G002", "  हर्ष  Patil ", "harsh@company.in", " NO "]], Event: [E, EVENT] }, { shared: true });
  const result = await passes(bytes);
  assert.deepEqual(result.guests.map((g) => [g.id, g.name, g.email, g.vip]),
    [["G001", "Asha Rao", "asha@company.in", true], ["G002", "हर्ष Patil", "harsh@company.in", false]]);
  assert.equal(result.event.capacity, 3);
});

test("invisible characters pasted into cells are removed before checking and sending", async () => {
  const result = await passes(book([guestWith(2, "\u200Basha@company.in\uFEFF")], [eventWith(3, "host@company\u200B.in")]));
  assert.deepEqual([result.guests[0].email, result.event.hostEmail], ["asha@company.in", "host@company.in"]);
});

test("a likely typo in an email domain is warned about, not refused", async () => {
  const result = await passes(book([GUEST, ["G002", "Ravi Shah", "ravi@gmial.com", "No"], ["G003", "Kiran", "kiran@gmail.com", "No"]],
    [eventWith(3, "host@hotmail.con")]));
  assert.deepEqual(result.warnings, [
    'Guests, row 3: "gmial.com" may be a typo for gmail.com. Check ravi@gmial.com before you start.',
    'Event: "hotmail.con" may be a typo for hotmail.com. The report would not reach the host.',
  ]);
});
