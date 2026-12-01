"use client";

// An editable draft for the caterer. It opens in the host's own Gmail; the app sends nothing.
import { useState } from "react";
import { catererDraft, gmailComposeUrl, isOneAddress, mailAppUrl } from "@/lib/caterer";

const FIELD = "min-h-11 w-full min-w-0 rounded-lg border border-slate bg-panel px-3 py-2 text-base";

export function CatererDraft({ eventId, eventName, report, incomplete }: {
  eventId: string; eventName: string; report: string; incomplete: boolean;
}) {
  const [to, setTo] = useState("");
  const [draft, setDraft] = useState(() => catererDraft(eventId, eventName, report));
  const [message, setMessage] = useState("");

  function open(event: React.FormEvent) {
    event.preventDefault();
    if (!isOneAddress(to)) return setMessage("Enter one email address for the caterer.");
    window.open(gmailComposeUrl(to, draft), "_blank", "noopener,noreferrer");
    setMessage("Gmail is opening in a new tab. Nothing is sent until you press Send there.");
  }

  return (
    <details className="border-t border-slate/40 pt-2">
      <summary className="flex min-h-11 cursor-pointer items-center font-semibold underline">Prepare email to caterer</summary>
      <form onSubmit={open} noValidate className="mt-2 flex flex-col items-start gap-3">
        <p>This app never contacts the caterer. Check the draft, then send it from your own Gmail.</p>
        {incomplete && (
          <p className="font-semibold text-brick">This report is incomplete. Check the numbers before you send them.</p>
        )}
        <label className="flex w-full flex-col gap-1 text-sm">
          Caterer’s email address
          <input type="email" autoComplete="off" value={to} onChange={(e) => setTo(e.target.value)} className={FIELD} />
        </label>
        <label className="flex w-full flex-col gap-1 text-sm">
          Subject
          <input type="text" value={draft.subject} onChange={(e) => setDraft({ ...draft, subject: e.target.value })} className={FIELD} />
        </label>
        <label className="flex w-full flex-col gap-1 text-sm">
          Message
          <textarea rows={12} value={draft.body} onChange={(e) => setDraft({ ...draft, body: e.target.value })} className={FIELD} />
        </label>
        <button type="submit" className="btn btn-primary">Open in Gmail</button>
        <p role="status">{message}</p>
        <p className="text-sm text-slate">
          Check which Gmail account is sending. The caterer’s address is not saved.{" "}
          {isOneAddress(to) && (
            <a href={mailAppUrl(to, draft)} className="inline-flex min-h-11 items-center underline">Use another mail app instead</a>
          )}
        </p>
      </form>
    </details>
  );
}
