// Food needs and allergies, and what the host is asked to check. No network, no database.
import { test } from "node:test";
import assert from "node:assert/strict";
import { allergyWords, isAllergy } from "../src/lib/allergy.ts";
import { changesSomething, checks, decide, keepAllergies, NOBODY, type GuestState } from "../src/lib/decide.ts";
import { guestEmail, type GuestFacts } from "../src/lib/emails.ts";
import { lastAsked } from "../src/lib/read-pending.ts";
import { parseReading, UNREADABLE, type Reading } from "../src/lib/reading.ts";
import { needsYou, room, type GuestView } from "../src/lib/room.ts";
import type { RunView } from "../src/lib/runs.ts";

const AT = "2026-12-01T10:00:00.000Z";
const need = (label: string, people = 1, forUnconfirmed = false) => ({ label, people, forUnconfirmed });
const stated = (...labels: string[]): Reading["dietary"] =>
  ({ status: "stated", items: labels.map((label) => ({ label, people: 1, for_unconfirmed: false })) });
const reading = (over: Partial<Reading> = {}): Reading => ({
  auto_reply: false, attendance: "not_mentioned", opt_out: false, note_for_host: "",
  extra_guests: { status: "not_mentioned", confirmed: 0, unconfirmed: false },
  dietary: { status: "not_mentioned", items: [] }, ...over,
});
const extras = (n: number): Reading["extra_guests"] => ({ status: "stated", confirmed: n, unconfirmed: false });
const coming = (over: Partial<GuestState> = {}): GuestState => ({ ...NOBODY, answer: "yes", firstYesAt: AT, ...over });
const after = (before: GuestState, r: Reading) => decide(before, r, AT, false);

test("an emoji or unreadable reply never undoes a clear yes or no, and the host is asked to check", () => {
  for (const before of [coming({ extras: 1 }), { ...NOBODY, answer: "no" } as GuestState]) {
    const next = after(before, UNREADABLE);
    assert.deepEqual([next.state.answer, next.state.extras, next.informative, next.ask, next.goodbye],
      [before.answer, before.extras, false, null, false]);
    assert.match(checks(before, next.state, UNREADABLE).join(), /could not be read, so their earlier answer was kept/);
  }
  // With no clear answer yet it is still asked about (M24).
  assert.equal(after(NOBODY, UNREADABLE).ask, "E4a");
});

test("a yes that really becomes unsure is followed, and flagged", () => {
  const r = reading({ attendance: "unclear" });
  const next = after(coming(), r);
  assert.equal(next.state.answer, "unclear");
  assert.match(checks(coming(), next.state, r).join(), /yes became unclear/);
});

test("the AI is always told the food already recorded, so a new message can add to it", () => {
  const state = { largePending: null, extras: 0, dietary: [need("Nut allergy")] };
  for (const sent of [[{ kind: "E1" }], [{ kind: "E1" }, { kind: "E11" }], [{ kind: "E1" }, { kind: "E4a" }],
    [{ kind: "E1" }, { kind: "E2" }, { kind: "E4b" }]]) {
    assert.match(lastAsked(sent, state), /Nut allergy for 1[\s\S]*keeping each recorded one/, JSON.stringify(sent));
  }
  assert.match(lastAsked([{ kind: "E1" }], { ...state, dietary: [need("Jain", 1, true)] }),
    /Jain for 1 \(a guest not yet confirmed\)/);
  assert.doesNotMatch(lastAsked([{ kind: "E1" }], { ...state, dietary: [] }), /recorded/);
});

test("the host is warned when an allergy leaves or shrinks on the food list", () => {
  const before = coming({ dietary: [need("Nut allergy"), need("Vegetarian")] });
  const gone = reading({ dietary: stated("Vegetarian") });
  assert.match(checks(before, after(before, gone).state, gone).join(), /Removed or reduced on their food list: Nut allergy\./);
  const none = reading({ dietary: { status: "none", items: [] } });
  assert.match(checks(before, after(before, none).state, none).join(), /Nut allergy/);
  const two = coming({ extras: 1, dietary: [need("Peanut allergy", 2)] });
  const one = reading({ dietary: stated("Peanut allergy") });
  assert.match(checks(two, after(two, one).state, one).join(), /Peanut allergy/);
  // Nothing to warn about: it is still listed, or they are no longer coming.
  const added = reading({ dietary: stated("Nut allergy", "Vegetarian", "Jain") });
  assert.deepEqual(checks(before, after(before, added).state, added), []);
  const no = reading({ attendance: "no" });
  assert.deepEqual(checks(before, after(before, no).state, no), []);
});

test("fewer guests with an unchanged food list is flagged", () => {
  const before = coming({ extras: 1, dietary: [need("Jain")] });
  const alone = reading({ extra_guests: extras(0) });
  assert.match(checks(before, after(before, alone).state, alone).join(), /bringing fewer people/);
  const restated = reading({ extra_guests: extras(0), dietary: { status: "none", items: [] } });
  assert.deepEqual(checks(before, after(before, restated).state, restated), []);
});

test("long food wording is kept longer and marked; a long list never loses the yes or no", () => {
  const item = (label: string) => ({ label, people: 1, for_unconfirmed: false });
  const base = reading({ attendance: "yes" });
  const severe = "Severe peanut and sesame allergy, even traces are dangerous";
  const kept = parseReading({ ...base, dietary: { status: "stated", items: [item(severe)] } })!;
  assert.deepEqual([kept.dietary.items[0].label, kept.dietary.trimmed], [severe, undefined]);
  const cut = parseReading({ ...base, dietary: { status: "stated", items: [item("x ".repeat(100))] } })!;
  assert.deepEqual([cut.dietary.items[0].label.length, cut.dietary.items[0].label.endsWith("…"), cut.dietary.trimmed],
    [80, true, true]);
  const many = parseReading({ ...base, dietary: { status: "stated", items: Array.from({ length: 25 }, (_, i) => item(`n${i}`)) } })!;
  assert.deepEqual([many.attendance, many.dietary.items.length, many.dietary.trimmed], ["yes", 20, true]);
  assert.match(checks(NOBODY, after(NOBODY, many).state, many).join(), /too long, or there were too many/);
});

test("a late reply is flagged when it could change the order, not when it only says see you", () => {
  for (const r of [reading({ attendance: "no" }), reading({ attendance: "unclear" }), reading({ opt_out: true }),
    reading({ dietary: stated("Nut allergy") }), reading({ extra_guests: extras(2) }), null]) {
    assert.equal(changesSomething(r, 0), true, JSON.stringify(r));
  }
  assert.equal(changesSomething(reading(), 0), false);
  assert.equal(changesSomething(reading({ attendance: "yes", extra_guests: extras(1) }), 1), false);
});

test("allergies are spotted in the guest's own words, without trusting the AI", () => {
  for (const text of ["I have a severe nut allergy, even traces are dangerous", "She is allergic to sesame",
    "I'm lactose intolerant", "I carry an EpiPen", "My son is coeliac", "मुझे मूंगफली से एलर्जी है",
    "Mujhe peanuts se allergy hai", "Not vegetarian, but allergic to prawns",
    "I have a nut allergy. No other allergies.", "not sure yet but I have a nut allergy"]) {
    assert.ok(allergyWords(text), text);
  }
  for (const text of ["Yes, coming. No allergies.", "No dietary requirements or allergies", "Allergies: none",
    "We are not allergic to anything", "No known food allergies", "> dietary requirements or allergies?\nYes!", "See you"]) {
    assert.equal(allergyWords(text), null, text);
  }
  const long = `${"Hello there. ".repeat(40)}I am allergic to walnuts, please keep them away. ${"Bye. ".repeat(40)}`;
  assert.match(allergyWords(long)!, /^….*allergic to walnuts, please keep them away.*…$/);
  assert.ok(isAllergy("Peanut allergy") && !isAllergy("Vegetarian"));
});

const guest = (n: number, over: Partial<GuestView> = {}): GuestView => ({
  id: `G00${n}`, name: `Guest ${n}`, email: `g${n}@acme.com`, vip: false, testAddress: false, heldBack: false,
  bounced: false, answer: null, optedOut: false, extras: 0, unconfirmed: false, hostNote: null, sent: [], received: [],
  result: null, seats: null, dietary: [], firstYesAt: null, goodbye: false, invitationFailed: false, ...over,
});
const heard = (text: string, outcome: string | null = null): GuestView["received"][number] =>
  ({ kind: "reply", at: AT, from: "g@acme.com", text, note: null, addedByHost: false, outcome, pending: false });
const run = (guests: GuestView[]): RunView => ({
  eventId: "EV-01", eventName: "Dinner", capacity: 9, windowMinutes: 8, stage: "done", startedAt: null,
  closesAt: null, replacedBy: null, emailProblem: null, unsent: false, report: null, hostEmails: [],
  canAddReply: false, otherRunActive: false, strangers: [], watchingLate: true, guests,
});

test("Needs you shows checks and allergy words for people who may come, and not for those who will not", () => {
  const view = run([
    guest(1, { result: "ATTENDING", seats: 1, answer: "yes", received: [
      heard("Yes! I have a severe nut allergy, even traces are dangerous.", "Coming, 0 extra guests"),
      heard("Sorry, can't make it now", "Arrived after the list closed. Not counted.\nCheck: This came after the report.")] }),
    guest(2, { result: "ATTENDING", seats: 1, answer: "yes", dietary: [need("Egg allergy")], received: [heard("Yes, no eggs for me")] }),
    guest(3, { result: "DECLINED", seats: 0, answer: "no", received: [heard("Can't come. I'm allergic to nuts anyway.")] }),
  ]);
  const needs = needsYou(view, room(view), 0);
  assert.deepEqual(needs.map((n) => n.key), ["check-G001-1", "allergy-G001", "allergy-G002"]);
  assert.match(needs[0].text, /came after the report\. Their words: “Sorry, can't make it now”/);
  assert.match(needs[1].text, /even traces are dangerous/);
  assert.match(needs[2].text, /noted as Egg allergy/);
});

test("guest emails list the food choices and ask about allergies as a separate question", () => {
  const facts: GuestFacts = {
    eventId: "EV-01", eventName: "Dinner", guestName: "Neha", closes: new Date("2026-12-01T11:02:00Z"),
    extras: 1, unconfirmed: false, coming: true, optedOut: false, dietary: [],
  };
  for (const kind of ["E1", "E2", "E3", "E4a", "E4b"] as const) {
    assert.match(guestEmail(kind, facts).text, /food allerg/i, kind);
  }
  // The invitation and both reminders list the choices, then ask about allergies as a separate question.
  for (const kind of ["E1", "E2", "E3"] as const) {
    assert.match(guestEmail(kind, facts).text,
      /3\. What food does each person prefer\? Vegetarian, Non-vegetarian, Vegan, Jain, Eggetarian \(vegetarian plus eggs\), or something else \(for example Halal\)\.\n4\. Does anyone have a food allergy, such as nuts, shellfish, gluten or dairy\? If not, please write "None"\./, kind);
  }
  for (const kind of ["E11", "E14"] as const) assert.match(guestEmail(kind, facts).text, /\nAllergies: /, kind);
});

test("when a possible person is confirmed, their food counts even if the AI still marks it unconfirmed", () => {
  const before = coming({ unconfirmed: true, dietary: [need("Jain", 1, true)] });
  const repeated = reading({ extra_guests: extras(1),
    dietary: { status: "stated", items: [{ label: "Jain", people: 1, for_unconfirmed: true }] } });
  assert.deepEqual(after(before, repeated).state.dietary, [need("Jain")]);
  // If it is dropped instead, the host is told.
  const dropped = reading({ extra_guests: extras(1), dietary: { status: "none", items: [] } });
  assert.match(checks(before, after(before, dropped).state, dropped).join(), /Jain/);
  // If that person is not coming, their food goes without any warning.
  const alone = reading({ extra_guests: extras(0) });
  assert.deepEqual([after(before, alone).state.dietary, checks(before, after(before, alone).state, alone)], [[], []]);
});

test("a message that never speaks of an allergy cannot remove it, whatever the AI returns", () => {
  const before = coming({ dietary: [need("Nut allergy")] });
  const forgot = reading({ dietary: stated("Vegetarian") }); // the AI left the allergy off
  for (const reply of ["I'm also vegetarian", "Yes, I'm in, just me", "Vegetarian please, see you"]) {
    const kept = keepAllergies(forgot, before, reply);
    assert.deepEqual(after(before, kept).state.dietary, [need("Vegetarian"), need("Nut allergy")], reply);
  }
  const none = reading({ dietary: { status: "none", items: [] } });
  assert.equal(after(before, keepAllergies(none, before, "Just a salad for me")).state.dietary.length, 1);
  // A guest can still correct or remove it by saying so, and the host is then told.
  for (const reply of ["It's sesame I'm allergic to", "I can eat nuts after all", "No dietary requirements", "I have none now"]) {
    assert.equal(keepAllergies(forgot, before, reply), forgot, reply);
    assert.match(checks(before, after(before, forgot).state, forgot).join(), /Nut allergy/);
  }
  // With the allergy kept, a smaller party is still flagged.
  const two = coming({ extras: 1, dietary: [need("Nut allergy")] });
  const left = keepAllergies(reading({ extra_guests: extras(0), dietary: stated("Vegetarian") }), two, "Only me now, vegetarian");
  assert.equal(after(two, left).state.dietary.length, 2);
});

test("allergy words are spotted even when misspelled, and ordinary words are left alone", () => {
  for (const word of ["alergy", "allergey", "allegry", "allrgy", "aleergy", "elergy", "alergic", "lactose intolrant",
    "lactose intolerent", "intolerence", "coeliak", "celiak", "epi pen", "EPI-PEN", "anaphalaxis", "NUT ALLERGY"]) {
    assert.ok(allergyWords(`Yes, I have ${word}`), word);
  }
  for (const text of ["See you at the valley road, near the alley", "It will be a great evening", "Energy is high",
    "I am vegetarian", "Looking forward to the celebration"]) {
    assert.equal(allergyWords(text), null, text);
  }
  // The right spot is shown even when the word is misspelled.
  assert.match(allergyWords(`${"Hello there. ".repeat(40)}my son has an alegry to walnuts ${"Bye. ".repeat(40)}`)!, /alegry to walnuts/);
});

test('"no other allergies" leaves the allergies already named', () => {
  const before = coming({ dietary: [need("Nut allergy")] });
  const forgot = reading({ dietary: stated("Vegetarian") });
  for (const reply of ["Vegetarian, no other allergies", "Veg. No more allergies", "vegetarian, no additional allergies"]) {
    assert.deepEqual(after(before, keepAllergies(forgot, before, reply)).state.dietary, [need("Vegetarian"), need("Nut allergy")], reply);
  }
  // Saying there are none at all still lets it go, and the host is told.
  assert.equal(keepAllergies(forgot, before, "Vegetarian, no allergies"), forgot);
});
