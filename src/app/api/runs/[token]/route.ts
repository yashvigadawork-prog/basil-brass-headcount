import { db } from "@/lib/db";
import { getRun, type RunView } from "@/lib/runs";
import { failure, wrongMethod, type Failure } from "@/lib/upload-request";

export type RunResponse = { ok: true; run: RunView } | Failure;

export async function GET(_request: Request, context: RouteContext<"/api/runs/[token]">) {
  const { token } = await context.params;
  const respond = (response: Response) => {
    response.headers.set("Cache-Control", "no-store");
    return response;
  };
  try {
    const sql = db();
    if (!sql) return respond(failure(503, "Setup is incomplete: the database is not connected. See /api/health."));
    const run = await getRun(sql, token);
    if (!run) return respond(failure(404, "Event not found."));
    return respond(Response.json({ ok: true, run } satisfies RunResponse));
  } catch (error) {
    console.error("run lookup failed", error);
    return respond(failure(500, "The event could not be loaded. Try again."));
  }
}

const reject = wrongMethod("GET", "Use GET to read an event.");
export { reject as POST, reject as PUT, reject as PATCH, reject as DELETE };
