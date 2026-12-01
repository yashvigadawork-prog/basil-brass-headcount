"use client";

// The header and the host's buttons.
import { useEffect, useRef, useState } from "react";
import type { Stage } from "@/lib/runs";
import type { CheckNowResponse } from "@/app/api/runs/[token]/check/route";
import type { StopResponse } from "@/app/api/runs/[token]/stop/route";
import { Icon } from "./icons";

const STAGES = ["Checking", "Sending", "Collecting", "Closing", "Done"];
const AT: Record<Exclude<Stage, "stopped">, number> = { sending: 1, collecting: 2, closing: 3, done: 4 };

export function StageBar({ stage }: { stage: Stage }) {
  if (stage === "stopped") {
    return <p className="flex items-center gap-2 font-semibold text-ember"><Icon name="cross" />Stopped</p>;
  }
  return (
    <ol aria-label="Event stage" className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
      {STAGES.map((name, i) => {
        const done = i < AT[stage] || stage === "done";
        const current = i === AT[stage] && stage !== "done";
        return (
          <li key={name} aria-current={current ? "step" : undefined}
            className={`flex items-center gap-1.5 ${current ? "font-bold text-brass-light" : done ? "text-ivory" : "text-mist"}`}>
            {done ? <Icon name="check" className="size-4 text-brass" />
              : <span aria-hidden="true" className={`size-2.5 rounded-full border-2 border-current ${current ? "bg-current" : ""}`} />}
            {name}
            {done && <span className="sr-only"> done</span>}
          </li>
        );
      })}
    </ol>
  );
}

/** Not a live region, so it is not read out every second (5.6). */
export function Countdown({ closesAt }: { closesAt: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const left = Math.max(0, Math.ceil((Date.parse(closesAt) - now) / 1000));
  if (left === 0) return <p className="text-3xl font-bold text-brass-light">Closing now</p>;
  const [h, m, s] = [Math.floor(left / 3600), Math.floor((left % 3600) / 60), left % 60];
  const two = (n: number) => String(n).padStart(2, "0");
  return (
    <p className={`text-3xl font-bold tabular-nums sm:text-4xl ${left <= 60 ? "text-ember" : "text-brass-light"}`}>
      Closes in {h ? `${h}:` : ""}{two(m)}:{two(s)}
    </p>
  );
}

export function CopyButton({ label, text, className = "btn btn-secondary" }: {
  label: string; text: () => string; className?: string;
}) {
  const [message, setMessage] = useState("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(text());
      setMessage("Copied.");
    } catch {
      setMessage(`Could not copy. ${label === "Copy event link" ? "Copy the address from the address bar." : "Select the text and copy it."}`);
    }
  }
  return (
    <div className="flex flex-wrap items-center gap-3">
      <button type="button" className={className} onClick={copy}>{label}</button>
      <p role="status">{message}</p>
    </div>
  );
}

export function CheckButton({ token, refresh }: { token: string; refresh: () => Promise<void> }) {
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
    <div className="flex flex-col items-start gap-1">
      <button type="button" className="btn btn-primary" onClick={check} disabled={checking}>
        {checking ? "Checking…" : "Check for replies"}
      </button>
      <p role="status">{message}</p>
    </div>
  );
}

/** W10: confirmed on the page, with no browser pop-up. */
export function StopButton({ token, refresh }: { token: string; refresh: () => Promise<void> }) {
  const [asking, setAsking] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [message, setMessage] = useState("");
  const keep = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const wasAsking = useRef(false);

  // Focus goes to the safe choice, and back to where it came from.
  useEffect(() => {
    if (asking) keep.current?.focus();
    else if (wasAsking.current) opener.current?.focus();
    wasAsking.current = asking;
  }, [asking]);

  async function stop() {
    setStopping(true);
    setMessage("");
    try {
      const response = await fetch(`/api/runs/${encodeURIComponent(token)}/stop`, { method: "POST" });
      const result = (await response.json()) as StopResponse;
      if (!result.ok) setMessage(result.errors[0].message);
      await refresh();
    } catch {
      setMessage("The event could not be stopped. Check your connection and try again.");
    }
    setStopping(false);
    setAsking(false);
  }

  return (
    <div className="flex flex-col items-start gap-2">
      {asking ? (
        <div role="group" aria-labelledby="stop-question" className="flex flex-col gap-2 border-t border-brick pt-3">
          <p id="stop-question" className="font-semibold">Stop this event? No more emails will go out, and it cannot be restarted.</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn border-brick bg-brick text-white" onClick={stop} disabled={stopping}>
              {stopping ? "Stopping…" : "Yes, stop it"}
            </button>
            <button ref={keep} type="button" className="btn btn-secondary" onClick={() => setAsking(false)} disabled={stopping}>
              Keep it running
            </button>
          </div>
        </div>
      ) : (
        <button ref={opener} type="button" className="btn btn-danger" onClick={() => setAsking(true)}>
          Stop event
        </button>
      )}
      <p role="status">{message}</p>
    </div>
  );
}
