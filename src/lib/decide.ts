// Code decides what a reading changes and which email follows (build spec 2.5 and 3.3). No AI, no database.
import { isAllergy } from "./allergy.ts";
import { isNonAnswer, UNREADABLE, type Reading } from "./reading.ts";

export const MAX_EXTRAS = 10; // N: more than this is asked about before it is accepted

export type Dietary = { label: string; people: number; forUnconfirmed: boolean };
export type GuestState = {
  answer: "yes" | "no" | "unclear" | null;
  optedOut: boolean;
  extras: number;
  unconfirmed: boolean;
  largePending: number | null;
  dietary: Dietary[];
  firstYesAt: string | null;
  hostNote: string;
};

export const NOBODY: GuestState = {
  answer: null, optedOut: false, extras: 0, unconfirmed: false, largePending: null,
  dietary: [], firstYesAt: null, hostNote: "",
};

export type Decision = {
  state: GuestState;
  /** false for "Thanks!" after an answer: nothing changes and nothing is sent (M36). */
  informative: boolean;
  /** At most one of these three is set. The caller keeps each to once per guest. */
  ask: "E4a" | "E4b" | null;
  thank: boolean;
  goodbye: boolean;
};

const isClear = (answer: GuestState["answer"]) => answer === "yes" || answer === "no";

// Words a message needs before it may take a recorded allergy away without naming it.
const TAKES_AWAY = /\b(none|nothing|no longer|any ?more|restrictions?|requirements?|dietary|eats? (everything|anything))\b/i;
const GENERIC = ["allergy", "intolerance", "free", "food"];

/**
 * A message that never speaks of an allergy cannot remove it, whatever the AI sends back. The AI is asked to
 * repeat the recorded list, and this holds even when it does not.
 */
export function keepAllergies(reading: Reading, before: GuestState, reply: string): Reading {
  // "No other allergies" leaves the ones already named, so those words do not open the door to removing any.
  const said = reply.toLowerCase().replace(/\bno (other|more|further|additional|new)\s+(food\s+)?\p{L}*/gu, " ");
  if (reading.dietary.status === "not_mentioned" || isAllergy(said) || TAKES_AWAY.test(said)) return reading;
  const listed = new Set(reading.dietary.items.map((i) => i.label.toLowerCase()));
  const dropped = before.dietary.filter((d) => isAllergy(d.label) && !listed.has(d.label.toLowerCase()) &&
    !d.label.toLowerCase().split(/[^\p{L}]+/u).some((word) => word.length > 2 && !GENERIC.includes(word) && said.includes(word)));
  if (dropped.length === 0) return reading;
  return {
    ...reading,
    dietary: {
      ...reading.dietary, status: "stated",
      items: [...reading.dietary.items,
        ...dropped.map((d) => ({ label: d.label, people: d.people, for_unconfirmed: d.forUnconfirmed }))],
    },
  };
}

const foodList = (list: Dietary[]) => list.map((d) => `${d.label.toLowerCase()}:${d.people}`).sort().join();

/** What the host should look at after a reply, in case the count or the food list is now wrong. */
export function checks(before: GuestState, after: GuestState, reading: Reading): string[] {
  const found: string[] = [];
  if (reading === UNREADABLE && isClear(before.answer)) {
    found.push("This reply could not be read, so their earlier answer was kept.");
  }
  if (before.answer === "yes" && after.answer === "unclear") found.push("Their yes became unclear after this reply.");
  if (after.answer === "no") return found; // food only matters for someone who may come
  const now = new Map<string, number>();
  for (const d of after.dietary) now.set(d.label.toLowerCase(), (now.get(d.label.toLowerCase()) ?? 0) + d.people);
  const joined = after.extras > before.extras; // a possible person is now coming, so their needs count too
  const lost = before.dietary.filter((d) =>
    (!d.forUnconfirmed || joined) && (isAllergy(d.label) || (d.forUnconfirmed && joined)) &&
    (now.get(d.label.toLowerCase()) ?? 0) < d.people);
  if (lost.length) found.push(`Removed or reduced on their food list: ${lost.map((d) => d.label).join(", ")}.`);
  if (after.extras < before.extras && after.dietary.length > 0 && foodList(after.dietary) === foodList(before.dietary)) {
    found.push("They are bringing fewer people, but their food list did not change. Check whose needs these are.");
  }
  if (reading.dietary.trimmed) found.push("Some food wording was too long, or there were too many items, to keep in full.");
  return found;
}

/** Whether a reply sent after the report could change what the host orders. null: it was not read. */
export function changesSomething(reading: Reading | null, extras: number) {
  if (!reading) return true;
  const { attendance, extra_guests: extra, dietary, opt_out: optOut } = reading;
  return attendance === "no" || attendance === "unclear" || optOut || dietary.status !== "not_mentioned" ||
    extra.unconfirmed || extra.status === "unclear" || (extra.status === "stated" && extra.confirmed !== extras);
}

export function decide(before: GuestState, reading: Reading, receivedAt: string, clarificationUsed: boolean): Decision {
  const { attendance, extra_guests: extra, dietary, opt_out: optOut } = reading;
  // An emoji, or a reply the AI could not read, must never undo a clear yes or no.
  const keepAnswer = reading === UNREADABLE && isClear(before.answer);
  // A first reply always counts, even if it says nothing about coming (M23, M24).
  const informative = !keepAnswer && (before.answer === null || attendance !== "not_mentioned" ||
    extra.status !== "not_mentioned" || dietary.status !== "not_mentioned" || optOut);
  const state: GuestState = { ...before, hostNote: reading.note_for_host || before.hostNote };

  if (!informative) {
    return { state, informative, ask: null, thank: false, goodbye: false };
  }

  if (attendance !== "not_mentioned") state.answer = attendance; // G: latest wins
  else if (state.answer === null) state.answer = "unclear"; // M23, M24: a first reply that does not say

  if (extra.status !== "not_mentioned") {
    // "Maybe one more" does not take back people already confirmed.
    let extras = extra.status === "unclear" && extra.confirmed === 0 ? before.extras : extra.confirmed;
    let unconfirmed = extra.unconfirmed || extra.status === "unclear";
    state.largePending = null;
    if (extras > MAX_EXTRAS && before.largePending !== extras) {
      state.largePending = extras;
      extras = before.extras;
      unconfirmed = true;
    }
    state.extras = extras;
    state.unconfirmed = unconfirmed;
  }
  if (state.answer === "no") Object.assign(state, { extras: 0, unconfirmed: false, largePending: null });

  if (dietary.status === "stated") {
    state.dietary = dietary.items.map((i) => ({ label: i.label, people: i.people, forUnconfirmed: i.for_unconfirmed }));
  } else if (dietary.status === "none") {
    state.dietary = [];
  }
  if (before.unconfirmed && !state.unconfirmed) {
    // Someone possible was settled: their food needs count if they are coming, and go if they are not.
    // Done here whatever the AI sent back, because it may repeat the list still marked as unconfirmed.
    state.dietary = state.extras > before.extras
      ? state.dietary.map((d) => ({ ...d, forUnconfirmed: false }))
      : state.dietary.filter((d) => !d.forUnconfirmed);
  }

  if (optOut) {
    state.optedOut = true;
    if (state.answer !== "yes") state.answer = "no"; // asked to be left alone without a yes
  }

  if (state.answer === "yes") {
    // G: the queue place is the first yes, and is lost only if the party grows beyond what was mentioned.
    const grew = before.answer === "yes" && state.extras > before.extras && !before.unconfirmed;
    if (!before.firstYesAt || grew) state.firstYesAt = receivedAt;
  }

  const goodbye = state.optedOut || state.answer === "no";
  const ask = goodbye || clarificationUsed ? null
    : state.answer === "unclear" ? "E4a" as const
    : state.answer === "yes" && state.unconfirmed ? "E4b" as const
    : null;
  return { state, informative, ask, goodbye, thank: !goodbye && !ask && state.answer === "yes" };
}

/**
 * Whether a reply that arrived after close is answered with "replies have closed". Only someone who is
 * not in the headcount hears it, and never anyone who has said no or asked to be left alone, before or now.
 */
export function tellClosed(
  guest: { result: string | null; answer: GuestState["answer"]; optedOut: boolean; mayEmail: boolean },
  reading: Reading,
) {
  if (isNonAnswer(reading) || reading.attendance === "no" || reading.opt_out) return false;
  if (!guest.mayEmail || guest.optedOut || guest.answer === "no") return false;
  // Someone who said yes is attending or on the waitlist and already knows, so the email would be wrong.
  return guest.result === "NO_REPLY" || (guest.result === "DECLINED" && guest.answer !== "yes");
}

const people = (n: number) => `${n} extra ${n === 1 ? "guest" : "guests"}`;

/** One line for the screen: how the reply was read. */
export function describe(state: GuestState) {
  const answer = state.answer === "yes" ? `Coming, ${people(state.extras)}` : state.answer === "no" ? "Not coming" : "Unclear";
  return [
    answer,
    state.unconfirmed && "an extra guest is not confirmed",
    state.largePending !== null && `${state.largePending} extra guests need confirming`,
    state.optedOut && "asked us to stop emailing",
    state.dietary.length > 0 &&
      `food: ${state.dietary.map((d) => `${d.label} ×${d.people}${d.forUnconfirmed ? " (unconfirmed)" : ""}`).join(", ")}`,
  ].filter(Boolean).join(" · ");
}
