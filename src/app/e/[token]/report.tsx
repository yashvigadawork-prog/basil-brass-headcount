// After close the top of the screen becomes the report (5.3).
import type { RunView } from "@/lib/runs";
import { allergyNote } from "@/lib/room";
import { CatererDraft } from "./caterer-draft";
import { CopyButton } from "./controls";
import { time } from "./time";

function sentLine(email: RunView["hostEmails"][number] | undefined) {
  if (email?.status === "sent") return `Sent to the host at ${time(email.at!)}`;
  if (email?.status === "recorded") return "Test address: the report was recorded, not emailed to the host";
  return "Report not emailed"; // S4: never "Sent" unless it really went
}

export function Report({ run }: { run: RunView }) {
  const report = run.report!;
  const finalEmail = run.hostEmails.find((e) => e.kind === "E6");
  const escalations = run.hostEmails.filter((e) => e.kind === "E7");

  return (
    <section aria-labelledby="report-heading" className="panel flex flex-col gap-4 border-2 border-brass">
      <h2 id="report-heading" className="font-display text-3xl sm:text-4xl">Final headcount</h2>
      {report.incomplete && <p role="alert" className="font-semibold text-brick">Check before forwarding.</p>}
      <pre data-testid="final-report"
        className="rounded-md bg-page p-4 font-mono text-sm leading-7 whitespace-pre-wrap tabular-nums wrap-anywhere">
        {report.text}
      </pre>
      <CopyButton label="Copy report" text={() => report.text} className="btn btn-primary" />
      <div>
        <p className="font-semibold">{sentLine(finalEmail)}</p>
        <p className="text-slate">Not sent to the caterer. Check it, then forward it yourself.</p>
      </div>
      <CatererDraft eventId={run.eventId} eventName={run.eventName} report={report.text} incomplete={report.incomplete}
        allergies={run.guests.filter((g) => g.result === "ATTENDING" && allergyNote(g)).length} />

      <div data-testid="escalations" className="flex flex-col gap-2">
        {escalations.map((e) => (
          <div key={e.subject} className="border-t border-line pt-3 wrap-anywhere">
            <p className="font-semibold text-brick">{e.subject}</p>
            <p className="whitespace-pre-wrap text-sm">{e.body}</p>
          </div>
        ))}
      </div>

      <details>
        <summary className="flex min-h-11 cursor-pointer items-center font-semibold text-basil underline underline-offset-4">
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
