// Fixed email wording (build spec 4.1). The AI never writes an email. Later steps add the rest.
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

export const invitation = (e: { eventId: string; eventName: string; guestName: string; closes: Date }): Email => ({
  subject: `[${e.eventId}] Invitation: ${e.eventName}`,
  text: `Hi ${e.guestName},

You are invited to ${e.eventName}.

Please reply to this email and tell us:
1. Are you coming?
2. Are you bringing anyone? If yes, how many people?
3. Do you or your guests have any dietary requirements?

Please reply by ${formatTime(e.closes)}.

Warm regards,
Basil & Brass`,
});

export type GuestFacts = {
  eventId: string; eventName: string; guestName: string; closes: Date;
  extras: number; unconfirmed: boolean; coming: boolean; optedOut: boolean;
};
export type GuestKind = "E1" | "E4a" | "E4b" | "E11" | "E12";

const SIGN_OFF = "Warm regards,\nBasil & Brass";
const letter = (name: string, body: string) => `Hi ${name},\n\n${body}\n\n${SIGN_OFF}`;

/** The wording for one email to a guest, filled from what is true when it is sent. */
export function guestEmail(kind: GuestKind, g: GuestFacts): Email {
  const subject = (rest: string) => `[${g.eventId}] ${rest}`;
  const by = formatTime(g.closes);
  switch (kind) {
    case "E1":
      return invitation(g);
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
