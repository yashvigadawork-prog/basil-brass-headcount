"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import type { RunView } from "@/lib/runs";
import type { RunResponse } from "@/app/api/runs/[token]/route";
import { NotFoundMessage } from "@/app/not-found-message";

type State =
  | { kind: "loading" }
  | { kind: "ready"; run: RunView }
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
  const refresh = useCallback(() => load(token).then(setState), [token]);
  useEffect(() => {
    refresh();
  }, [refresh]);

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
  return <Run run={state.run} />;
}

const STAGE: Record<RunView["stage"], string> = {
  sending: "Event created. No emails have been sent: sending is not built yet.",
  collecting: "Collecting replies",
  closing: "Closing",
  done: "Done",
  stopped: "Stopped. No more emails will be sent for this run.",
};

function Run({ run }: { run: RunView }) {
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

      <section className="flex flex-col gap-2 rounded-xl border border-slate/30 bg-panel p-4">
        <p data-testid="run-status" className="font-semibold">{STAGE[run.stage]}</p>
        {run.replacedBy && (
          <Link href={`/e/${run.replacedBy}`} className="inline-flex min-h-11 items-center self-start underline">
            A corrected list replaced this run. Open it
          </Link>
        )}
        <p className="text-sm text-slate">Keep this page’s link. It is the way back to this event.</p>
      </section>

      <section aria-labelledby="guests-heading" className="rounded-xl border border-slate/30 bg-panel p-4">
        <h2 id="guests-heading" className="font-display text-2xl">Guests</h2>
        <ul className="mt-2 divide-y divide-slate/20">
          {run.guests.map((g) => (
            <li key={g.id} data-testid="guest-row" className="flex flex-col gap-1 py-3 wrap-anywhere">
              <p>
                <b>{g.id}</b> {g.name}{" "}
                {g.vip && <span className="rounded-md bg-brass px-1.5 font-semibold">VIP</span>}
              </p>
              <p className="text-sm text-slate">{g.email}</p>
              <p className="text-sm">
                <span aria-hidden="true">{g.heldBack ? "✕ " : "… "}</span>
                {g.heldBack ? "Not coming: said no earlier, will not be emailed" : "Waiting for an answer"}
              </p>
              {g.testAddress && <p className="text-sm text-slate">Test address: will be recorded, not emailed</p>}
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}
