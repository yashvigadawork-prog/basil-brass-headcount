"use client";

import { useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { MAX_BYTES, ONE_FILE, TOO_BIG } from "@/lib/limits";
import { parseRecent, recentText } from "@/lib/recent";
import type { Issue } from "@/lib/check-file";
import type { Emailed } from "@/lib/file-errors";
import type { Mode, Previous } from "@/lib/runs";
import type { CheckResponse, Preview } from "./api/check/route";
import type { UploadResponse } from "./api/upload/route";
import { Brand } from "./brand";

type State =
  | { kind: "empty" }
  | { kind: "checking"; name: string }
  | { kind: "errors"; errors: Issue[]; warnings: string[]; emailed?: Emailed }
  | { kind: "ready"; preview: Preview; warnings: string[]; previous: Previous | null; file: File }
  | { kind: "failed"; message: string; file: File };

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const localError = (message: string): State =>
  ({ kind: "errors", warnings: [], errors: [{ sheet: null, row: null, column: null, message }] });

export function Start() {
  const [state, setState] = useState<State>({ kind: "empty" });
  const [dragging, setDragging] = useState(false);
  const latest = useRef(0);

  async function check(files: File[]) {
    if (files.length === 0) return;
    const turn = ++latest.current; // a slow earlier check must not overwrite a newer one
    if (files.length > 1) return setState(localError(ONE_FILE));
    const [file] = files;
    if (file.size > MAX_BYTES) return setState(localError(TOO_BIG));
    setState({ kind: "checking", name: file.name });
    let next: State;
    try {
      const body = new FormData();
      body.set("file", file);
      const response = await fetch("/api/check", { method: "POST", body });
      const result = (await response.json()) as CheckResponse;
      if (response.status >= 500) throw new Error("server");
      next = result.ok
        ? { kind: "ready", preview: result.preview, warnings: result.warnings, previous: result.previous, file }
        : { kind: "errors", errors: result.errors, warnings: result.warnings ?? [], emailed: result.emailed };
    } catch {
      next = {
        kind: "failed",
        file,
        message: navigator.onLine
          ? "The server could not check the file. Try again."
          : "You are offline. Reconnect, then try again.",
      };
    }
    if (turn === latest.current) setState(next);
  }

  const status = {
    empty: "",
    checking: state.kind === "checking" ? `Checking ${state.name}` : "",
    errors: state.kind === "errors" ? `The file could not be used. ${plural(state.errors.length, "problem")} found.` : "",
    ready: "The file is ready.",
    failed: state.kind === "failed" ? state.message : "",
  }[state.kind];

  const compact = state.kind === "ready" || state.kind === "errors";
  return (
    <main
      className="flex w-full flex-1 flex-col"
      onDragOver={(e) => {
        e.preventDefault(); // otherwise the browser opens a dropped file
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        check([...e.dataTransfer.files]);
      }}
    >
      <header className="night masthead">
        <div className={`wrap flex flex-col gap-6 py-6 ${compact ? "pb-10" : "pb-24"}`}>
          <div><Brand /></div>
          <h1 className="max-w-2xl font-display text-4xl leading-tight sm:text-6xl">Get a headcount you can trust.</h1>
          {!compact && (
            <>
              <p className="max-w-xl text-lg text-mist">
                Upload one guest list. Every guest is invited by email, their replies are read, quiet guests are
                reminded, and you get the final count.
              </p>
              <ol aria-label="How it works" className="flex flex-col gap-3 sm:flex-row sm:gap-8">
                {["Upload your guest list", "Guests reply by email", "You get the final headcount"].map((step, i) => (
                  <li key={step} className="flex items-center gap-3">
                    <span aria-hidden="true" className="flex size-8 items-center justify-center rounded-full border border-brass text-sm font-bold text-brass-light">{i + 1}</span>
                    {step}
                  </li>
                ))}
              </ol>
            </>
          )}
        </div>
      </header>

      <div className={`wrap flex flex-col gap-6 pb-12 ${compact ? "pt-6" : "-mt-12"}`}>
        <p role="status" className={status ? "flex items-center gap-3 text-lg font-semibold" : "sr-only"}>
          {state.kind === "checking" && (
            <span aria-hidden="true" className="size-5 shrink-0 animate-spin rounded-full border-2 border-basil border-t-transparent motion-reduce:animate-none" />
          )}
          {status}
        </p>

        {state.kind === "errors" && <Errors errors={state.errors} warnings={state.warnings} emailed={state.emailed} />}
        {state.kind === "ready" && (
          <Ready
            preview={state.preview}
            warnings={state.warnings}
            previous={state.previous}
            file={state.file}
            onRejected={(errors, warnings, emailed) => setState({ kind: "errors", errors, warnings, emailed })}
            onDone={() => setState({ kind: "empty" })}
          />
        )}
        {state.kind === "failed" && (
          <button type="button" onClick={() => check([state.file])} className="btn btn-primary self-start">
            Retry
          </button>
        )}

        <div
          className={`flex flex-col items-center gap-4 rounded-xl border-2 border-dashed px-4 text-center ${
            compact ? "py-6" : "py-12"
          } ${dragging ? "border-basil bg-brass-light/40" : "border-brass-text bg-panel"}`}
        >
          {!compact && (
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"
              strokeLinecap="round" strokeLinejoin="round" className="size-12 text-brass-text">
              <path d="M12 16V4m0 0L7.5 8.5M12 4l4.5 4.5M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4" />
            </svg>
          )}
          <div>
            <p className="font-display text-2xl">{dragging ? "Drop the file to check it" : "Drop your guest list here (.xlsx)"}</p>
            <p className="mt-1 text-sm text-slate">One event per file, up to 200 guests</p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-x-6 gap-y-2">
            <input
              id="file"
              data-testid="file-input"
              type="file"
              accept=".xlsx"
              className="peer sr-only"
              onChange={(e) => {
                check([...(e.target.files ?? [])]);
                e.target.value = ""; // so the same file can be chosen again after fixing it
              }}
            />
            <label
              htmlFor="file"
              className={`btn peer-focus-visible:outline-3 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-text ${
                state.kind === "ready" ? "btn-secondary" : "btn-primary"
              }`}
            >
              {state.kind === "empty" ? "Choose file" : "Choose another file"}
            </label>
            <a href="/BasilBrass_Input_Template.xlsx" download className="link">Download template</a>
          </div>
          <p className="max-w-md text-sm text-slate">
            Checking a file sends nothing to guests. If it has errors, they may be emailed to the host.
          </p>
        </div>

        {state.kind === "empty" && <RecentEvents />}
      </div>
    </main>
  );
}

const noUpdates = () => () => {};

function RecentEvents() {
  // Empty on the server, then filled from this browser.
  const events = parseRecent(useSyncExternalStore(noUpdates, recentText, () => "[]"));
  if (events.length === 0) return null;
  return (
    <section aria-labelledby="recent-heading" className="panel flex flex-col gap-2">
      <h2 id="recent-heading" className="title">Recent events</h2>
      <p className="text-sm text-slate">Only this browser keeps this list.</p>
      <ul className="divide-y divide-line">
        {events.map((e) => (
          <li key={e.token}>
            <Link href={`/e/${e.token}`} className="flex min-h-14 items-center justify-between gap-3 py-2 wrap-anywhere hover:bg-brass-light/25">
              <span><b>{e.eventName}</b> <span className="text-sm text-slate">{e.eventId}</span></span>
              <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="size-4 shrink-0 text-brass-text"><path d="M6 3l5 5-5 5" /></svg>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Warnings({ warnings }: { warnings: string[] }) {
  if (warnings.length === 0) return null;
  return (
    <ul className="flex flex-col gap-2">
      {warnings.map((w) => (
        <li key={w} className="border-t border-brass-text pt-2">
          <span className="font-semibold text-brass-text">Note: </span>
          {w}
        </li>
      ))}
    </ul>
  );
}

function Errors({ errors, warnings, emailed }: { errors: Issue[]; warnings: string[]; emailed?: Emailed }) {
  const sheets = [...new Set(errors.map((e) => e.sheet ?? "File"))];
  const missingCell = errors.some((e) => e.row !== null && e.message.endsWith("is missing") && !e.message.startsWith("Column"));
  return (
    <section data-testid="error-list" className="panel flex flex-col gap-4 border-brick">
      <p className="text-lg font-semibold">No emails were sent to guests. Fix these in Excel, save, then choose the file again.</p>
      {emailed && (
        <div className="wrap-anywhere">
          <p>
            {emailed.status === "sent" && `We also emailed these errors to ${emailed.to}.`}
            {emailed.status === "recorded" && `Test address: the email to ${emailed.to} was recorded, not emailed.`}
            {emailed.status === "not-sent" && `We could not email these errors to ${emailed.to}. Use the list below.`}
          </p>
          {emailed.status === "recorded" && (
            <details>
              <summary className="flex min-h-11 cursor-pointer items-center underline">Read the recorded email</summary>
              <p className="font-semibold">{emailed.subject}</p>
              <p className="whitespace-pre-wrap">{emailed.body}</p>
            </details>
          )}
        </div>
      )}
      {sheets.map((sheet) => (
        <div key={sheet}>
          <h2 className="font-display text-xl">{sheet === "File" ? "File" : `${sheet} sheet`}</h2>
          <ul className="mt-2 flex flex-col gap-2">
            {errors.filter((e) => (e.sheet ?? "File") === sheet).map((e, i) => (
              <li key={i} className="flex gap-2 wrap-anywhere">
                <span aria-hidden="true" className="font-bold text-brick">✕</span>
                <span>
                  {e.row !== null && <b>Row {e.row}{e.column ? `, ${e.column}` : ""}: </b>}
                  {e.message}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ))}
      {missingCell && (
        <p className="text-sm text-slate">
          A formula with no saved value counts as empty. Open the file in Excel and save it.
        </p>
      )}
      <Warnings warnings={warnings} />
    </section>
  );
}

function Ready({ preview: p, warnings, previous, file, onRejected, onDone }: {
  preview: Preview;
  warnings: string[];
  previous: Previous | null;
  file: File;
  onRejected: (errors: Issue[], warnings: string[], emailed?: Emailed) => void;
  onDone: () => void;
}) {
  const router = useRouter();
  const sameId = previous?.kind === "same-id" ? previous : null;
  const [mode, setMode] = useState<Mode | undefined>(sameId ? "new" : undefined);
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState("");
  const busy = useRef(false); // blocks a double click before the button re-renders as disabled (W4)

  async function send() {
    if (busy.current) return;
    busy.current = true;
    setSending(true);
    setProblem("");
    try {
      const body = new FormData();
      body.set("file", file);
      if (mode) body.set("mode", mode);
      const response = await fetch("/api/upload", { method: "POST", body });
      const result = (await response.json()) as UploadResponse;
      if (result.ok) {
        router.push(result.url);
        onDone(); // so Back shows an empty start page, not a locked button
        return;
      }
      if (response.status === 422 || response.status === 400) return onRejected(result.errors, result.warnings ?? [], result.emailed);
      setProblem(result.errors[0].message);
    } catch {
      setProblem(navigator.onLine
        ? "The event could not be created. Try again."
        : "You are offline. Reconnect, then try again.");
    }
    busy.current = false;
    setSending(false);
  }

  const steps = [
    "Invite now",
    ...p.reminderMinutes.map((m, i) => `Reminder ${i + 1} after ${m} min`),
    `Closes after ${p.windowMinutes} min`,
  ];
  const testNotes = [
    p.testGuests > 0 && `Test addresses among guests: ${p.testGuests}. These will not be emailed.`,
    p.hostIsTest && "The host address is a test address, so the host will not be emailed.",
  ].filter((n): n is string => Boolean(n));
  return (
    <section className="panel flex flex-col gap-5">
      <div className="flex flex-col gap-1">
        <h2 className="title wrap-anywhere">{p.eventId} {p.eventName}</h2>
        <p className="text-lg">
          {plural(p.guests, "guest")} · {p.vips} <span className="vip ml-0">VIP</span> · {plural(p.capacity, "seat")}
        </p>
      </div>
      <ol aria-label="What happens next" className="flex flex-col gap-3 border-y border-line py-4 sm:flex-row sm:gap-0">
        {steps.map((s, i) => (
          <li key={s} className="flex flex-1 items-center gap-3 sm:flex-col sm:items-start sm:gap-2">
            <span className="flex items-center gap-2 sm:w-full" aria-hidden="true">
              <span className={`size-3.5 shrink-0 rounded-full border-2 border-brass-text ${i === 0 || i === steps.length - 1 ? "bg-brass" : ""}`} />
              {i < steps.length - 1 && <span className="hidden h-px flex-1 bg-brass sm:block" />}
            </span>
            <span className="sm:pr-4">{s}</span>
          </li>
        ))}
      </ol>
      <p>The list closes {plural(p.windowMinutes, "minute")} after the first invitation.</p>
      {testNotes.map((n) => <p key={n} className="text-slate">{n}</p>)}
      <Warnings warnings={warnings} />
      {previous?.kind === "same-file" ? (
        <div className="flex flex-col items-start gap-3">
          <p className="font-semibold">This file already has a running event. Nothing new will be created.</p>
          <Link href={`/e/${previous.token}`} className="btn btn-primary">Open the event</Link>
        </div>
      ) : (
        <>
          {sameId && (
            <fieldset className="flex flex-col gap-2 rounded-md border border-brass-text p-4" disabled={sending}>
              <legend className="px-1 font-semibold">{p.eventId} has been used before. What is this upload?</legend>
              {sameId.saidNo.length > 0 && (
                <p className="wrap-anywhere">Said no, or asked to be left alone: {sameId.saidNo.join(", ")}</p>
              )}
              {([
                ["new", "New event or test",
                  `Everyone on this list is invited.${sameId.active ? " The other event keeps going." : ""}`],
                ["correction", "Corrected list for the same event",
                  `${sameId.active ? "The old run stops for good. " : ""}People who said no or asked to be left alone are not emailed and show as declined. Everyone else is invited again.`],
              ] as const).map(([value, label, effect]) => (
                <label key={value} className="flex min-h-11 cursor-pointer gap-3 py-1">
                  <input
                    type="radio"
                    name="mode"
                    value={value}
                    checked={mode === value}
                    onChange={() => setMode(value)}
                    className="mt-1 size-5 shrink-0 accent-basil"
                  />
                  <span><b>{label}</b><br /><span className="text-sm text-slate">{effect}</span></span>
                </label>
              ))}
              <p role="status" className="font-semibold text-brick wrap-anywhere">
                {mode !== "new" ? "" : [
                  sameId.saidNo.length > 0 && "Warning: this choice emails the people above again.",
                  sameId.active && "If this is a corrected list for the same event, choose Corrected list, or guests may get two sets of emails.",
                ].filter(Boolean).join(" ")}
              </p>
            </fieldset>
          )}
          {problem && <p role="alert" className="font-semibold text-brick">{problem}</p>}
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              data-testid="send-invitations"
              onClick={send}
              disabled={sending}
              aria-describedby="send-note"
              className="btn btn-primary"
            >
              {sending ? "Creating the event…" : "Send invitations"}
            </button>
            <p id="send-note" className="text-sm text-slate">
              {p.testGuests === p.guests
                ? "All guest addresses are test addresses, so no guest is really emailed."
                : `Sends real email now. Guests with real addresses: ${p.guests - p.testGuests}.`}
            </p>
          </div>
        </>
      )}
    </section>
  );
}
