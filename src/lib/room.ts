// What the event screen shows: who is in which group, how full the room is and what needs the host
// (build spec 2.2, 5.1 and 5.4). Plain code over the data the page already has.
import { allergyWords, excerpt, isAllergy } from "./allergy.ts";
import { allocate, foodTotals } from "./rules.ts";
import type { RunView } from "./runs.ts";

export const MAX_SEATS_DRAWN = 150; // above this the screen shows a count and a bar

export type GuestView = RunView["guests"][number];
export type Group = "coming" | "waitlist" | "waiting" | "notComing";
export type Seat = "vip" | "guest" | "empty";

const size = (g: GuestView) => g.extras + 1;

/** Until the list closes this shows who would be seated if it closed now, using the same seat rule. */
export function room(run: Pick<RunView, "capacity" | "stage" | "guests">) {
  const final = run.stage === "done";
  const parties = run.guests
    .map((guest, fileRow) => ({
      guest, fileRow, vip: guest.vip, firstYesAt: guest.firstYesAt, size: final ? (guest.seats ?? 0) : size(guest),
    }))
    .filter((p) => (final ? p.guest.result === "ATTENDING" : p.guest.answer === "yes"));
  // At close the result is already decided. Allocating the seated ones again only puts them in seat order.
  const seated = [...allocate(parties, run.capacity)];
  const order = new Set(seated.map((p) => p.guest));

  const group = (g: GuestView): Group => {
    if (final) {
      return g.result === "ATTENDING" ? "coming" : g.result === "WAITLISTED" ? "waitlist" : "notComing";
    }
    if (g.answer === "yes") return order.has(g) ? "coming" : "waitlist";
    return g.answer === "no" || g.optedOut || g.heldBack ? "notComing" : "waiting";
  };

  const filled = seated.reduce((sum, p) => sum + p.size, 0);
  const seats: Seat[] = run.capacity > MAX_SEATS_DRAWN ? [] : [
    ...seated.flatMap((p) => Array<Seat>(p.size).fill(p.vip ? "vip" : "guest")),
    ...Array<Seat>(Math.max(0, run.capacity - filled)).fill("empty"),
  ];
  const waitlist = run.guests.filter((g) => group(g) === "waitlist");
  const food = foodTotals(seated.map((p) => ({ party: { dietary: p.guest.dietary }, seats: p.size })));
  const summary = `${filled} of ${run.capacity} ${run.capacity === 1 ? "seat" : "seats"} filled, ${
    waitlist.length} ${waitlist.length === 1 ? "party" : "parties"} waitlisted`;
  return { final, group, filled, seats, waitlist, food, summary };
}

export type Need = { key: string; text: string };

const CHECK = "Check: ";

/** What this guest wrote about an allergy, in their own words. null when nothing suggests one. */
export function allergyNote(g: Pick<GuestView, "received" | "dietary">) {
  const said = [...new Set(g.received.filter((m) => m.kind === "reply")
    .flatMap((m) => allergyWords(m.text ?? "") ?? []))];
  if (said.length) return said.map((words) => `“${words}”`).join(" and ");
  const noted = g.dietary.filter((d) => isAllergy(d.label)).map((d) => d.label);
  return noted.length ? `noted as ${noted.join(", ")}. Open their replies to see their words.` : null;
}

/** The "Needs you" list: only things the host has to act on. */
export function needsYou(run: RunView, state: ReturnType<typeof room>, now: number): Need[] {
  const needs: Need[] = [];
  const add = (key: string, text: string) => needs.push({ key, text });
  if (run.emailProblem) add("email", `Email is waiting. ${run.emailProblem}`);
  const stuck = run.guests.flatMap((g) => g.received)
    .filter((m) => m.pending && now - Date.parse(m.at) > 90_000).length;
  if (stuck) add("ai", `Replies not read yet: ${stuck}. Use Check for replies.`);
  const unknown = new Map(run.strangers.map((s) => [s.from, s.maybe]));
  for (const [from, maybe] of [...unknown].slice(0, 5)) {
    add(`stranger-${from}`, `An email from ${from}, which is not on the guest list, may be a reply${
      maybe ? ` from ${maybe} (the sender’s name matches)` : " about this event"}. It was not opened or counted. Check it in the sending Gmail, then use Add a reply.`);
  }
  if (run.otherRunActive) {
    add("other", `Another event with the ID ${run.eventId} is also running, so guests may get two sets of emails.`);
  }
  for (const g of run.guests) {
    const who = `${g.id} ${g.name}`;
    const waitlisted = state.group(g) === "waitlist";
    if (g.vip && waitlisted) {
      add(`vip-wait-${g.id}`, `${who} is a VIP and ${state.final ? "is" : "would be"} on the waitlist.`);
    }
    if (g.vip && state.final && g.result === "NO_REPLY") {
      add(`vip-silent-${g.id}`, `${who} is a VIP and did not reply. Decide whether to contact them.`);
    }
    if (g.bounced || g.invitationFailed) add(`bounce-${g.id}`, `The email to ${who} could not be delivered: ${g.email}`);
    if (g.goodbye && (waitlisted || g.unconfirmed)) {
      add(`silent-${g.id}`, `${who} ${waitlisted ? "is on the waitlist" : "has an unconfirmed extra guest"}. We will not email them again, so tell them yourself.`);
    }
    g.received.forEach((m, i) => {
      const found = (m.outcome ?? "").split("\n").filter((l) => l.startsWith(CHECK)).map((l) => l.slice(CHECK.length));
      if (found.length) {
        add(`check-${g.id}-${i}`, `${who}: ${found.join(" ")} Their words: “${excerpt(m.text ?? "")}”`);
      }
    });
    const allergy = state.group(g) === "notComing" ? null : allergyNote(g);
    if (allergy) add(`allergy-${g.id}`, `${who} mentioned an allergy: ${allergy} Check how serious it is before ordering food.`);
    if (g.hostNote) {
      add(`note-${g.id}`, `${who}: ${g.hostNote}${g.optedOut ? " They asked to be left alone." : ` Reply to the guest yourself: ${g.email}`}`);
    }
  }
  return needs;
}
