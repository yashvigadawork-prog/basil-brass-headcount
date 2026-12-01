// The only file that talks to Gmail: SMTP to send, IMAP to read (build spec 6.1).
import { createHash } from "node:crypto";
import { ImapFlow, type FetchMessageObject } from "imapflow";
import nodemailer from "nodemailer";
import { readSource, type Incoming, type MailHead } from "./mail-text.ts";

export type Outgoing = { to: string; subject: string; text: string; replyTo?: string; messageId: string };
export type Mailer = {
  address: string;
  send(mail: Outgoing): Promise<void>;
  /** S5: looks in the Sent folder, so a crash right after sending never sends twice. */
  wasSent(messageId: string): Promise<boolean>;
  close(): void;
};
export type Mailbox = { fetchNew(since: Date, wanted: (head: MailHead) => boolean): Promise<Incoming[]> };

type Credentials = { user: string; pass: string };

export function gmailCredentials(): Credentials | null {
  const user = process.env.GMAIL_ADDRESS?.trim();
  const pass = process.env.GMAIL_APP_PASSWORD?.replace(/\s/g, ""); // Google shows it in groups of four
  return user && pass ? { user, pass } : null;
}

const smtp = (auth: Credentials) => nodemailer.createTransport({
  service: "gmail", auth, pool: true, maxConnections: 1,
  connectionTimeout: 15_000, greetingTimeout: 15_000, socketTimeout: 30_000,
});

async function withImap<T>(auth: Credentials, work: (imap: ImapFlow) => Promise<T>): Promise<T> {
  const imap = new ImapFlow({ host: "imap.gmail.com", port: 993, secure: true, auth, logger: false, socketTimeout: 30_000 });
  // A dropped connection must reject the pending command, not crash the process.
  imap.on("error", (error) => console.error("imap", error.message));
  await imap.connect();
  try {
    return await work(imap);
  } finally {
    await imap.logout().catch(() => imap.close());
  }
}

/** Gmail translates folder names, so find them by what they are for. */
async function folder(imap: ImapFlow, use: "\\Sent" | "\\Junk") {
  return (await imap.list()).find((f) => f.specialUse === use)?.path;
}

export function gmailMailer(auth: Credentials): Mailer {
  const transport = smtp(auth);
  return {
    address: auth.user,
    async send({ to, subject, text, replyTo, messageId }) {
      await transport.sendMail({
        from: { name: "Basil & Brass", address: auth.user },
        to: { name: "", address: to }, replyTo, subject, text, messageId,
      });
    },
    wasSent: (messageId) => withImap(auth, async (imap) => {
      const sent = await folder(imap, "\\Sent");
      if (!sent) throw new Error("Sent folder not found");
      await imap.mailboxOpen(sent, { readOnly: true });
      const found = await imap.search({ header: { "message-id": messageId } }, { uid: true });
      return Boolean(found && found.length);
    }),
    close: () => transport.close(),
  };
}

function headOf(message: FetchMessageObject): MailHead {
  const envelope = message.envelope ?? {};
  // Header lines can be folded over several lines.
  const headers = (message.headers?.toString("utf8") ?? "").replace(/\r?\n[ \t]+/g, " ").split(/\r?\n/);
  const values = (name: string) => headers
    .filter((h) => h.toLowerCase().startsWith(`${name}:`))
    .map((h) => h.slice(name.length + 1).trim());
  const receivedAt = new Date(message.internalDate ?? Date.now());
  const from = envelope.from?.[0]?.address ?? "";
  return {
    messageId: envelope.messageId ??
      `no-id-${createHash("sha256").update(`${from}|${envelope.subject}|${receivedAt.toISOString()}`).digest("hex")}`,
    from,
    fromName: envelope.from?.[0]?.name ?? "",
    recipients: [...(envelope.to ?? []), ...(envelope.cc ?? [])].map((a) => a.address ?? "")
      .concat(values("delivered-to")).filter(Boolean),
    subject: envelope.subject ?? "",
    refs: [...values("in-reply-to"), ...values("references")].flatMap((v) => v.match(/<[^<>]+>/g) ?? []),
    receivedAt,
    contentType: values("content-type")[0] ?? "",
  };
}

export function gmailMailbox(auth: Credentials): Mailbox {
  return {
    // M5: Inbox and Spam. Only mail the caller wants is downloaded, and nothing is marked as read.
    fetchNew: (since, wanted) => withImap(auth, async (imap) => {
      const spam = await folder(imap, "\\Junk");
      const found: Incoming[] = [];
      for (const path of ["INBOX", ...(spam ? [spam] : [])]) {
        await imap.mailboxOpen(path, { readOnly: true });
        // IMAP searches by date only, so start a day early.
        const uids = await imap.search({ since: new Date(since.getTime() - 86_400_000) }, { uid: true });
        if (!uids || uids.length === 0) continue;
        const heads: [number, MailHead][] = [];
        for await (const message of imap.fetch(uids, {
          uid: true, envelope: true, internalDate: true,
          headers: ["in-reply-to", "references", "delivered-to", "content-type"],
        }, { uid: true })) {
          const head = headOf(message);
          if (wanted(head)) heads.push([message.uid, head]);
        }
        for (const [uid, head] of heads) {
          const message = await imap.fetchOne(String(uid), { source: { maxLength: 500_000 } }, { uid: true });
          if (message && message.source) found.push(await readSource(head, message.source));
        }
      }
      return found.sort((a, b) => a.receivedAt.getTime() - b.receivedAt.getTime()); // mailbox order
    }),
  };
}

/** For /api/health: signs in both ways. Sends and reads nothing. */
export async function verifyGmail(auth: Credentials) {
  const transport = smtp(auth);
  try {
    await Promise.all([transport.verify(), withImap(auth, async () => {})]);
  } finally {
    transport.close();
  }
}
