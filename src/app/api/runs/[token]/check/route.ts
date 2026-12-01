import { aiKey, geminiReader } from "@/lib/ai";
import { checkNow, type Checked } from "@/lib/check-now";
import { db } from "@/lib/db";
import { gmailCredentials, gmailMailbox, gmailMailer } from "@/lib/gmail";
import { findRunId } from "@/lib/runs";
import { failure, wrongMethod, type Failure } from "@/lib/upload-request";

export type CheckNowResponse = ({ ok: true } & Checked) | Failure;

export async function POST(_request: Request, context: RouteContext<"/api/runs/[token]/check">) {
  const { token } = await context.params;
  try {
    const sql = db();
    if (!sql) return failure(503, "Setup is incomplete: the database is not connected. See /api/health.");
    const runId = await findRunId(sql, token);
    if (!runId) return failure(404, "Event not found.");
    const credentials = gmailCredentials();
    if (!credentials) return failure(503, "Setup is incomplete: email is not connected. See /api/health.");
    const key = aiKey();
    if (!key) return failure(503, "Setup is incomplete: the AI key is missing. See /api/health.");
    const mailer = gmailMailer(credentials);
    try {
      const checked = await checkNow(sql, mailer, gmailMailbox(credentials), geminiReader(key), { runId });
      return Response.json({ ok: true, ...checked } satisfies CheckNowResponse);
    } finally {
      mailer.close();
    }
  } catch (error) {
    console.error("check for replies failed", error);
    return failure(500, "The check did not finish. Try again.");
  }
}

const reject = wrongMethod("POST", "Use POST to check for replies.");
export { reject as GET, reject as PUT, reject as PATCH, reject as DELETE };
