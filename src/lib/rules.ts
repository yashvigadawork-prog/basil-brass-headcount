// Reminders, seats, results and the report (build spec 2.2 to 2.5 and 4.2). Plain code: no AI, no database.
import type { Dietary, GuestState } from "./decide.ts";
import { checkReport, escalation, extraNotConfirmed, finalReport, seatConfirmed, waitlisted, type Email } from "./emails.ts";

export type Reminder = { kind: string; status: string; at: Date | null };

/** The reminder now due to one guest, if any. At most 2, none after any reply, none at or after close. */
export function dueReminder(
  g: { invitedAt: Date | null; reminders: Reminder[]; replied: boolean; heldBack: boolean; bounced: boolean; optedOut: boolean },
  { now, gapMinutes, closesAt }: { now: Date; gapMinutes: number; closesAt: Date },
): "E2" | "E3" | null {
  if (!g.invitedAt || g.replied || g.heldBack || g.bounced || g.optedOut || now >= closesAt) return null;
  // T4: one waiting reminder at a time, so two never go together.
  if (g.reminders.length >= 2 || g.reminders.some((r) => r.status === "queued" || r.status === "sending")) return null;
  const last = Math.max(g.invitedAt.getTime(), ...g.reminders.map((r) => r.at?.getTime() ?? 0)); // K
  if (now.getTime() - last < gapMinutes * 60_000) return null;
  return g.reminders.some((r) => r.kind === "E2") ? "E3" : "E2";
}

/** 2.4: VIPs first, then by time of first yes, then file order. A whole party fits or it waits (A). */
export function allocate<T extends { vip: boolean; size: number; firstYesAt: string | null; fileRow: number }>(
  coming: T[], capacity: number,
): Set<T> {
  const queue = [...coming].sort((a, b) =>
    Number(b.vip) - Number(a.vip) || (a.firstYesAt ?? "").localeCompare(b.firstYesAt ?? "") || a.fileRow - b.fileRow);
  const seated = new Set<T>();
  let free = capacity;
  for (const party of queue) {
    if (party.size <= free) {
      seated.add(party);
      free -= party.size;
    }
  }
  return seated;
}

export type Status = "ATTENDING" | "DECLINED" | "WAITLISTED" | "NO_REPLY";

export type Party = {
  fileRow: number; id: string; name: string; email: string; vip: boolean; testAddress: boolean;
  heldBack: boolean;
  /** The invitation bounced or could not be sent. */
  undelivered: boolean;
  optedOut: boolean;
  /** The last goodbye has gone or is going, so nothing else may be sent (S). */
  goodbye: boolean;
  answer: GuestState["answer"]; extras: number; unconfirmed: boolean; dietary: Dietary[]; firstYesAt: string | null;
  /** Any reply from a person before close, read or not. */
  replied: boolean;
  /** Replies from before close that could not be read (Q). */
  unread: string[];
};

export type ClosingEmail = { fileRow: number; kind: "E5" | "E6" | "E7" | "E9" | "E10" | "E15"; to: "host" | "guest"; email: Email };

/** Dietary needs of people attending, highest count first, then A to Z. */
export function foodTotals(attending: { party: { dietary: Dietary[] }; seats: number }[]) {
  const totals = new Map<string, { label: string; people: number }>();
  for (const { party, seats } of attending) {
    const own = new Map<string, number>();
    for (const item of party.dietary) {
      if (item.forUnconfirmed) continue;
      const key = item.label.toLowerCase();
      own.set(key, Math.min(seats, (own.get(key) ?? 0) + item.people)); // never more than the party
      if (!totals.has(key)) totals.set(key, { label: item.label, people: 0 });
    }
    for (const [key, people] of own) totals.get(key)!.people += people;
  }
  return [...totals.values()].sort((a, b) => b.people - a.people || a.label.localeCompare(b.label, "en"));
}

export function closeEvent(
  parties: Party[],
  event: { eventId: string; eventName: string; capacity: number; mailboxDown: boolean },
) {
  const inFileOrder = [...parties].sort((a, b) => a.fileRow - b.fileRow);
  const coming = inFileOrder.filter((p) => p.answer === "yes").map((p) => ({ ...p, size: p.extras + 1, party: p }));
  const seated = new Set([...allocate(coming, event.capacity)].map((c) => c.party));

  const results = inFileOrder.map((party) => {
    const status: Status = party.answer === "yes" ? (seated.has(party) ? "ATTENDING" : "WAITLISTED")
      : party.heldBack || party.replied || party.answer !== null || party.optedOut ? "DECLINED"
      : "NO_REPLY";
    return { party, status, seats: status === "ATTENDING" ? party.extras + 1 : 0 };
  });

  const food = foodTotals(results.filter((r) => r.status === "ATTENDING"));
  const unread = inFileOrder.filter((p) => p.unread.length > 0);
  const incomplete = unread.length > 0 || event.mailboxDown;
  const report = [
    ...results.map((r) => `${r.party.id} | ${r.status} | ${r.seats}`),
    "",
    `Total headcount: ${results.reduce((sum, r) => sum + r.seats, 0)}`,
    "",
    ...(food.length ? ["Dietary requirements:", ...food.map((f) => `${f.label}: ${f.people}`)] : ["Dietary requirements: none"]),
    ...(incomplete ? [""] : []),
    ...(unread.length ? [`INCOMPLETE: replies from ${unread.map((p) => p.id).join(", ")} could not be read. Check before forwarding.`] : []),
    ...(event.mailboxDown ? ["INCOMPLETE: the mailbox could not be read. Check before forwarding."] : []),
  ].join("\n");

  // The order they are sent in: escalations, the check notice, the report, waitlist, unconfirmed extras, seat confirmed.
  const emails: ClosingEmail[] = [];
  for (const { party: p, status } of results) {
    if (!p.vip || p.heldBack) continue;
    const why = p.unread.length > 0 && p.answer === null ? "unread"
      : status !== "NO_REPLY" ? null
      : p.undelivered ? "undeliverable" : p.testAddress ? "test" : "silent";
    if (why) emails.push({ fileRow: p.fileRow, kind: "E7", to: "host", email: escalation(event.eventId, p, why) });
  }
  if (incomplete) {
    emails.push({ fileRow: 0, kind: "E9", to: "host", email: checkReport(event.eventId, unread, event.mailboxDown) });
  }
  emails.push({ fileRow: 0, kind: "E6", to: "host", email: finalReport(event.eventId, report) });
  const mayHear = (p: Party) => !p.heldBack && !p.optedOut && !p.goodbye && !p.undelivered; // E, S
  for (const { party: p, status } of results) {
    if (status === "WAITLISTED" && mayHear(p)) {
      emails.push({ fileRow: p.fileRow, kind: "E5", to: "guest", email: waitlisted(event, p) });
    }
  }
  for (const { party: p, status } of results) {
    if (status === "ATTENDING" && p.unconfirmed && mayHear(p)) { // C
      emails.push({ fileRow: p.fileRow, kind: "E10", to: "guest", email: extraNotConfirmed(event, p) });
    }
  }
  // Last, so that if the daily limit is reached, the host's emails and the waitlist notices have already gone.
  for (const { party: p, status } of results) {
    if (status === "ATTENDING" && !p.unconfirmed && mayHear(p)) {
      emails.push({ fileRow: p.fileRow, kind: "E15", to: "guest", email: seatConfirmed(event, p) });
    }
  }
  return { results, report, incomplete, emails };
}
