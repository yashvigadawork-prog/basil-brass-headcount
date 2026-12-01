// What the event screen shows. No network, no database.
import { test } from "node:test";
import assert from "node:assert/strict";
import { needsYou, room, type GuestView } from "../src/lib/room.ts";
import type { RunView } from "../src/lib/runs.ts";

const guest = (n: number, over: Partial<GuestView> = {}): GuestView => ({
  id: `G00${n}`, name: `Guest ${n}`, email: `g${n}@acme.com`, vip: false, testAddress: false, heldBack: false,
  bounced: false, answer: null, optedOut: false, extras: 0, unconfirmed: false, hostNote: null, sent: [], received: [],
  result: null, seats: null, dietary: [], firstYesAt: null, goodbye: false, invitationFailed: false, ...over,
});
const yes = (minute: number, over: Partial<GuestView> = {}): Partial<GuestView> =>
  ({ answer: "yes", firstYesAt: `2026-12-01T10:0${minute}:00.000Z`, ...over });
const run = (guests: GuestView[], over: Partial<RunView> = {}): RunView => ({
  eventId: "EV-01", eventName: "Dinner", capacity: 3, windowMinutes: 8, stage: "collecting", startedAt: null,
  closesAt: null, replacedBy: null, emailProblem: null, unsent: false, report: null, hostEmails: [],
  canAddReply: true, otherRunActive: false, strangers: [], watchingLate: false, guests, ...over,
});

test("before close the seats show who would sit if it closed now, VIPs first", () => {
  const guests = [guest(1, yes(1, { extras: 1 })), guest(2, yes(2)), guest(3, yes(3, { vip: true })), guest(4),
    guest(5, { answer: "no" }), guest(6, { answer: "unclear" }), guest(7, { heldBack: true })];
  const state = room(run(guests));
  assert.deepEqual(state.seats, ["vip", "guest", "guest"]);
  assert.equal(state.summary, "3 of 3 seats filled, 1 party waitlisted");
  assert.deepEqual(guests.map(state.group),
    ["coming", "waitlist", "coming", "waiting", "notComing", "waiting", "notComing"]);
});

test("empty seats are drawn, food counts only the seated, and a big room is not drawn seat by seat", () => {
  const veg = [{ label: "Vegetarian", people: 2, forUnconfirmed: false }];
  const state = room(run([guest(1, yes(1, { extras: 1, dietary: veg })), guest(2, yes(2, { extras: 5, dietary: veg }))]));
  assert.deepEqual(state.seats, ["guest", "guest", "empty"]);
  assert.deepEqual(state.food, [{ label: "Vegetarian", people: 2 }]);
  const big = room(run([guest(1, yes(1))], { capacity: 151 }));
  assert.deepEqual([big.seats.length, big.filled], [0, 1]);
});

test("after close the screen follows the final results", () => {
  const guests = [guest(1, { result: "ATTENDING", seats: 2, answer: "yes" }),
    guest(2, { result: "WAITLISTED", seats: 0, answer: "yes" }), guest(3, { result: "NO_REPLY", seats: 0, vip: true })];
  const state = room(run(guests, { stage: "done" }));
  assert.deepEqual(guests.map(state.group), ["coming", "waitlist", "notComing"]);
  assert.equal(state.filled, 2);
  assert.deepEqual(needsYou(run(guests, { stage: "done" }), state, 0).map((n) => n.key), ["vip-silent-G003"]);
});

test("Needs you lists only what the host must act on", () => {
  const guests = [
    guest(1, yes(1, { extras: 2 })),
    guest(2, yes(2, { vip: false, goodbye: true, optedOut: true })),
    guest(3, { bounced: true }),
    guest(4, { hostNote: "Asks about parking." }),
    guest(5, { hostNote: "A colleague offered to come.", optedOut: true }),
  ];
  const view = run(guests, { otherRunActive: true, emailProblem: "Gmail could not send just now." });
  const needs = needsYou(view, room(view), 0);
  assert.deepEqual(needs.map((n) => n.key), ["email", "other", "silent-G002", "bounce-G003", "note-G004", "note-G005"]);
  assert.match(needs[4].text, /Reply to the guest yourself: g4@acme\.com/);
  assert.doesNotMatch(needs[5].text, /g5@acme\.com/);
  assert.deepEqual(needsYou(run([guest(1)]), room(run([guest(1)])), 0), []);
});
