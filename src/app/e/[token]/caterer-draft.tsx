"use client";

// An editable draft for the caterer. It opens in the host's own Gmail; the app sends nothing.
import { useState } from "react";
import { catererDraft, gmailComposeUrl, isOneAddress, mailAppUrl } from "@/lib/caterer";

export function CatererDraft({ eventId, eventName, report, incomplete, allergies }: {
  eventId: string; eventName: string; report: string; incomplete: boolean;
  /** How many attending guests mentioned an allergy. */
  allergies: number;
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
    <details className="border-t border-line pt-4">
      <summary className="btn btn-secondary list-none [&::-webkit-details-marker]:hidden">Prepare email to caterer</summary>
      <form onSubmit={open} noValidate className="mt-4 flex flex-col items-start gap-4">
        <p>This app never contacts the caterer. Check the draft, then send it from your own Gmail.</p>
        {incomplete && (
          <p className="font-semibold text-brick">This report is incomplete. Check the numbers before you send them.</p>
        )}
        {allergies > 0 && (
          <p className="font-semibold text-brick">
            {allergies === 1 ? "1 attending guest" : `${allergies} attending guests`} mentioned an allergy. The draft only
            has counts, so read their words under “Needs you” and add anything serious before you send.
          </p>
        )}
        <label className="flex w-full flex-col gap-1 text-sm">
          Caterer’s email address
          <input type="email" autoComplete="off" value={to} onChange={(e) => setTo(e.target.value)} className="field" />
        </label>
        <label className="flex w-full flex-col gap-1 text-sm">
          Subject
          <input type="text" value={draft.subject} onChange={(e) => setDraft({ ...draft, subject: e.target.value })} className="field" />
        </label>
        <label className="flex w-full flex-col gap-1 text-sm">
          Message
          <textarea rows={12} value={draft.body} onChange={(e) => setDraft({ ...draft, body: e.target.value })} className="field" />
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
