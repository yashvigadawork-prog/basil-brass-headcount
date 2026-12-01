"use client";

// The event screen answers four questions, once each (5.3): where are we, how full is the room,
// who said what, and what do I need to do.
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import type { RunView } from "@/lib/runs";
import { needsYou, room } from "@/lib/room";
import { remember } from "@/lib/recent";
import type { RunResponse } from "@/app/api/runs/[token]/route";
import { NotFoundMessage } from "@/app/not-found-message";
import { Brand, Simple } from "@/app/brand";
import { CheckButton, CopyButton, Countdown, StageBar, StopButton } from "./controls";
import { Guests } from "./guests";
import { Report } from "./report";
import { RoomPanel, SidePanel } from "./room-panel";
import { time } from "./time";

type State =
  | { kind: "loading" }
  | { kind: "ready"; run: RunView; loadedAt: number; announce: string; stale?: boolean }
  | { kind: "missing" }
  | { kind: "failed"; message: string };

export function Loading() {
  return (
    <main className="flex w-full flex-1 flex-col">
      <header className="night masthead">
        <div className="wrap flex flex-col gap-6 py-6 pb-10">
          <div><Brand /></div>
          <p role="status" className="font-display text-3xl">Loading the event…</p>
        </div>
      </header>
    </main>
  );
}

async function load(token: string): Promise<State> {
  try {
    const response = await fetch(`/api/runs/${encodeURIComponent(token)}`, { cache: "no-store" });
    if (response.status === 404) return { kind: "missing" };
    const result = (await response.json()) as RunResponse;
    return result.ok
      ? { kind: "ready", run: result.run, loadedAt: Date.now(), announce: "" }
      : { kind: "failed", message: result.errors[0].message };
  } catch {
    return { kind: "failed", message: "The event could not be loaded. Check your connection." };
  }
}

/** For screen readers: who has replied since the last look. */
function newReplies(before: RunView, after: RunView) {
  const count = (run: RunView, id: string) => run.guests.find((g) => g.id === id)?.received.length ?? 0;
  const who = after.guests.filter((g) => count(after, g.id) > count(before, g.id)).map((g) => `${g.id} ${g.name}`);
  return who.length ? `New reply from ${who.join(", ")}` : "";
}

export function EventView({ token }: { token: string }) {
  const [state, setState] = useState<State>({ kind: "loading" });
  const refresh = useCallback(
    () => load(token).then((next) => setState((before) => {
      if (before.kind !== "ready") return next;
      // W13: a failed refresh keeps the last data on screen.
      if (next.kind === "failed") return { ...before, stale: true };
      return next.kind === "ready" ? { ...next, announce: newReplies(before.run, next.run) || before.announce } : next;
    })),
    [token],
  );
  useEffect(() => {
    refresh();
  }, [refresh]);

  const eventId = state.kind === "ready" ? state.run.eventId : null;
  const eventName = state.kind === "ready" ? state.run.eventName : null;
  useEffect(() => {
    if (!eventId || !eventName) return;
    remember({ token, eventId, eventName });
    document.title = `${eventId} ${eventName} | Basil & Brass`;
    return () => {
      document.title = "Basil & Brass headcount";
    };
  }, [token, eventId, eventName]);

  // Follow the invitations as they go out.
  const sending = state.kind === "ready" && state.run.stage === "sending";
  useEffect(() => {
    if (!sending) return;
    const timer = setInterval(refresh, 3000);
    return () => clearInterval(timer);
  }, [sending, refresh]);

  // T6: while there is work left, this open page also asks for a check, in case the timer is down.
  const working = state.kind === "ready" &&
    (["sending", "collecting", "closing"].includes(state.run.stage) || state.run.unsent || state.run.watchingLate);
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
      <Simple title="The event could not be loaded">
        <p role="status" className="text-lg font-semibold">{state.message}</p>
        <button type="button" className="btn btn-primary" onClick={() => {
          setState({ kind: "loading" });
          refresh();
        }}>
          Retry
        </button>
      </Simple>
    );
  }
  return <Run {...state} token={token} refresh={refresh} />;
}

function statusLine(run: RunView) {
  const toInvite = run.guests.filter((g) => !g.heldBack);
  const done = toInvite.filter((g) => g.sent[0]?.status === "sent" || g.sent[0]?.status === "recorded").length;
  if (run.stage === "sending") return `Sending invitations: ${done} of ${toInvite.length} sent`;
  if (run.stage === "stopped") return "Stopped. No more emails will be sent for this event.";
  if (run.stage === "closing") return "Closing: waiting for the last replies to be read";
  if (run.stage === "done") return "Done. The list is closed.";
  const failed = toInvite.length - done;
  return `Invitations sent: ${done} of ${toInvite.length}${failed ? `. Could not send: ${failed}` : ""}. Collecting replies.`;
}

function Run({ run, loadedAt, announce, stale, token, refresh }: Extract<State, { kind: "ready" }> & {
  token: string; refresh: () => Promise<void>;
}) {
  const vips = run.guests.filter((g) => g.vip).length;
  const state = room(run);
  const live = ["sending", "collecting", "closing"].includes(run.stage);
  return (
    <main className="flex w-full flex-1 flex-col">
      <header className="night masthead">
        <div className="wrap flex flex-col gap-6 py-6 pb-8">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Brand />
            <CopyButton label="Copy event link" text={() => window.location.href} className="btn btn-ghost" />
          </div>
          <div className="flex flex-col gap-2">
            <h1 className="font-display text-4xl leading-tight wrap-anywhere sm:text-5xl">{run.eventName}</h1>
            <p className="text-mist wrap-anywhere">
              {run.eventId} · {run.capacity} {run.capacity === 1 ? "seat" : "seats"} · {run.guests.length}{" "}
              {run.guests.length === 1 ? "guest" : "guests"}, {vips} VIP
            </p>
          </div>
          <section aria-label="Where the event is" className="flex flex-col gap-4 border-t border-ivory/20 pt-5 md:flex-row md:items-end md:justify-between">
            <div className="flex flex-col gap-3">
              <StageBar stage={run.stage} />
              <p role="status" data-testid="run-status" className="text-lg font-semibold">{statusLine(run)}</p>
              <p role="status" className={stale ? "font-semibold text-ember" : "sr-only"}>
                {stale ? "Reconnecting. This may be out of date." : ""}
              </p>
              {run.replacedBy && (
                <Link href={`/e/${run.replacedBy}`} className="link">A corrected list replaced this run. Open it</Link>
              )}
            </div>
            {run.closesAt && live && (
              <div className="shrink-0 md:text-right">
                {run.stage !== "closing" && <Countdown closesAt={run.closesAt} />}
                <p className="text-sm text-mist">Close time: {time(run.closesAt)}</p>
              </div>
            )}
          </section>
          <p className="text-sm text-mist">This page’s link is the way back to the event. Anyone who has it can see the guest list.</p>
        </div>
      </header>

      <div className="wrap flex flex-col gap-6 py-8">
        {run.report && <Report run={run} />}

        <div className="grid items-start gap-6 *:min-w-0 md:grid-cols-[3fr_2fr]">
          <RoomPanel state={state} capacity={run.capacity} />
          <SidePanel state={state} needs={needsYou(run, state, loadedAt)}>
            {(live || run.unsent || run.watchingLate) && run.stage !== "stopped" && (
              <div className="flex flex-col gap-1 border-t border-line pt-4">
                <CheckButton token={token} refresh={refresh} />
                <p className="text-sm text-slate">While this page is open it also checks every 20 seconds.</p>
              </div>
            )}
            {live && <StopButton token={token} refresh={refresh} />}
          </SidePanel>
        </div>

        <p role="status" className="sr-only">{announce}</p>
        <Guests run={run} groupOf={state.group} final={state.final} token={token} refresh={refresh} />
      </div>
    </main>
  );
}
