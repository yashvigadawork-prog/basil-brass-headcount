// Every email subject starts with the event ID and says what the reader needs to do. No network, no database.
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkReport, escalation, extraNotConfirmed, fileErrors, finalReport, guestEmail, seatConfirmed, waitlisted, type GuestFacts, type GuestKind } from "../src/lib/emails.ts";

const facts: GuestFacts = {
  eventId: "EV-01", eventName: "Founders' Dinner", guestName: "Asha", closes: new Date("2026-12-01T11:02:00Z"),
  extras: 1, unconfirmed: false, coming: true, optedOut: false, dietary: [],
};

test("guest email subjects", () => {
  const expected: Record<GuestKind, string> = {
    E1: "Invitation: Founders' Dinner. Please reply",
    E2: "Reminder: please reply about Founders' Dinner",
    E3: "Last reminder: please reply about Founders' Dinner",
    E4a: "Action needed: are you coming?",
    E4b: "Action needed: how many guests?",
    E11: "Confirmation pending: please check your details",
    E12: "We have noted your reply",
    E13: "Replies have closed",
    E14: "Your details are updated. Please check them",
  };
  for (const [kind, subject] of Object.entries(expected)) {
    assert.equal(guestEmail(kind as GuestKind, facts).subject, `[EV-01] ${subject}`, kind);
  }
});

test("waitlist, extra-guest and host email subjects; the report and the VIP alert stay exactly as the assignment says", () => {
  const event = { eventId: "EV-01", eventName: "Founders' Dinner" };
  const party = { name: "Asha", extras: 1, unconfirmed: true };
  assert.equal(waitlisted(event, party).subject, "[EV-01] You are on the waitlist");
  assert.equal(extraNotConfirmed(event, party).subject, "[EV-01] Your extra guest is not confirmed");
  assert.equal(seatConfirmed(event, { name: "Asha", extras: 0, dietary: [] }).subject, "[EV-01] Seat confirmed: Founders' Dinner");
  assert.equal(fileErrors("EV-01", []).subject, "[EV-01] Action needed: file could not be used");
  assert.equal(checkReport("EV-01", [], true).subject, "[EV-01] Action needed: please check the report");
  assert.equal(finalReport("EV-01", "x").subject, "[EV-01] Final headcount");
  assert.equal(escalation("EV-01", { id: "G004", name: "Priya", email: "p@x.in" }, "silent").subject, "[EV-01] ESCALATION [G004]");
});
