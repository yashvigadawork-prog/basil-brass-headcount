"use client";

// Who said what: one list in file order, narrowed by group or search, so rows never jump or lose focus.
import { useState } from "react";
import type { RunView, SentEmail } from "@/lib/runs";
import type { Group, GuestView } from "@/lib/room";
import type { ReplyResponse } from "@/app/api/runs/[token]/reply/route";
import { Icon, type IconName } from "./icons";
import { time } from "./time";

const GROUPS: Record<Group, { name: string; icon: IconName; colour: string }> = {
  coming: { name: "Coming", icon: "check", colour: "bg-basil/12 text-basil-deep" },
  waitlist: { name: "Waitlist", icon: "queue", colour: "bg-plum/12 text-plum" },
  waiting: { name: "Waiting", icon: "clock", colour: "bg-brass/22 text-brass-text" },
  notComing: { name: "Not coming", icon: "cross", colour: "bg-slate/12 text-slate" },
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
      <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-basil underline underline-offset-4">
        Emails and replies ({entries.length}) for {g.id}
      </summary>
      <ol className="mb-2 divide-y divide-line bg-page px-4">
        {entries.map((e, i) => (
          <li key={i} className="py-3 text-sm">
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
      <button type="button" className="inline-flex min-h-11 cursor-pointer items-center text-sm font-semibold text-basil underline underline-offset-4" aria-expanded={open}
        onClick={() => { setOpen(!open); setMessage(""); }}>
        {open ? "Cancel" : "Add a reply"} for {guest}
      </button>
      {open && (
        <form onSubmit={save} className="flex w-full flex-col items-start gap-2">
          <label htmlFor={`reply-${guest}`} className="text-sm">What did {guest} say?</label>
          <textarea id={`reply-${guest}`} rows={3} maxLength={4000} value={text}
            onChange={(e) => setText(e.target.value)} className="field" />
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
    <section aria-labelledby="guests-heading" className="panel flex flex-col gap-4">
      <h2 id="guests-heading" className="title">Guests</h2>
      <p role="status" className="sr-only">{said}</p>
      <div role="group" aria-label="Show a group" className="flex flex-wrap gap-2">
        {choices.map((c) => (
          <button key={c.key} type="button" aria-pressed={filter === c.key} onClick={() => setFilter(c.key)} className="chip">
            {c.name} {c.count}
          </button>
        ))}
      </div>
      <label className="flex flex-col gap-1 text-sm">
        Search guests
        <input type="search" value={search} onChange={(e) => setSearch(e.target.value)}
          placeholder="Name, ID or email" className="field placeholder:text-slate" />
      </label>
      {shown.length === 0 && <p role="status">No guests match. Choose All or clear the search.</p>}
      <ul className="divide-y divide-line border-t border-line">
        {shown.map((g) => {
          const group = groupOf(g);
          const reply = g.received.findLast((m) => m.kind === "reply");
          return (
            <li key={g.id} data-testid="guest-row" className="flex flex-col gap-2 py-4 wrap-anywhere">
              <div className="flex flex-col gap-2 md:flex-row md:items-start md:justify-between md:gap-6">
                <div className="min-w-0">
                  <p className="text-lg">
                    <b>{g.name}</b> <span className="text-sm text-slate">{g.id}</span>
                    {g.vip && <> <span className="vip">VIP</span></>}
                  </p>
                  <p className="text-sm text-slate">{g.email}</p>
                  {g.testAddress && <p className="text-sm text-slate">Test address: recorded, not emailed</p>}
                </div>
                <div className="flex flex-col items-start gap-1 md:max-w-[55%] md:items-end md:text-right">
                  <p className={`inline-flex items-start gap-1.5 rounded-2xl px-3 py-1 text-sm font-semibold ${GROUPS[group].colour}`}>
                    <Icon name={GROUPS[group].icon} className="mt-0.5 size-4" />
                    <span>{words(g, group, final)}</span>
                  </p>
                  {reply && <p className="text-sm text-slate">Replied {time(reply.at)}</p>}
                </div>
              </div>
              {g.hostNote && <p className="text-sm">From their reply: {g.hostNote}</p>}
              <div className="flex flex-wrap items-start gap-x-6 *:min-w-0 has-[details[open]]:flex-col has-[form]:flex-col has-[details[open]]:*:w-full has-[form]:*:w-full">
                <Timeline guest={g} />
                {run.canAddReply && <AddReply token={token} guest={g.id} refresh={refresh} announce={setSaid} />}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
