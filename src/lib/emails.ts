// Fixed email wording (build spec 4.1). The AI never writes an email.
import type { Issue } from "./check-file.ts";

export type Email = { subject: string; text: string };

/** "1 Dec, 4:32 pm IST" */
export function formatTime(date: Date) {
  const part = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true,
    }).formatToParts(date).map((p) => [p.type, p.value]),
  );
  return `${part.day} ${part.month}, ${part.hour}:${part.minute} ${part.dayPeriod.toLowerCase()} IST`;
}

/** The private reply address, name+token@gmail.com, which says whose reply it is. */
export function replyAddress(sender: string, token: string) {
  const [local, domain] = sender.split("@");
  return `${local.split("+")[0]}+${token}@${domain}`;
}

const questions = (closes: Date) => `Please reply to this email and tell us:
1. Are you coming?
2. Are you bringing anyone? If yes, how many people?
3. Do you or your guests have any dietary requirements?

Please reply by ${formatTime(closes)}.`;

export const invitation = (e: { eventId: string; eventName: string; guestName: string; closes: Date }): Email => ({
  subject: `[${e.eventId}] Invitation: ${e.eventName}`,
  text: `Hi ${e.guestName},

You are invited to ${e.eventName}.

${questions(e.closes)}

Warm regards,
Basil & Brass`,
});

export type GuestFacts = {
  eventId: string; eventName: string; guestName: string; closes: Date;
  extras: number; unconfirmed: boolean; coming: boolean; optedOut: boolean;
};
export type GuestKind = "E1" | "E2" | "E3" | "E4a" | "E4b" | "E11" | "E12";

const SIGN_OFF = "Warm regards,\nBasil & Brass";
const letter = (name: string, body: string) => `Hi ${name},\n\n${body}\n\n${SIGN_OFF}`;

/** The wording for one email to a guest, filled from what is true when it is sent. */
export function guestEmail(kind: GuestKind, g: GuestFacts): Email {
  const subject = (rest: string) => `[${g.eventId}] ${rest}`;
  const by = formatTime(g.closes);
  switch (kind) {
    case "E1":
      return invitation(g);
    case "E2":
      return {
        subject: subject(`Reminder: please reply about ${g.eventName}`),
        text: letter(g.guestName, `We have not heard from you yet.\n\n${questions(g.closes)}`),
      };
    case "E3":
      return {
        subject: subject(`Last reminder: please reply about ${g.eventName}`),
        text: letter(g.guestName, `This is our last reminder.\n\n${questions(g.closes)}`),
      };
    case "E4a":
      return {
        subject: subject("Please confirm: are you coming?"),
        text: letter(g.guestName, `Thank you for your reply. We could not tell if you are coming.

Please reply Yes or No. If yes, how many people are you bringing (0 if none), and do you or your guests have any dietary requirements?

Reply by ${by}. If we still cannot tell, we will count you as not attending. Extra guests not confirmed by then cannot join.`),
      };
    case "E4b":
      return {
        subject: subject("Please confirm: how many guests?"),
        text: letter(g.guestName, `Thank you. We have noted that you would like to come. This does not confirm a seat yet.

Confirmed extra guests so far: ${g.extras}.

Please reply with the total number of people you are bringing besides yourself, including any already counted (0 if none), and any dietary requirements they have, by ${by}. Extra guests not confirmed by then cannot join.`),
      };
    case "E11":
      return {
        subject: subject("We have your reply"),
        text: letter(g.guestName, `We have your reply: you are coming to ${g.eventName}.

Extra guests: ${g.extras}.${g.unconfirmed ? " Unconfirmed extra guests are not included." : ""}

Your seats are not confirmed yet. We will email you if there is not enough room.`),
      };
    case "E12":
      return {
        subject: subject("We have noted your reply"),
        text: letter(g.guestName, !g.optedOut
          ? `We have noted that you are not coming to ${g.eventName}. This is the last email we will send you about it.`
          : !g.coming
            ? `We have noted your request. This is the last email we will send you about ${g.eventName}.`
            : `We have noted that you would like to come to ${g.eventName}.

Extra guests: ${g.extras}. Your seats are not confirmed yet.

This is the last email we will send you about it.`),
      };
  }
}

export const issueLine = (i: Issue) => {
  const where = [i.sheet && `${i.sheet} sheet`, i.row !== null && `row ${i.row}`, i.row !== null && i.column]
    .filter(Boolean).join(", ");
  return where ? `${where}: ${i.message}` : i.message;
};

export const fileErrors = (eventId: string, errors: Issue[]): Email => ({
  subject: `[${eventId}] File could not be used`,
  text: `No emails were sent to guests. Fix these and upload again:

${errors.map((e) => `- ${issueLine(e)}`).join("\n")}`,
});

// Written when the list closes.
type Person = { id: string; name: string; email: string };
type Closing = { name: string; extras: number; unconfirmed: boolean };

export const waitlisted = (e: { eventId: string; eventName: string }, g: Closing): Email => ({
  subject: `[${e.eventId}] You are on the waitlist`,
  text: letter(g.name, `Thank you for your reply. There are not enough seats left at ${e.eventName} for your party of ${g.extras + 1}. You are on the waitlist and do not have a confirmed seat.

Seats requested: ${g.extras + 1}.${g.unconfirmed ? " Unconfirmed extra guests are not included." : ""}`),
});

export const extraNotConfirmed = (e: { eventId: string; eventName: string }, g: Closing): Email => ({
  subject: `[${e.eventId}] Your extra guest is not confirmed`,
  text: letter(g.name, `We did not receive confirmation in time, so unconfirmed extra guests cannot join ${e.eventName}.

Seats confirmed for you: ${g.extras + 1}.`),
});

/** 4.2: the exact report, with nothing above the guest lines. */
export const finalReport = (eventId: string, report: string): Email =>
  ({ subject: `[${eventId}] Final headcount`, text: report });

export function escalation(eventId: string, g: Person, why: "silent" | "unread" | "undeliverable" | "test"): Email {
  const who = `VIP guest ${g.id}, ${g.name} (${g.email}),`;
  const what = {
    silent: `${who} did not reply before the window closed.`,
    unread: `${who} sent a reply that could not be read.`,
    undeliverable: `The invitation to ${who} could not be delivered.`,
    test: `${who} has no reply recorded. This is a test address, so no email was sent to them.`,
  }[why];
  return { subject: `[${eventId}] ESCALATION [${g.id}]`, text: `${what}\n\nThey are not counted. Please decide whether to contact them.` };
}

export function checkReport(eventId: string, unread: (Person & { unread: string[] })[], mailboxDown: boolean): Email {
  const parts: string[] = [];
  if (unread.length) {
    parts.push("The report may be wrong because these replies could not be read:",
      ...unread.map((g) => `${g.id}, ${g.name}, ${g.email}\n${g.unread.join("\n---\n")}`),
      "Check them before you forward the report.");
  }
  if (mailboxDown) parts.push("We could not read the mailbox, so some replies may be missing.");
  return { subject: `[${eventId}] Please check the report`, text: parts.join("\n\n") };
}
