"use client";

// Who said what: one list in file order, narrowed by group or search, so rows never jump or lose focus.
import { useState } from "react";
import type { RunView, SentEmail } from "@/lib/runs";
import type { Group, GuestView } from "@/lib/room";
import type { ReplyResponse } from "@/app/api/runs/[token]/reply/route";
import { Icon, type IconName } from "./icons";
import { time } from "./time";

const GROUPS: Record<Group, { name: string; icon: IconName; colour: string }> = {
  coming: { name: "Coming", icon: "check", colour: "text-basil" },
  waitlist: { name: "Waitlist", icon: "queue", colour: "text-plum" },
  waiting: { name: "Waiting", icon: "clock", colour: "text-slate" },
  notComing: { name: "Not coming", icon: "cross", colour: "text-slate" },
};

const invited = (s: SentEmail) => s.status === "sent" || s.status === "recorded";
const people = (n: number) => `${n} ${n === 1 ? "person" : "people"}`;

/** The status in words. */
function words(g: GuestView, group: Group, final: boolean) {
  if (g.result === "ATTENDING") return `Attending: ${g.seats} ${g.seats === 1 ? "seat" : "seats"}`;
  if (g.result === "WAITLISTED") return "Waitlisted";
  if (g.result === "NO_REPLY") return "No reply";
  if (g.result === "DECLINED") return "Declined";
  if (g.received.some((m) => m.pending) && !final) return "Reply is being read";
  const extra = g.unconfirmed ? ". An extra guest is not confirmed" : "";
  const stop = g.optedOut ? ". Asked us to stop emailing" : "";
  if (g.answer === "yes") {
    return `${group === "waitlist" ? "Said yes, would wait" : "Said yes"}: ${people(g.extras + 1)}${extra}${stop}`;
  }
  if (g.answer === "no") return `Not coming${stop}`;
  if (g.heldBack) return "Said no earlier, will not be emailed";
  if (g.bounced) return "Could not deliver: the address bounced";
  if (g.answer === "unclear") return "Unclear answer, waiting";
  const invitation = g.sent[0];
  if (!invitation) return "No invitation saved for this guest";
  if (invitation.status === "failed") return "Could not send the invitation";
  if (!invited(invitation)) return "Invitation waiting to be sent";
  return "Waiting for an answer";
}

function Timeline({ guest: g }: { guest: GuestView }) {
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

function AddReply({ token, guest, refresh, announce }: {
  token: string; guest: string; refresh: () => Promise<void>; announce: (text: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);
  const [message, setShown] = useState("");
  const setMessage = (value: string) => {
    setShown(value);
    announce(value && `${guest}: ${value}`);
  };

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
            onChange={(e) => setText(e.target.value)} className="w-full rounded-lg border border-slate bg-panel p-2" />
          <p className="text-sm text-slate">
            It is read like an email reply, and the guest may get an email back. Test addresses are not emailed.
          </p>
          <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? "Reading…" : "Save reply"}</button>
        </form>
      )}
      {message && <p className="text-sm">{message}</p>}
    </div>
  );
}

export function Guests({ run, groupOf, final, token, refresh }: {
  run: RunView; groupOf: (g: GuestView) => Group; final: boolean; token: string; refresh: () => Promise<void>;
}) {
  const [filter, setFilter] = useState<Group | "all">("all");
  const [search, setSearch] = useState("");
  const [said, setSaid] = useState("");
  const wanted = search.trim().toLowerCase();
  const shown = run.guests.filter((g) =>
    (filter === "all" || groupOf(g) === filter) && `${g.id} ${g.name} ${g.email}`.toLowerCase().includes(wanted));
  const choices = [
    { key: "all" as const, name: "All", count: run.guests.length },
    ...(Object.keys(GROUPS) as Group[]).map((key) =>
      ({ key, name: GROUPS[key].name, count: run.guests.filter((g) => groupOf(g) === key).length })),
  ];

  return (
    <section aria-labelledby="guests-heading" className="flex flex-col gap-3 rounded-xl border border-slate/30 bg-panel p-4">
      <h2 id="guests-heading" className="font-display text-2xl">Guests</h2>
      <p role="status" className="sr-only">{said}</p>
      <div role="group" aria-label="Show a group" className="flex flex-wrap gap-2">
        {choices.map((c) => (
          <button key={c.key} type="button" aria-pressed={filter === c.key} onClick={() => setFilter(c.key)}
            className={`btn px-3 ${filter === c.key ? "btn-primary" : "btn-secondary"}`}>
            {c.name} {c.count}
          </button>
        ))}
      </div>
      <label className="flex flex-col gap-1 text-sm">
        Search guests
        <input type="search" value={search} onChange={(e) => setSearch(e.target.value)}
          className="min-h-11 w-full min-w-0 rounded-lg border border-slate bg-panel px-3 text-base" />
      </label>
      {shown.length === 0 && <p role="status">No guests match. Choose All or clear the search.</p>}
      <ul className="divide-y divide-slate/20">
        {shown.map((g) => {
          const group = groupOf(g);
          const reply = g.received.findLast((m) => m.kind === "reply");
          return (
            <li key={g.id} data-testid="guest-row" className="flex flex-col gap-1 py-3 wrap-anywhere">
              <p>
                <b>{g.id}</b> {g.name}{" "}
                {g.vip && <span className="rounded-md bg-brass px-1.5 font-semibold">VIP</span>}
              </p>
              <p className="text-sm text-slate">{g.email}</p>
              <p className={`flex items-start gap-1.5 font-semibold ${GROUPS[group].colour}`}>
                <Icon name={GROUPS[group].icon} className="mt-1 size-4" />
                <span>{words(g, group, final)}</span>
              </p>
              {reply && <p className="text-sm text-slate">Replied {time(reply.at)}</p>}
              {g.testAddress && <p className="text-sm text-slate">Test address: recorded, not emailed</p>}
              {g.hostNote && <p className="text-sm">From their reply: {g.hostNote}</p>}
              <Timeline guest={g} />
              {run.canAddReply && <AddReply token={token} guest={g.id} refresh={refresh} announce={setSaid} />}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
