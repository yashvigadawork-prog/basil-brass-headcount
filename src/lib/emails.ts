// Fixed email wording (build spec 4.1). The AI never writes an email, so no email can promise
// something that is not true. Subjects and the final report are exact, as the assignment asks.
import type { Issue } from "./check-file.ts";
import { isAllergy } from "./allergy.ts";
import type { Dietary } from "./decide.ts";

export type Email = { subject: string; text: string };

// Kept here, not in the file checker, so code that runs in the browser can use this file.
export const WEB_LINK = /(https?:\/\/|www\.|\b[a-z0-9-]+\.(com|in|org|net|io|co|ly|me|info|xyz|app|dev|link|biz|online|site)\b)/i;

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

const SIGN_OFF = "Warm regards,\nThe Basil & Brass team";
const letter = (name: string, ...paragraphs: (string | false)[]) =>
  [`Hi ${name},`, ...paragraphs.filter(Boolean), SIGN_OFF].join("\n\n");
const noUnconfirmed = "Guests who are not yet confirmed are not included.";

const questions = `1. Are you coming?
2. Are you bringing anyone? If so, how many people?
3. What food does each person prefer? Vegetarian, Non-vegetarian, Vegan, Jain, Eggetarian (vegetarian plus eggs), or something else (for example Halal).
4. Does anyone have a food allergy, such as nuts, shellfish, gluten or dairy? If not, please write "None".`;

// The first words of this line are how quoted copies of our email are recognised in replies.
export const ASK_LINE = "Just reply to this email and tell us:";
const ask = (closes: Date) => [`${ASK_LINE}\n${questions}`, `Please reply by ${formatTime(closes)}.`];

export const invitation = (e: { eventId: string; eventName: string; guestName: string; closes: Date }): Email => ({
  subject: `[${e.eventId}] Invitation: ${e.eventName}. Please reply`,
  text: letter(e.guestName, `You're invited to ${e.eventName}, and we would love to have you with us.`, ...ask(e.closes)),
});

/** What is recorded, split into what each person prefers and what they are allergic to. */
function foodLines(dietary: Dietary[]) {
  // The words come from the guest's reply, so anything that looks like a link is left out.
  const shown = dietary.filter((d) => !d.forUnconfirmed && !WEB_LINK.test(d.label));
  const list = (items: Dietary[]) => items.map((d) => `${d.label} (${d.people})`).join(", ");
  return {
    preference: list(shown.filter((d) => !isAllergy(d.label))) || "not noted yet",
    allergies: list(shown.filter((d) => isAllergy(d.label))) || "none noted",
  };
}

export type GuestFacts = {
  eventId: string; eventName: string; guestName: string; closes: Date;
  extras: number; unconfirmed: boolean; coming: boolean; optedOut: boolean; dietary: Dietary[];
};
export type GuestKind = "E1" | "E2" | "E3" | "E4a" | "E4b" | "E11" | "E12" | "E13" | "E14";

/** The wording for one email to a guest, filled from what is true when it is sent. */
export function guestEmail(kind: GuestKind, g: GuestFacts): Email {
  const email = (subject: string, ...paragraphs: (string | false)[]) =>
    ({ subject: `[${g.eventId}] ${subject}`, text: letter(g.guestName, ...paragraphs) });
  const by = formatTime(g.closes);
  switch (kind) {
    case "E1":
      return invitation(g);
    case "E2":
      return email(`Reminder: please reply about ${g.eventName}`,
        `Just a gentle reminder about ${g.eventName}. We haven't heard from you yet and would love to know if you can join us.`,
        ...ask(g.closes));
    case "E3":
      return email(`Last reminder: please reply about ${g.eventName}`,
        `This is our last reminder about ${g.eventName}. If you can join us, we would love to hear from you.`,
        ...ask(g.closes));
    case "E4a":
      return email("Action needed: are you coming?",
        "Thank you for getting back to us. We couldn't quite tell whether you will be joining us.",
        "Could you reply with Yes or No? If it's a yes, please also tell us how many people you are bringing (0 if none), each person's food preference (Vegetarian, Non-vegetarian, Vegan, Jain, Eggetarian or something else), and any food allergies (or \"None\").",
        `Please reply by ${by}. If we still can't tell by then, we will count you as not attending, and guests who are not confirmed will not be able to join.`);
    case "E4b":
      return email("Action needed: how many guests?",
        "Thank you, we have noted that you would like to come. Your seats are not confirmed yet.",
        `Confirmed extra guests so far: ${g.extras}.`,
        "How many people are you bringing in total, besides yourself? Please include anyone already counted (0 if none), with each person's food preference and any food allergies.",
        `Please reply by ${by}. Guests who are not confirmed by then will not be able to join.`);
    case "E11": { // The seat is not confirmed yet: ask the guest to confirm what we have noted.
      const food = foodLines(g.dietary);
      return email("Confirmation pending: please check your details",
        "Your seat is not confirmed yet. Please confirm the following details:",
        `Extra guests: ${g.extras}${g.unconfirmed ? `\n${noUnconfirmed}` : ""}\nFood preference: ${food.preference}\nAllergies: ${food.allergies}`,
        `If anything is missing or wrong, please reply by ${by}. Please cover everyone in your group, and write "None" if there are no allergies.`,
        "If there isn't enough room, we will email you once replies close. Thank you for your reply.");
    }
    case "E14": { // One more reply after the thank-you: what is now recorded.
      const food = foodLines(g.dietary);
      return email("Your details are updated. Please check them",
        `Thank you, we have updated your details for ${g.eventName}. Please check them:`,
        `Extra guests: ${g.extras}${g.unconfirmed ? `\n${noUnconfirmed}` : ""}\nFood preference: ${food.preference}\nAllergies: ${food.allergies}`,
        `If anything is wrong, please reply by ${by}.`,
        "Your seat is not confirmed yet. If there isn't enough room, we will email you once replies close.");
    }
    case "E13": // A reply after close.
      return email("Replies have closed",
        `Thank you for your reply. Replies for ${g.eventName} have closed, so you haven't been added to the headcount.`);
    case "E12": // The last email: it asks nothing.
      if (!g.optedOut) {
        return email("We have noted your reply",
          `Thank you for letting us know. We have noted that you will not be joining us for ${g.eventName}, and we hope to see you another time.`,
          "This is the last email we will send you about this event.");
      }
      if (!g.coming) {
        return email("We have noted your reply",
          `We have noted your request. This is the last email we will send you about ${g.eventName}.`,
          "Thank you for letting us know.");
      }
      return email("We have noted your reply",
        `Thank you, we have noted that you would like to join us for ${g.eventName}.`,
        `Extra guests: ${g.extras}. Your seats are not confirmed yet.`,
        "As you asked, this is the last email we will send you about it.");
  }
}

export const issueLine = (i: Issue) => {
  const where = [i.sheet && `${i.sheet} sheet`, i.row !== null && `row ${i.row}`, i.row !== null && i.column]
    .filter(Boolean).join(", ");
  return where ? `${where}: ${i.message}` : i.message;
};

const toHost = (...paragraphs: string[]) => ["Hello,", ...paragraphs, "Regards,\nBasil & Brass"].join("\n\n");

export const fileErrors = (eventId: string, errors: Issue[]): Email => ({
  subject: `[${eventId}] Action needed: file could not be used`,
  text: toHost(
    "We couldn't use the guest list you uploaded. No emails were sent to guests.",
    `Please fix the following and upload it again:\n${errors.map((e) => `- ${issueLine(e)}`).join("\n")}`),
});

// Written when the list closes.
type Person = { id: string; name: string; email: string };
type Closing = { name: string; extras: number; unconfirmed: boolean };

export const waitlisted = (e: { eventId: string; eventName: string }, g: Closing): Email => ({
  subject: `[${e.eventId}] You are on the waitlist`,
  text: letter(g.name,
    `Thank you so much for your reply. We're sorry: ${e.eventName} does not have enough seats left for your party of ${g.extras + 1}.`,
    "You are on the waitlist and do not have a confirmed seat.",
    `Seats requested: ${g.extras + 1}.${g.unconfirmed ? ` ${noUnconfirmed}` : ""}`),
});

export const extraNotConfirmed = (e: { eventId: string; eventName: string }, g: Closing): Email => ({
  subject: `[${e.eventId}] Your extra guest is not confirmed`,
  text: letter(g.name,
    `We didn't receive a confirmation in time, so we're sorry to say that guests who were not confirmed cannot join ${e.eventName}.`,
    `Seats confirmed for you: ${g.extras + 1}. We look forward to seeing you.`),
});

/** Sent at close to a guest who has a seat, so silence never has to mean "you are in". */
export const seatConfirmed = (
  e: { eventId: string; eventName: string }, g: { name: string; extras: number; dietary: Dietary[] },
): Email => {
  const food = foodLines(g.dietary);
  const seats = g.extras + 1;
  return {
    subject: `[${e.eventId}] Seat confirmed: ${e.eventName}`,
    text: letter(g.name,
      `Your seat is confirmed. We look forward to seeing you at ${e.eventName}.`,
      `Seats confirmed for you: ${seats}${g.extras > 0 ? ` (you and ${g.extras} ${g.extras === 1 ? "guest" : "guests"})` : ""}\nFood preference: ${food.preference}\nAllergies: ${food.allergies}`,
      "Replies have closed. If anything is wrong or changes, please let the host know directly."),
  };
};

/** 4.2: the exact report. Nothing is added above or below it. */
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
  return {
    subject: `[${eventId}] ESCALATION [${g.id}]`,
    text: toHost(what, "They are not counted. Please decide whether to contact them."),
  };
}

export function checkReport(eventId: string, unread: (Person & { unread: string[] })[], mailboxDown: boolean): Email {
  const parts: string[] = [];
  if (unread.length) {
    parts.push("Please check the headcount before you use it. It may be wrong because we could not read these replies:",
      ...unread.map((g) => `${g.id}, ${g.name}, ${g.email}\n${g.unread.join("\n---\n")}`),
      "Check them before you forward the report.");
  }
  if (mailboxDown) parts.push("We could not read the mailbox, so some replies may be missing.");
  return { subject: `[${eventId}] Action needed: please check the report`, text: toHost(...parts) };
}
