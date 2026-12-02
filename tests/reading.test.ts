// What a reading changes and which email follows, plus the Gemini connection. No network, no database.
import { test } from "node:test";
import assert from "node:assert/strict";
import { AiUnavailable, forAi, geminiReader } from "../src/lib/ai.ts";
import { decide, describe, NOBODY, tellClosed, type GuestState } from "../src/lib/decide.ts";
import { lastAsked, thankYou } from "../src/lib/read-pending.ts";
import { guestEmail, type GuestFacts } from "../src/lib/emails.ts";
import { isNonAnswer, parseReading, UNREADABLE, type Reading } from "../src/lib/reading.ts";

type Over = {
  attendance?: Reading["attendance"]; extra?: [Reading["extra_guests"]["status"], number, boolean?];
  food?: Reading["dietary"]["items"] | "none"; optOut?: boolean; auto?: boolean; note?: string;
};
const reading = ({ attendance = "not_mentioned", extra, food, optOut = false, auto = false, note = "" }: Over = {}): Reading => ({
  auto_reply: auto, attendance, opt_out: optOut, note_for_host: note,
  extra_guests: extra ? { status: extra[0], confirmed: extra[1], unconfirmed: extra[2] ?? false }
    : { status: "not_mentioned", confirmed: 0, unconfirmed: false },
  dietary: food === "none" ? { status: "none", items: [] }
    : food ? { status: "stated", items: food } : { status: "not_mentioned", items: [] },
});
const veg = (people = 1, for_unconfirmed = false) => ({ label: "Vegetarian", people, for_unconfirmed });

/** Applies replies one after another, remembering whether the one question has gone. */
function talk(...replies: Reading[]) {
  let state: GuestState = NOBODY;
  let asked = false;
  const sent: (string | null)[] = [];
  for (const [i, r] of replies.entries()) {
    const next = decide(state, r, new Date(Date.UTC(2026, 11, 1, 10, i)).toISOString(), asked);
    state = next.state;
    const email = !next.informative ? null : next.goodbye ? "E12" : next.ask ?? (next.thank ? "E11" : null);
    asked ||= email?.startsWith("E4") ?? false;
    sent.push(email);
  }
  return { state, sent };
}

test("a clear yes gets one thank-you; thanks afterwards changes nothing (T-18, M36)", () => {
  const { state, sent } = talk(reading({ attendance: "yes", extra: ["stated", 1], food: [veg()] }), reading());
  assert.deepEqual(sent, ["E11", null]);
  assert.deepEqual([state.answer, state.extras], ["yes", 1]);
});

test("a no gets the goodbye (T-19); so does stop emailing me (T-06)", () => {
  assert.deepEqual(talk(reading({ attendance: "no" })).sent, ["E12"]);
  const stop = talk(reading({ optOut: true }));
  assert.deepEqual([stop.sent, stop.state.answer, stop.state.optedOut], [["E12"], "no", true]);
  const coming = talk(reading({ attendance: "yes", optOut: true })); // M27
  assert.deepEqual([coming.sent, coming.state.answer, coming.state.optedOut], [["E12"], "yes", true]);
});

test("maybe is asked about once only (T-04, T-05)", () => {
  assert.deepEqual(talk(reading({ attendance: "unclear" }), reading({ attendance: "unclear" })).sent, ["E4a", null]);
  assert.deepEqual(talk(reading({ attendance: "unclear" }), reading({ attendance: "yes" })).sent, ["E4a", "E11"]);
});

test("a first reply with only a question or food gets the question, and keeps the food (M23, M24)", () => {
  const first = talk(reading({ note: "Asks where the venue is." }));
  assert.deepEqual([first.sent, first.state.answer, first.state.hostNote], [["E4a"], "unclear", "Asks where the venue is."]);
  const food = talk(reading({ food: [veg()] }), reading({ attendance: "yes" }));
  assert.equal(food.state.dietary[0].label, "Vegetarian");
});

test("an unconfirmed extra is asked about; confirming adds them and their food (T-13, T-14)", () => {
  const maybe = reading({ attendance: "yes", extra: ["unclear", 0, true], food: [veg(1, true)] });
  const silent = talk(maybe);
  assert.deepEqual([silent.sent, silent.state.extras, silent.state.unconfirmed], [["E4b"], 0, true]);
  const yes = talk(maybe, reading({ extra: ["stated", 1] }));
  assert.deepEqual([yes.sent, yes.state.extras, yes.state.unconfirmed], [["E4b", "E11"], 1, false]);
  assert.deepEqual(yes.state.dietary, [{ label: "Vegetarian", people: 1, forUnconfirmed: false }]);
  const no = talk(maybe, reading({ extra: ["stated", 0] }));
  assert.deepEqual(no.state.dietary, []);
});

test("more than 10 extras must be said twice (T-17, N)", () => {
  const big = reading({ attendance: "yes", extra: ["stated", 25] });
  const once = talk(big);
  assert.deepEqual([once.sent, once.state.extras, once.state.largePending], [["E4b"], 0, 25]);
  const twice = talk(big, reading({ extra: ["stated", 25] }));
  assert.deepEqual([twice.sent, twice.state.extras, twice.state.largePending], [["E4b", "E11"], 25, null]);
});

test("latest answer wins; the queue place is the first yes unless the party grows (G)", () => {
  const first = new Date(Date.UTC(2026, 11, 1, 10, 0)).toISOString();
  assert.equal(talk(reading({ attendance: "yes" }), reading({ food: "none" })).state.firstYesAt, first);
  assert.notEqual(talk(reading({ attendance: "yes" }), reading({ extra: ["stated", 2] })).state.firstYesAt, first);
  const mentioned = talk(reading({ attendance: "yes", extra: ["unclear", 0, true] }), reading({ extra: ["stated", 1] }));
  assert.equal(mentioned.state.firstYesAt, first);
  const cancelled = talk(reading({ attendance: "yes", extra: ["stated", 2] }), reading({ attendance: "no" }));
  assert.deepEqual([cancelled.state.answer, cancelled.state.extras], ["no", 0]);
});

test("the screen line says how a reply was read", () => {
  const { state } = talk(reading({ attendance: "yes", extra: ["stated", 1], food: [veg(2)] }));
  assert.equal(describe(state), "Coming, 1 extra guest · food: Vegetarian ×2");
});

test("every guest email greets by name and starts its subject with the event ID", () => {
  const facts: GuestFacts = {
    eventId: "EV-01", eventName: "Dinner", guestName: "Neha", closes: new Date("2026-12-01T11:02:00Z"),
    extras: 1, unconfirmed: true, coming: true, optedOut: false, dietary: [],
  };
  for (const kind of ["E1", "E4a", "E4b", "E11", "E12"] as const) {
    const email = guestEmail(kind, facts);
    assert.match(email.subject, /^\[EV-01\] /, kind);
    assert.match(email.text, /^Hi Neha,\n/, kind);
  }
  assert.match(guestEmail("E4b", facts).text, /Confirmed extra guests so far: 1\./);
  assert.match(guestEmail("E11", facts).text, /Extra guests: 1\nGuests who are not yet confirmed are not included\.\nFood preference/);
  assert.match(guestEmail("E12", { ...facts, coming: false }).text, /will not be joining us for Dinner[\s\S]*last email/);
  assert.match(guestEmail("E12", { ...facts, coming: false, optedOut: true }).text, /noted your request\. This is the last email/);
  assert.match(guestEmail("E12", { ...facts, optedOut: true }).text, /would like to join us[\s\S]*not confirmed yet[\s\S]*last email/);
});

test("the AI answer must have exactly the right shape", () => {
  const good = reading({ attendance: "yes", food: [veg()] });
  assert.deepEqual(parseReading(good), good);
  for (const bad of [null, "yes", {}, { ...good, attendance: "sure" }, { ...good, extra_guests: { ...good.extra_guests, confirmed: -1 } },
    { ...good, extra_guests: { ...good.extra_guests, confirmed: 1.5 } }, { ...good, opt_out: "no" },
    { ...good, dietary: { status: "stated", items: [{ label: "", people: 1, for_unconfirmed: false }] } }]) {
    assert.equal(parseReading(bad), null, JSON.stringify(bad));
  }
});

test("only the guest's words go to the AI: our greeting and addresses are removed (spec 6.7)", () => {
  const out = forAi("> Hi Neha Joshi,\n> You are invited\nYes\nneha.j+x@acme.co.in");
  assert.equal(out, "> You are invited\nYes\n[email]");
});

const answer = (body: unknown) =>
  new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(body) }] } }] }));
function pretend(...replies: (() => Response)[]) {
  const asked: string[] = [];
  const request = (async (url: string) => {
    asked.push(url.split("/models/")[1]);
    return replies[Math.min(asked.length, replies.length) - 1]();
  }) as unknown as typeof fetch;
  return { reader: geminiReader("pretend-key", request), asked };
}

test("a rate limit moves to the backup model; if both fail the reply waits (S7)", async () => {
  const limited = () => new Response("", { status: 429 });
  const good = reading({ attendance: "yes" });
  const backup = pretend(limited, () => answer(good));
  assert.deepEqual(await backup.reader("Yes", "invite"), good);
  assert.deepEqual(backup.asked, ["gemini-3.5-flash-lite:generateContent", "gemini-3.1-flash-lite:generateContent"]);
  await assert.rejects(pretend(limited).reader("Yes", "invite"), AiUnavailable);
});

test("a wrong shape is retried once, then counts as unclear (S8)", async () => {
  const once = pretend(() => answer({ nope: true }), () => answer(reading({ attendance: "no" })));
  assert.equal((await once.reader("No", "invite")).attendance, "no");
  const always = pretend(() => new Response(JSON.stringify({ candidates: [] })));
  assert.deepEqual(await always.reader("No", "invite"), UNREADABLE);
  assert.equal(always.asked.length, 2);
});

test("an automatic message is set aside only when it answers nothing (M6, M6a)", () => {
  assert.equal(isNonAnswer(reading({ auto: true })), true);
  for (const answered of [
    reading({ auto: true, attendance: "yes" }), reading({ auto: true, attendance: "no" }),
    reading({ auto: true, attendance: "unclear" }), reading({ auto: true, extra: ["stated", 1] }),
    reading({ auto: true, optOut: true }), reading({ auto: true, food: [veg()] }), reading(),
  ]) assert.equal(isNonAnswer(answered), false, JSON.stringify(answered));
});

test("a late reply is told replies have closed, but never after a no or a stop, and never to someone counted", () => {
  const silent = { result: "NO_REPLY", answer: null, optedOut: false, mayEmail: true } as const;
  assert.equal(tellClosed(silent, reading({ attendance: "yes" })), true);
  assert.equal(tellClosed(silent, reading({ attendance: "unclear" })), true);
  assert.equal(tellClosed({ ...silent, result: "DECLINED", answer: "unclear" }, reading({ attendance: "yes" })), true);
  for (const late of [reading({ attendance: "no" }), reading({ optOut: true }), reading({ attendance: "yes", optOut: true }), reading({ auto: true })]) {
    assert.equal(tellClosed(silent, late), false, JSON.stringify(late));
  }
  for (const guest of [
    { ...silent, result: "ATTENDING", answer: "yes" as const }, { ...silent, result: "WAITLISTED", answer: "yes" as const },
    { ...silent, result: "DECLINED", answer: "no" as const }, { ...silent, optedOut: true }, { ...silent, mayEmail: false },
  ]) assert.equal(tellClosed(guest, reading({ attendance: "yes" })), false, JSON.stringify(guest));
});

test("the replies-closed email says only that", () => {
  const email = guestEmail("E13", {
    eventId: "EV-01", eventName: "Dinner", guestName: "Neha", closes: new Date(), extras: 0, unconfirmed: false, coming: false, optedOut: false, dietary: [],
  });
  assert.equal(email.subject, "[EV-01] Replies have closed");
  assert.match(email.text, /^Hi Neha,\n\nThank you for your reply\. Replies for Dinner have closed, so you haven't been added to the headcount\.\n\nWarm regards/);
});

test("the thank-you starts with the seat not being confirmed and lists what is noted, split into food and allergies", () => {
  const facts: GuestFacts = {
    eventId: "EV-01", eventName: "Dinner", guestName: "Neha", closes: new Date("2026-12-01T11:02:00Z"),
    extras: 1, unconfirmed: false, coming: true, optedOut: false,
    dietary: [{ label: "Vegetarian", people: 1, forUnconfirmed: false }, { label: "Non-vegetarian", people: 1, forUnconfirmed: false },
      { label: "Nut allergy", people: 1, forUnconfirmed: false }, { label: "Jain", people: 1, forUnconfirmed: true },
      { label: "see www.bad.example.com", people: 1, forUnconfirmed: false }],
  };
  const email = guestEmail("E11", facts);
  assert.equal(email.subject, "[EV-01] Confirmation pending: please check your details");
  assert.equal(email.text, `Hi Neha,

Your seat is not confirmed yet. Please confirm the following details:

Extra guests: 1
Food preference: Vegetarian (1), Non-vegetarian (1)
Allergies: Nut allergy (1)

If anything is missing or wrong, please reply by 1 Dec, 4:32 pm IST. Please cover everyone in your group, and write "None" if there are no allergies.

If there isn't enough room, we will email you once replies close. Thank you for your reply.

Warm regards,
The Basil & Brass team`);
  // Nothing recorded yet, and a solo guest: the same email, saying so.
  assert.match(guestEmail("E11", { ...facts, extras: 0, dietary: [] }).text, /Extra guests: 0\nFood preference: not noted yet\nAllergies: none noted\n/);
});

test("after that thank-you the AI is told what is already recorded, with no names", () => {
  const state = { largePending: null, extras: 1, dietary: [{ label: "Vegetarian", people: 1, forUnconfirmed: false }] };
  const asked = lastAsked([{ kind: "E1" }, { kind: "E11" }], state);
  assert.match(asked, /1 extra guest\. Food needs: Vegetarian for 1\./);
  assert.match(lastAsked([{ kind: "E1" }, { kind: "E11" }], { ...state, extras: 0 }), /0 extra guests\. Food needs: Vegetarian for 1\./);
  assert.match(lastAsked([{ kind: "E1" }], state), /We invited them/);
});

test("a reply after the thank-you with something new is confirmed; a bare thank-you is not", () => {
  const before: GuestState = { ...NOBODY, answer: "yes", extras: 1, firstYesAt: "2026-12-01T10:00:00.000Z" };
  const food = { label: "Vegetarian", people: 1, forUnconfirmed: false };
  const after: GuestState = { ...before, dietary: [food] };
  const told = reading({ food: [{ label: "Vegetarian", people: 1, for_unconfirmed: false }] });
  const thanked = [{ kind: "E11" }];
  const nothing = reading({ attendance: "yes" });
  assert.equal(thankYou([], false, before, before, nothing), "E11");
  assert.equal(thankYou(thanked, false, before, after, told), "E14");
  // "No restrictions at all" changes nothing here, but is still an answer to our question.
  assert.equal(thankYou(thanked, false, before, before, reading({ food: "none" })), "E14");
  assert.equal(thankYou(thanked, false, before, before, nothing), null);
  assert.equal(thankYou(thanked, true, before, before, nothing), "E14"); // still waiting to go, so it is kept

  const facts: GuestFacts = {
    eventId: "EV-01", eventName: "Dinner", guestName: "Neha", closes: new Date("2026-12-01T11:02:00Z"),
    extras: 1, unconfirmed: false, coming: true, optedOut: false,
    dietary: [food, { label: "see www.bad.example.com", people: 1, forUnconfirmed: false }],
  };
  const email = guestEmail("E14", facts);
  assert.equal(email.subject, "[EV-01] Your details are updated. Please check them");
  assert.match(email.text, /^Hi Neha,\n[\s\S]*Extra guests: 1\nFood preference: Vegetarian \(1\)\nAllergies: none noted\n[\s\S]*not confirmed yet/);
  assert.doesNotMatch(email.text, /www/);
  assert.match(guestEmail("E14", { ...facts, dietary: [] }).text, /Food preference: not noted yet\nAllergies: none noted/);
});
