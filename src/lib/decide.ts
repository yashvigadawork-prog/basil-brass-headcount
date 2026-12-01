// Code decides what a reading changes and which email follows (build spec 2.5 and 3.3). No AI, no database.
import { isNonAnswer, type Reading } from "./reading.ts";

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

export function decide(before: GuestState, reading: Reading, receivedAt: string, clarificationUsed: boolean): Decision {
  const { attendance, extra_guests: extra, dietary, opt_out: optOut } = reading;
  // A first reply always counts, even if it says nothing about coming (M23, M24).
  const informative = before.answer === null || attendance !== "not_mentioned" || extra.status !== "not_mentioned" ||
    dietary.status !== "not_mentioned" || optOut;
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
  } else if (before.unconfirmed && !state.unconfirmed) {
    // Someone possible was settled: their food needs count if they are coming, and go if they are not.
    state.dietary = state.extras > before.extras
      ? before.dietary.map((d) => ({ ...d, forUnconfirmed: false }))
      : before.dietary.filter((d) => !d.forUnconfirmed);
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
