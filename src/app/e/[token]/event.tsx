"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import type { RunView, SentEmail } from "@/lib/runs";
import type { RunResponse } from "@/app/api/runs/[token]/route";
import type { CheckNowResponse } from "@/app/api/runs/[token]/check/route";
import type { ReplyResponse } from "@/app/api/runs/[token]/reply/route";
import { formatTime } from "@/lib/emails";
import { NotFoundMessage } from "@/app/not-found-message";

type State =
  | { kind: "loading" }
  | { kind: "ready"; run: RunView; stale?: boolean }
  | { kind: "missing" }
  | { kind: "failed"; message: string };

const SHELL = "mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-10";

export function Loading() {
  return <main className={SHELL}><p role="status">Loading the event…</p></main>;
}

async function load(token: string): Promise<State> {
  try {
    const response = await fetch(`/api/runs/${encodeURIComponent(token)}`, { cache: "no-store" });
    if (response.status === 404) return { kind: "missing" };
    const result = (await response.json()) as RunResponse;
    return result.ok ? { kind: "ready", run: result.run } : { kind: "failed", message: result.errors[0].message };
  } catch {
    return { kind: "failed", message: "The event could not be loaded. Check your connection." };
  }
}

export function EventView({ token }: { token: string }) {
  const [state, setState] = useState<State>({ kind: "loading" });
  const refresh = useCallback(
    () => load(token).then((next) => setState((before) =>
      // W13: a failed refresh keeps the last data on screen.
      next.kind === "failed" && before.kind === "ready" ? { ...before, stale: true } : next)),
    [token],
  );
  useEffect(() => {
    refresh();
  }, [refresh]);

  // Follow the invitations as they go out.
  const sending = state.kind === "ready" && state.run.stage === "sending";
  useEffect(() => {
    if (!sending) return;
    const timer = setInterval(refresh, 3000);
    return () => clearInterval(timer);
  }, [sending, refresh]);

  // T6: while there is work left, this open page also asks for a check, in case the timer is down.
  const working = state.kind === "ready" &&
    (["sending", "collecting", "closing"].includes(state.run.stage) || state.run.unsent);
  useEffect(() => {
    if (!working) return;
    const timer = setInterval(() => {
      fetch(`/api/runs/${encodeURIComponent(token)}/check`, { method: "POST" })
        .catch(() => {}) // the refresh below shows if we are offline
        .then(refresh);
    }, 20_000);
    return () => clearInterval(timer);
  }, [working, token, refresh]);

  if (state.kind === "loading") return <Loading />;
  if (state.kind === "missing") return <NotFoundMessage />;
  if (state.kind === "failed") {
    return (
      <main className={SHELL}>
        <p role="status" className="font-semibold">{state.message}</p>
        <button type="button" className="btn btn-primary self-start" onClick={() => {
          setState({ kind: "loading" });
          refresh();
        }}>
          Retry
        </button>
      </main>
    );
  }
  return <Run run={state.run} stale={state.stale ?? false} token={token} refresh={refresh} />;
}

const time = (iso: string) => formatTime(new Date(iso));
const invited = (s: SentEmail) => s.status === "sent" || s.status === "recorded";

function statusLine(run: RunView) {
  const toInvite = run.guests.filter((g) => !g.heldBack);
  const done = toInvite.filter((g) => g.sent.some(invited)).length;
  if (run.stage === "sending") return `Sending invitations: ${done} of ${toInvite.length} sent`;
  if (run.stage === "stopped") return "Stopped. No more emails will be sent for this run.";
  if (run.stage === "closing") return "Closing: waiting for the last replies to be read";
  if (run.stage === "done") return "Done. The list is closed.";
  const failed = toInvite.length - done;
  return `Invitations sent: ${done} of ${toInvite.length}${failed ? `. Could not send: ${failed}` : ""}. Collecting replies.`;
}

const RESULTS = {
  ATTENDING: ["✓", "Attending"], WAITLISTED: ["⏳", "Waitlisted"], DECLINED: ["✕", "Declined"], NO_REPLY: ["…", "No reply"],
} as const;

function guestStatus(g: RunView["guests"][number]): [icon: string, text: string] {
  if (g.result) {
    const [icon, word] = RESULTS[g.result];
    // E, U: someone we may not email again, who the host has to tell.
    const tell = g.result === "WAITLISTED" && (g.optedOut || g.sent.some((s) => s.subject?.endsWith("We have noted your reply")));
    return [icon, `${word}${g.seats ? `: ${g.seats} ${g.seats === 1 ? "seat" : "seats"}` : ""}${
      tell ? ". We will not email them, so please tell them yourself" : ""}`];
  }
  if (g.received.some((m) => m.pending)) return ["…", "Reply is being read. Use Check for replies if it stays here"];
  const extra = g.unconfirmed ? ". An extra guest is not confirmed" : "";
  const stop = g.optedOut ? ". Asked us to stop emailing" : "";
  // Seats are given when the list closes, so this is not yet a seat.
  if (g.answer === "yes") return ["✓", `Said yes: ${g.extras + 1} ${g.extras ? "people" : "person"}${extra}${stop}`];
  if (g.answer === "no") return ["✕", `Not coming${stop}`];
  if (g.answer === "unclear") return ["?", "Unclear answer"];
  if (g.heldBack) return ["✕", "Not coming: said no earlier, will not be emailed"];
  if (g.bounced) return ["✕", "Could not deliver: the address bounced"];
  const invitation = g.sent[0];
  if (!invitation) return ["✕", "No invitation saved for this guest"];
  if (invitation.status === "failed") return ["✕", "Could not send the invitation"];
  if (!invited(invitation)) return ["…", "Invitation waiting to be sent"];
  return ["…", invitation.status === "recorded"
    ? `Waiting for an answer. Invitation recorded ${time(invitation.at!)}`
    : `Waiting for an answer. Invitation sent ${time(invitation.at!)}`];
}

function Timeline({ guest: g }: { guest: RunView["guests"][number] }) {
  const entries = [
    ...g.sent.filter((s) => s.body).map((s) => ({
      at: s.at,
      title: `${s.status === "sent" ? "Sent" : s.status === "recorded" ? "Recorded, not emailed" : "Not sent yet"}: ${s.subject}`,
      text: s.body!, note: null as string | null,
    })),
    ...g.received.map((m) => ({
      at: m.at as string | null,
      title: m.addedByHost ? "Reply added by host"
        : `${{ reply: "Reply", auto: "Automatic message", bounce: "Delivery failure", notice: "Automatic notice" }[m.kind]} from ${m.from}`,
      text: m.text || "(no text)",
      note: [m.note, m.outcome && `How it was read: ${m.outcome}`].filter(Boolean).join("\n") || null,
    })),
  ].sort((a, b) => (a.at ?? "9").localeCompare(b.at ?? "9"));
  if (entries.length === 0) return null;
  return (
    <details>
      <summary className="flex min-h-11 cursor-pointer items-center text-sm underline">
        Emails and replies ({entries.length}) for {g.id}
      </summary>
      <ol className="flex flex-col gap-3 border-l-2 border-basil pl-3">
        {entries.map((e, i) => (
          <li key={i} className="text-sm">
            <p className="font-semibold">{e.title}</p>
            {e.at && <p className="text-slate">{time(e.at)}</p>}
            {e.note && <p className="whitespace-pre-line text-slate">{e.note}</p>}
            <p className="mt-1 whitespace-pre-wrap">{e.text}</p>
          </li>
        ))}
      </ol>
    </details>
  );
}

function AddReply({ token, guest, refresh }: { token: string; guest: string; refresh: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!text.trim()) return setMessage("Type what the guest said."); // W9
    setSaving(true);
    setMessage("");
    try {
      const response = await fetch(`/api/runs/${encodeURIComponent(token)}/reply`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ guest, text }),
      });
      const result = (await response.json()) as ReplyResponse;
      if (result.ok) {
        setText("");
        setOpen(false);
        setMessage("Reply added.");
        await refresh();
        setTimeout(refresh, 4000); // by then any email that follows has gone out
      } else setMessage(result.errors[0].message);
    } catch {
      setMessage("The reply could not be added. Check your connection and try again.");
    }
    setSaving(false);
  }

  return (
    <div className="flex flex-col items-start gap-2">
      <button type="button" className="inline-flex min-h-11 items-center text-sm underline" aria-expanded={open}
        onClick={() => { setOpen(!open); setMessage(""); }}>
        {open ? "Cancel" : "Add a reply"} for {guest}
      </button>
      {open && (
        <form onSubmit={save} className="flex w-full flex-col items-start gap-2">
          <label htmlFor={`reply-${guest}`} className="text-sm">What did {guest} say?</label>
          <textarea id={`reply-${guest}`} rows={3} maxLength={4000} value={text}
            onChange={(e) => setText(e.target.value)} className="w-full rounded-lg border border-slate/50 bg-panel p-2" />
          <p className="text-sm text-slate">
            It is read like an email reply, and the guest may get an email back. Test addresses are not emailed.
          </p>
          <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? "Reading…" : "Save reply"}</button>
        </form>
      )}
      <p role="status" className="text-sm">{message}</p>
    </div>
  );
}

function CheckButton({ token, refresh }: { token: string; refresh: () => Promise<void> }) {
  const [checking, setChecking] = useState(false);
  const [message, setMessage] = useState("");

  async function check() {
    setChecking(true);
    setMessage("");
    try {
      const response = await fetch(`/api/runs/${encodeURIComponent(token)}/check`, { method: "POST" });
      const result = (await response.json()) as CheckNowResponse;
      if (!result.ok) setMessage(result.errors[0].message);
      else if (result.busy) setMessage("A check is running or just ran. Try again in a few seconds.");
      else if (result.mailboxFailed) setMessage("The mailbox could not be read. Try again.");
      else if (result.waiting) setMessage(`Replies still being read: ${result.waiting}. Try again shortly.`);
      else setMessage(result.replies ? `New replies: ${result.replies}` : "No new replies.");
      await refresh();
    } catch {
      setMessage("The check did not finish. Check your connection and try again.");
    }
    setChecking(false);
  }

  return (
    <div className="flex flex-wrap items-center gap-3">
      <button type="button" className="btn btn-primary" onClick={check} disabled={checking}>
        {checking ? "Checking…" : "Check for replies"}
      </button>
      <p role="status">{message}</p>
    </div>
  );
}

function sentLine(email: RunView["hostEmails"][number] | undefined) {
  if (email?.status === "sent") return `Sent to the host at ${time(email.at!)}`;
  if (email?.status === "recorded") return "Test address: the report was recorded, not emailed to the host";
  return "Report not emailed"; // S4: never "Sent" unless it really went
}

function Report({ run }: { run: RunView }) {
  const [copied, setCopied] = useState("");
  const report = run.report!;
  const finalEmail = run.hostEmails.find((e) => e.kind === "E6");
  const escalations = run.hostEmails.filter((e) => e.kind === "E7");

  async function copy() {
    try {
      await navigator.clipboard.writeText(report.text);
      setCopied("Copied.");
    } catch {
      setCopied("Could not copy. Select the text and copy it.");
    }
  }

  return (
    <section aria-labelledby="report-heading" className="flex flex-col gap-3 rounded-xl border-2 border-basil bg-panel p-4">
      <h2 id="report-heading" className="font-display text-2xl">Final headcount</h2>
      {report.incomplete && <p role="alert" className="font-semibold text-brick">Check before forwarding.</p>}
      <pre data-testid="final-report" className="overflow-x-auto rounded-lg border border-slate/30 p-3 font-mono text-sm">
        {report.text}
      </pre>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="btn btn-primary" onClick={copy}>Copy report</button>
        <p role="status">{copied}</p>
      </div>
      <p className="font-semibold">{sentLine(finalEmail)}</p>
      <p>Not sent to the caterer. Check it, then forward it yourself.</p>

      <div data-testid="escalations" className="flex flex-col gap-2">
        {escalations.map((e) => (
          <div key={e.subject} className="rounded-lg border border-brick px-3 py-2 wrap-anywhere">
            <p className="font-semibold">{e.subject}</p>
            <p className="whitespace-pre-wrap text-sm">{e.body}</p>
          </div>
        ))}
      </div>

      <details>
        <summary className="flex min-h-11 cursor-pointer items-center underline">
          Emails to the host ({run.hostEmails.length})
        </summary>
        <ul className="flex flex-col gap-3">
          {run.hostEmails.map((e) => (
            <li key={e.subject} className="text-sm wrap-anywhere">
              <p className="font-semibold">{e.subject}</p>
              <p className="text-slate">
                To {e.to}: {e.status === "sent" ? `sent ${time(e.at!)}` : e.status === "recorded" ? "recorded, not emailed" : "not sent yet"}
              </p>
              <p className="mt-1 whitespace-pre-wrap">{e.body}</p>
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}

function Run({ run, stale, token, refresh }: {
  run: RunView; stale: boolean; token: string; refresh: () => Promise<void>;
}) {
  const vips = run.guests.filter((g) => g.vip).length;
  return (
    <main className={SHELL}>
      <header className="flex flex-col gap-2">
        <Link href="/" className="inline-flex min-h-11 items-center self-start font-display text-2xl underline">
          Basil &amp; Brass
        </Link>
        <h1 className="font-display text-4xl text-balance wrap-anywhere">{run.eventName}</h1>
        <p className="wrap-anywhere">
          {run.eventId} · {run.capacity} {run.capacity === 1 ? "seat" : "seats"} · {run.guests.length}{" "}
          {run.guests.length === 1 ? "guest" : "guests"}, {vips} VIP
        </p>
      </header>

      <section className="flex flex-col gap-3 rounded-xl border border-slate/30 bg-panel p-4">
        <p role="status" data-testid="run-status" className="font-semibold">{statusLine(run)}</p>
        {stale && <p role="status">Reconnecting. This may be out of date.</p>}
        {run.closesAt && (run.stage === "sending" || run.stage === "collecting") && (
          <p>The list closes at {time(run.closesAt)}. The report is made within about a minute of that.</p>
        )}
        {run.emailProblem && (
          <p role="alert" className="rounded-lg border border-brick px-3 py-2">
            <span className="font-semibold text-brick">Email is waiting. </span>
            {run.emailProblem} Use Check for replies to try again.
          </p>
        )}
        {run.replacedBy && (
          <Link href={`/e/${run.replacedBy}`} className="inline-flex min-h-11 items-center self-start underline">
            A corrected list replaced this run. Open it
          </Link>
        )}
        {run.stage !== "stopped" && (run.stage !== "done" || run.unsent) && (
          <CheckButton token={token} refresh={refresh} />
        )}
        <p className="text-sm text-slate">Keep this page’s link. It is the way back to this event.</p>
      </section>

      {run.report && <Report run={run} />}

      <section aria-labelledby="guests-heading" className="rounded-xl border border-slate/30 bg-panel p-4">
        <h2 id="guests-heading" className="font-display text-2xl">Guests</h2>
        <ul className="mt-2 divide-y divide-slate/20">
          {run.guests.map((g) => {
            const [icon, text] = guestStatus(g);
            return (
              <li key={g.id} data-testid="guest-row" className="flex flex-col gap-1 py-3 wrap-anywhere">
                <p>
                  <b>{g.id}</b> {g.name}{" "}
                  {g.vip && <span className="rounded-md bg-brass px-1.5 font-semibold">VIP</span>}
                </p>
                <p className="text-sm text-slate">{g.email}</p>
                <p className="text-sm"><span aria-hidden="true">{icon} </span>{text}</p>
                {g.testAddress && <p className="text-sm text-slate">Test address: recorded, not emailed</p>}
                {g.hostNote && <p className="text-sm">From their reply: {g.hostNote}</p>}
                <Timeline guest={g} />
                {run.canAddReply && <AddReply token={token} guest={g.id} refresh={refresh} />}
              </li>
            );
          })}
        </ul>
      </section>
    </main>
  );
}
