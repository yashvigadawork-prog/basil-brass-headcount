// Everything about incoming mail that needs no network or database (build spec 3.3, steps 1 to 3).
import { simpleParser } from "mailparser";
import { ASK_LINE } from "./emails.ts";

export const MAX_REPLY = 4000; // M13

export type MailHead = {
  messageId: string; from: string; fromName?: string; recipients: string[]; subject: string; refs: string[];
  receivedAt: Date; contentType: string;
};
export type Incoming = MailHead & { text: string; failedRecipients: string[]; delayed: boolean; calendar: boolean };
export type Kind = "reply" | "auto" | "bounce" | "notice";

const QUOTE_START = /^\s*(-{2,}\s*(original|forwarded) message\s*-{2,}|_{10,})/i;

/** M10, M11: the guest's new words. If nothing is left, the whole message with quoted lines marked. */
export function newText(body: string) {
  const lines = body.replace(/\r\n?/g, "\n").split("\n");
  const cut = lines.findIndex((line, i) =>
    QUOTE_START.test(line) ||
    // Our own email pasted back with no quote marks.
    // (Lines marked ">" are dropped below instead, so answers typed between them are kept.)
    (!/^\s*>/.test(line) && (line.includes(ASK_LINE) || /^\s*You're invited to .+, and we would love/.test(line))) ||
    // Gmail and Apple Mail: "On <date> <name> wrote:", sometimes wrapped over three lines.
    (/^\s*On\s/.test(line) && lines.slice(i, i + 3).some((l) => /wrote:\s*$/.test(l))) ||
    // Outlook: a "From:" line with "Sent:" just under it.
    (/^\s*From:\s/.test(line) && lines.slice(i + 1, i + 4).some((l) => /^\s*Sent:\s/.test(l))));
  const fresh = (cut < 0 ? lines : lines.slice(0, cut)).filter((l) => !/^\s*>/.test(l)).join("\n").trim();
  return (fresh || lines.join("\n").trim()).slice(0, MAX_REPLY);
}

export const isDaemon = (address: string) => /^(mailer-daemon|postmaster)@/i.test(address);

const OUT_OF_OFFICE = /^\s*(automatic reply\b|auto:\s|out[ -]of[ -](the[ -])?office\b|ooo\b)/i;
const AWAY = /out of (the )?office|on (annual |sick |maternity |paternity )?leave|on (holiday|vacation)|away (from|until)|limited access to (my )?e-?mail/i;

/**
 * M6 to M8. Only the obvious cases are decided here. An automated header alone never discards a message
 * (M6a); whether other automatic mail answers the invitation is the AI's call in the next step.
 */
export function kindOf(mail: Pick<Incoming, "from" | "subject" | "contentType" | "delayed" | "calendar" | "text">): Kind {
  if (/report-type="?disposition-notification/i.test(mail.contentType)) return "notice";
  if (isDaemon(mail.from) || /report-type="?delivery-status/i.test(mail.contentType)) {
    return mail.delayed ? "notice" : "bounce";
  }
  if (mail.calendar && /^(accepted|declined|tentative|tentatively accepted|updated invitation|invitation):/i.test(mail.subject)) {
    return "notice";
  }
  // Both the subject and the words must say "away". Anything less goes to the AI, which reads the whole answer.
  return OUT_OF_OFFICE.test(mail.subject) && AWAY.test(mail.text) ? "auto" : "reply";
}

/** M12: mailparser turns an HTML-only message into text. */
export async function readSource(head: MailHead, source: Buffer): Promise<Incoming> {
  const parsed = await simpleParser(source, { skipImageLinks: true });
  const raw = source.toString("utf8");
  const failed = String(parsed.headers.get("x-failed-recipients") ?? "")
    .split(",")
    .concat([...raw.matchAll(/^Final-Recipient:\s*rfc822;\s*(\S+)/gim)].map((m) => m[1]))
    .map((a) => a.trim().toLowerCase())
    .filter(Boolean);
  return {
    ...head,
    text: parsed.text ?? "",
    failedRecipients: [...new Set(failed)],
    delayed: /\bdelay/i.test(head.subject) || /^Action:\s*delayed/im.test(raw),
    calendar: parsed.attachments.some((a) => a.contentType === "text/calendar"),
  };
}

export type Invited = {
  runId: string; fileRow: number; eventId: string; email: string; replyToken: string;
  replacedBy: string | null; invitedAt: Date | null;
};
export type Match = { guest: Invited; note: string | null };

/**
 * Step 1, whose is it: private reply address, then reply headers, then the sender's address.
 * `ours` maps the Message-ID of each email we sent to a guest onto that guest's "runId:fileRow".
 */
export function matcher(
  guests: Invited[], ours: Map<string, string>, sendingAddress: string, hostMail: Set<string> = new Set(),
) {
  const [local, domain] = sendingAddress.toLowerCase().split("@");
  const byToken = new Map(guests.map((g) => [g.replyToken, g]));
  const byKey = new Map(guests.map((g) => [`${g.runId}:${g.fileRow}`, g]));

  // M9: a reply to a replaced run counts in the run that replaced it.
  const current = (guest: Invited) => {
    let found = guest;
    for (let next = guest.replacedBy, hops = 0; next && hops < 20; hops++) {
      const same = guests.find((g) => g.runId === next && g.email.toLowerCase() === found.email.toLowerCase());
      if (!same) break;
      found = same;
      next = same.replacedBy;
    }
    return found;
  };

  return (mail: MailHead & { failedRecipients?: string[] }): Match | null => {
    const from = mail.from.toLowerCase();
    const found = (guest: Invited): Match => ({
      guest: current(guest),
      note: isDaemon(from) || from === guest.email.toLowerCase() ? null : `Sent from a different address: ${mail.from}`, // M3
    });

    for (const to of mail.recipients) {
      const [name, host] = to.toLowerCase().split("@");
      if (host !== domain || !name.startsWith(`${local.split("+")[0]}+`)) continue;
      const guest = byToken.get(name.slice(name.indexOf("+") + 1));
      if (guest) return found(guest);
    }
    for (const ref of mail.refs) {
      const guest = byKey.get(ours.get(ref) ?? "");
      if (guest) return found(guest);
    }
    // M1: a reply to a report or an alert is the host writing back, even if the host is also a guest.
    if (mail.refs.some((ref) => hostMail.has(ref))) return null;

    // The sender's address counts only for mail that arrived after we really invited them.
    const addresses = isDaemon(from) ? (mail.failedRecipients ?? []) : [from];
    const invited = guests.filter((g) =>
      g.invitedAt !== null && addresses.includes(g.email.toLowerCase()) &&
      mail.receivedAt.getTime() >= g.invitedAt.getTime() - 60_000);
    const named = invited.filter((g) => mail.subject.toLowerCase().includes(`[${g.eventId.toLowerCase()}]`));
    const [newest] = (named.length ? named : invited).sort((a, b) => b.invitedAt!.getTime() - a.invitedAt!.getTime());
    return newest ? found(newest) : null;
  };
}

export type Watched = {
  runId: string; eventId: string; eventName: string; hostEmail: string; since: Date;
  guests: { id: string; name: string }[];
};

const plain = (value: string) => value.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();

/**
 * An unmatched email that may still be a guest's reply, judged from its subject and sender name only.
 * It is only flagged to the host: anyone can write an event's name or use a guest's name.
 */
export function possibleReply(mail: MailHead, events: Watched[]) {
  const from = mail.from.toLowerCase();
  const subject = plain(mail.subject);
  const sender = plain(mail.fromName ?? "");
  // Newest event first.
  const open = [...events]
    .filter((e) => mail.receivedAt >= e.since && from !== e.hostEmail.toLowerCase())
    .sort((a, b) => b.since.getTime() - a.since.getTime());
  // A full name (two words or more): a first name alone would match too much unrelated mail.
  if (sender.includes(" ")) {
    for (const event of open) {
      const guest = event.guests.find((g) => plain(g.name) === sender);
      if (guest) return { runId: event.runId, maybe: `${guest.id} ${guest.name}` };
    }
  }
  for (const event of open) {
    const name = plain(event.eventName);
    const named = mail.subject.toLowerCase().includes(`[${event.eventId.toLowerCase()}]`) ||
      (name.includes(" ") && ` ${subject} `.includes(` ${name} `));
    if (named) return { runId: event.runId, maybe: null };
  }
  return null;
}
