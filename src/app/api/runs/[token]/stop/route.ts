import { forgetActive } from "@/lib/active";
import { db } from "@/lib/db";
import { findRunId } from "@/lib/runs";
import { stopRun } from "@/lib/stop";
import { failure, wrongMethod, type Failure } from "@/lib/upload-request";

export type StopResponse = { ok: true } | Failure;

export async function POST(_request: Request, context: RouteContext<"/api/runs/[token]/stop">) {
  const { token } = await context.params;
  try {
    const sql = db();
    if (!sql) return failure(503, "Setup is incomplete: the database is not connected. See /api/health.");
    const runId = await findRunId(sql, token);
    if (!runId) return failure(404, "Event not found.");
    if (!await stopRun(sql, runId)) return failure(409, "This event has already finished or stopped.");
    forgetActive();
    return Response.json({ ok: true } satisfies StopResponse);
  } catch (error) {
    console.error("stop failed", error);
    return failure(500, "The event could not be stopped. Try again.");
  }
}

const reject = wrongMethod("POST", "Use POST to stop an event.");
export { reject as GET, reject as PUT, reject as PATCH, reject as DELETE };
